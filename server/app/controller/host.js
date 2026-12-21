import { requireReauth } from '../ops/reauth.js'
import { getClientIP } from '../utils/tools.js'
import { RSADecryptAsync, AESEncryptAsync, AESDecryptAsync } from '../utils/encrypt.js'
import { HostListDB, CredentialsDB } from '../utils/db-class.js'
import {
  addItemsToOrder,
  moveItemsToGroup,
  ORDER_DOMAIN,
  removeItemsFromOrder
} from '../services/order-service.js'
import { normalizeHostPolicy } from '../ai/policy.js'
import { detachHostsFromScheduledTasks } from '../services/scheduled-task-service.js'
const hostListDB = new HostListDB().getInstance()
const credentialsDB = new CredentialsDB().getInstance()

async function addHost({ res, request }) {
  let { body } = request
  if (!body.name || !body.host) return res.fail({ msg: 'missing params: name or host' })
  let newRecord = { ...body }
  delete newRecord.index
  delete newRecord.id
  delete newRecord._id
  newRecord.aiPolicy = normalizeHostPolicy(newRecord.aiPolicy)
  const { authType, tempKey } = newRecord
  if (newRecord[authType] && tempKey) {
    const clearTempKey = await RSADecryptAsync(tempKey)
    const clearSSHKey = await AESDecryptAsync(newRecord[authType], clearTempKey)
    newRecord[authType] = await AESEncryptAsync(clearSSHKey)
  }
  const inserted = await hostListDB.insertAsync(newRecord)
  await addItemsToOrder(ORDER_DOMAIN.HOSTS, inserted)
  res.success()
}

async function updateHost({ res, request }) {
  let {
    body
  } = request
  if (typeof body !== 'object') return res.fail({ msg: '参数错误' })
  const updateFiled = { ...body }
  const { id, authType, tempKey } = updateFiled
  delete updateFiled.index
  delete updateFiled._id
  delete updateFiled.id
  const oldRecord = await hostListDB.findOneAsync({ _id: id })
  if (!oldRecord) return res.fail({ msg: '实例不存在' })
  if (Object.hasOwn(updateFiled, 'aiPolicy')) updateFiled.aiPolicy = normalizeHostPolicy(updateFiled.aiPolicy)
  if (authType && updateFiled[authType]) {
    const clearTempKey = await RSADecryptAsync(tempKey)
    const clearSSHKey = await AESDecryptAsync(updateFiled[authType], clearTempKey)
    updateFiled[authType] = await AESEncryptAsync(clearSSHKey)
    delete updateFiled.tempKey
  } else {
    delete updateFiled.authType
    delete updateFiled.password
    delete updateFiled.privateKey
    delete updateFiled.credential
  }
  // console.log('updateFiled: ', updateFiled)
  await hostListDB.updateAsync({ _id: id }, { $set: { ...updateFiled } })
  if (updateFiled.group && updateFiled.group !== oldRecord.group) {
    await moveItemsToGroup(ORDER_DOMAIN.HOSTS, [id], updateFiled.group)
  }
  res.success({ msg: '修改成功' })
}

// 批量修改（原为 EasyNode Plus 加密模块，已移除；此处为本项目实现）
// 只允许改连接参数类字段；名称 / 地址不可批量修改。修改认证信息需二次验证并写审计（不记录密码本身）。
const BATCH_FIELDS = ['port', 'username', 'authType', 'password', 'privateKey', 'credential', 'group', 'tag', 'tags',
  'proxyType', 'proxyServer', 'jumpHosts', 'expired', 'expiredNotify', 'consoleUrl', 'command', 'remark']
const AUTH_TYPES = ['password', 'privateKey', 'credential']
async function batchUpdateHost(ctx) {
  const { res, request } = ctx
  const { updateIds, updateFieldData } = request.body || {}
  if (!Array.isArray(updateIds) || !updateIds.length || !updateFieldData || typeof updateFieldData !== 'object') return res.fail({ msg: '参数错误' })
  const ids = [...new Set(updateIds.map(String))]
  const set = {}
  for (const k of BATCH_FIELDS) if (Object.hasOwn(updateFieldData, k)) set[k] = updateFieldData[k]
  if (Object.hasOwn(set, 'port')) {
    set.port = Number(set.port)
    if (!Number.isInteger(set.port) || set.port < 1 || set.port > 65535) return res.fail({ msg: '端口须为 1-65535' })
  }
  if (Object.hasOwn(set, 'username')) {
    set.username = String(set.username || '').trim()
    if (!set.username || /[\s:@]/.test(set.username)) return res.fail({ msg: '用户名不合法' })
  }
  const { authType, tempKey } = updateFieldData
  const authChanged = Boolean(authType)
  // 认证信息要么完整替换，要么不动
  for (const k of AUTH_TYPES) delete set[k]
  delete set.authType
  if (authChanged) {
    if (!AUTH_TYPES.includes(authType)) return res.fail({ msg: '认证方式不合法' })
    const val = updateFieldData[authType]
    if (!val) return res.fail({ msg: '缺少认证信息' })
    try { requireReauth(ctx) } catch (err) { return res.fail({ status: 403, msg: err.message, data: { code: err.code } }) }
    if (!tempKey) return res.fail({ msg: '缺少加密参数' })
    const clear = await AESDecryptAsync(val, await RSADecryptAsync(tempKey))
    if (!clear) return res.fail({ msg: '认证信息解密失败' })
    if (authType === 'password' && clear.length > 1024) return res.fail({ msg: '密码过长' })
    if (authType === 'credential' && !(await credentialsDB.findOneAsync({ _id: clear }))) return res.fail({ msg: '所选凭据不存在' })
    set[authType] = await AESEncryptAsync(clear)
    Object.assign(set, { authType, ...Object.fromEntries(AUTH_TYPES.filter(k => k !== authType).map(k => [k, ''])) })
  }
  if (Object.hasOwn(set, 'aiPolicy')) set.aiPolicy = normalizeHostPolicy(set.aiPolicy)
  if (!Object.keys(set).length) return res.fail({ msg: '没有任何修改' })
  const existing = await hostListDB.findAsync({ _id: { $in: ids } })
  const byId = new Map(existing.map(h => [h._id, h]))
  const okIds = ids.filter(id => byId.has(id))
  if (okIds.length) await hostListDB.updateAsync({ _id: { $in: okIds } }, { $set: set }, { multi: true })
  if (set.group && okIds.length) await moveItemsToGroup(ORDER_DOMAIN.HOSTS, okIds, set.group)
  const numAffected = okIds.length
  const changed = Object.keys(set).filter(k => !AUTH_TYPES.includes(k) && k !== 'authType')
  const desc = [changed.length ? `修改 ${ changed.join('、') }` : '', authChanged ? `认证方式设为${ { password: '密码', privateKey: '私钥', credential: '凭据' }[authType] }` : ''].filter(Boolean).join('；')
  const results = ids.map(id => {
    const h = byId.get(id)
    return h ? { id, name: h.name, host: h.host, port: set.port || h.port, ok: true, msg: desc || '已更新' } : { id, name: id, host: '', ok: false, msg: '服务器不存在' }
  })
  const fields = Object.keys(set).filter(k => !AUTH_TYPES.includes(k))
  try {
    const { audit } = await import('../ops/audit.js')
    const ip = getClientIP(ctx.socket?.remoteAddress, ctx.get('x-forwarded-for'))
    audit({ actor: 'admin', ip, action: authChanged ? 'host.batch_update_auth' : 'host.batch_update', target: `${ ids.length } 台`, meta: { hostIds: ids, fields, authType: authChanged ? authType : undefined } })
  } catch (err) { logger.error('写入审计日志失败:', err.message) }
  const failed = results.length - numAffected
  res.success({ data: { count: numAffected, failed, results }, msg: `已批量修改 ${ numAffected } 台服务器${ failed ? `，${ failed } 台失败` : '' }` })
}

async function removeHost({ res, request }) {
  let { body: { ids } } = request
  if (!Array.isArray(ids)) return res.fail({ msg: '参数错误' })
  const numRemoved = await hostListDB.removeAsync({ _id: { $in: ids } }, { multi: true })
  await removeItemsFromOrder(ORDER_DOMAIN.HOSTS, ids)
  try {
    await detachHostsFromScheduledTasks(ids)
  } catch (error) {
    logger.error('移除主机后的定时任务解绑失败:', error)
  }
  res.success({ data: `已移除,数量: ${ numRemoved }` })
}

async function importHost({ res, request }) {
  let { body: { importHost, isEasyNodeJson = false } } = request
  if (!Array.isArray(importHost)) return res.fail({ msg: '参数错误' })
  if (importHost.length > 2000) return res.fail({ msg: '一次最多导入 2000 条' })
  const hostList = await hostListDB.findAsync({})
  // 以 host:port 去重（已存在的和本次文件内重复的都跳过）
  const seen = new Set(hostList.map(({ host, port }) => `${ host }:${ Number(port) || 22 }`))
  const results = []
  let newHostList = []
  for (const item of importHost) {
    const name = String(item?.name || item?.host || '').trim()
    const host = String(item?.host || '').trim()
    const port = Number(item?.port) || 22
    const base = { name: name || '(未命名)', host, port }
    if (!host) { results.push({ ...base, ok: false, status: 'invalid', msg: '缺少地址' }); continue }
    if (port < 1 || port > 65535) { results.push({ ...base, ok: false, status: 'invalid', msg: '端口不合法' }); continue }
    const key = `${ host }:${ port }`
    if (seen.has(key)) { results.push({ ...base, ok: false, status: 'duplicate', msg: '已存在相同地址和端口，已跳过' }); continue }
    seen.add(key)
    newHostList.push({ ...item, name: name || host, host, port })
    results.push({ ...base, ok: true, status: 'added', msg: '已添加' })
  }

  if (isEasyNodeJson) {
    newHostList = newHostList.map((item) => {
      const record = { ...item, credential: '' }
      delete record.id
      delete record._id
      delete record.isConfig
      delete record.index
      return record
    })
  } else {
    const extraFiels = {
      expired: null, expiredNotify: false, group: 'default', consoleUrl: '', tag: [],
      authType: 'privateKey', password: '', privateKey: '', credential: '', command: '',
      proxyType: '', jumpHosts: [], proxyServer: ''
    }
    newHostList = newHostList.map(item => {
      const record = { ...item }
      delete record.index
      return Object.assign(record, { ...extraFiels })
    })
  }
  newHostList = newHostList.map(record => ({ ...record, aiPolicy: normalizeHostPolicy(record.aiPolicy) }))
  if (newHostList.length) {
    const inserted = await hostListDB.insertAsync(newHostList)
    await addItemsToOrder(ORDER_DOMAIN.HOSTS, inserted)
  }
  const added = newHostList.length
  const dup = results.filter(r => r.status === 'duplicate').length
  const invalid = results.filter(r => r.status === 'invalid').length
  const msg = `新增 ${ added } 台${ dup ? `，跳过重复 ${ dup } 台` : '' }${ invalid ? `，无效 ${ invalid } 条` : '' }`
  res.success({ data: { len: added, added, duplicate: dup, invalid, results }, msg })
}

async function updateLastConnectTime({ res, request }) {
  let { body: { id } } = request
  if (!id) return res.fail({ msg: '参数错误：缺少id' })

  try {
    const timestamp = Date.now()
    await hostListDB.updateAsync({ _id: id }, { $set: { lastConnectTime: timestamp } })
    res.success({ msg: '更新成功' })
  } catch (error) {
    logger.error('updateLastConnectTime error: ', error.message)
    res.fail({ msg: '更新失败' })
  }
}

export {
  addHost,
  updateHost,
  removeHost,
  importHost,
  batchUpdateHost,
  updateLastConnectTime
}
