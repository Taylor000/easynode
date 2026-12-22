// Server Ops Center 业务 API（统一挂在 /admin/api/v1/ops/*，经 EasyNode 鉴权中间件）
import fs from 'node:fs'
import { all, get, run } from './db.js'
import { getAllSettings, setSettings, getSetting } from './settings.js'
import { audit, listAudit } from './audit.js'
import * as komari from './komari.js'
import * as hostKeys from './host-keys.js'
import * as templates from './templates.js'
import * as engine from './task-engine.js'
import * as init from './init-wizard.js'
import * as backup from './backup.js'
import * as routeProbe from './route-probe.js'
import { closeOldPort, abandonPortChange } from './handlers/ssh-port.js'
import { connectHost, execScript, usesTransport, openTransport } from './ssh-exec.js'
import { RSADecryptAsync, verifyPassword } from '../utils/encrypt.js'
import { getClientIP } from '../utils/tools.js'
import { HostListDB, KeyDB } from '../utils/db-class.js'
import speakeasy from 'speakeasy'
import { grantReauth, requireReauth } from './reauth.js'
const hostListDB = new HostListDB().getInstance()
const keyDB = new KeyDB().getInstance()

// ---------- 通用 ----------
const ipOf = (ctx) => getClientIP(ctx.socket?.remoteAddress, ctx.get('x-forwarded-for'))
const actorOf = async () => (await keyDB.findOneAsync({}))?.user || 'admin'
const wrap = (fn) => async (ctx) => {
  try {
    const data = await fn(ctx)
    if (!ctx.state.responded) ctx.res.success({ data })
  } catch (err) {
    const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 400
    if (!(err.status >= 400)) logger.warn('ops API 错误:', ctx.path, err.message)
    ctx.res.fail({ status, msg: err.message, data: err.code ? { code: err.code } : null })
  }
}
const httpError = (status, msg, code) => Object.assign(new Error(msg), { status, code })

// ---------- 敏感操作再次认证（默认 5 分钟有效）----------
async function doReauth(ctx) {
  const { ciphertext, totp } = ctx.request.body || {}
  const keyRec = await keyDB.findOneAsync({})
  let ok = false
  if (ciphertext) {
    let pwd = ''
    try { pwd = await RSADecryptAsync(ciphertext) } catch { throw httpError(400, '请求非法') }
    ok = verifyPassword(pwd, keyRec.pwd)
  }
  if (ok && keyRec.enableMFA2) {
    ok = speakeasy.totp.verify({ secret: keyRec.secret, encoding: 'base32', token: String(totp || ''), window: 1 })
    if (!ok) throw httpError(400, '两步验证码错误')
  }
  if (!ok) {
    audit({ actor: keyRec.user, ip: ipOf(ctx), action: 'auth.reauth', result: 'failed' })
    throw httpError(400, '密码错误')
  }
  const validMs = (Number(getSetting('reauth.validMin')) || 5) * 60 * 1000
  grantReauth(ctx.state.sessionId, validMs)
  audit({ actor: keyRec.user, ip: ipOf(ctx), action: 'auth.reauth' })
  return { validUntil: Date.now() + validMs, mfa: Boolean(keyRec.enableMFA2) }
}
// ---------- 仪表盘 ----------
async function dashboard() {
  const hosts = await hostListDB.findAsync({})
  const nodes = komari.listCachedNodes()
  const cfg = komari.getPublicConfig()
  const dayAgo = Date.now() - 24 * 3600 * 1000
  const sshOk = get('SELECT COUNT(*) AS c FROM server_meta WHERE ssh_test_ok = 1 AND ssh_test_at > ?', dayAgo).c
  const count = (s) => get('SELECT COUNT(*) AS c FROM tasks WHERE status = ?', s).c
  const failed24 = get("SELECT COUNT(*) AS c FROM tasks WHERE status IN ('failed','unknown') AND created_at > ?", dayAgo).c
  const unknownAlertMs = Number(getSetting('task.unknownAlertMin')) * 60 * 1000
  const staleUnknown = get("SELECT COUNT(*) AS c FROM task_targets WHERE status IN ('unknown','timeout') AND finished_at < ? AND finished_at > ?", Date.now() - unknownAlertMs, Date.now() - 30 * 86400000).c
  const alerts = []
  if (cfg.configured && cfg.stale) alerts.push({ level: 'error', text: `Komari 同步已过期（连续失败 ${ cfg.failCount } 次）：${ cfg.lastError || '' }` })
  if (!cfg.configured) alerts.push({ level: 'warning', text: 'Komari 未配置' })
  const age = backup.lastBackupAge()
  if (age === null) alerts.push({ level: 'warning', text: '尚无备份' })
  else if (age > 26 * 3600 * 1000) alerts.push({ level: 'error', text: `最近一次备份已超过 26 小时（${ Math.round(age / 3600000) } 小时前）` })
  const lastBackupFail = get("SELECT ts, meta FROM audit_logs WHERE action = 'backup.create' ORDER BY id DESC LIMIT 1")
  if (lastBackupFail && /failed/.test(get('SELECT result FROM audit_logs WHERE ts = ? AND action = ?', lastBackupFail.ts, 'backup.create')?.result || '')) alerts.push({ level: 'error', text: '最近一次备份失败' })
  if (staleUnknown) alerts.push({ level: 'error', text: `${ staleUnknown } 个目标处于「结果未知 / 超时」超过 ${ getSetting('task.unknownAlertMin') } 分钟，请人工核对` })
  try {
    const mode = fs.statSync(process.env.MASTER_KEY_FILE || '/run/secrets/master_key').mode & 0o077
    if (mode) alerts.push({ level: 'error', text: '主密钥文件权限过宽（应为 600）' })
  } catch { alerts.push({ level: 'error', text: '无法读取主密钥文件状态' }) }
  const keyRec = await keyDB.findOneAsync({})
  if (!keyRec.enableMFA2) alerts.push({ level: 'warning', text: '尚未启用两步验证（TOTP）；访问白名单关闭时建议尽快启用' })
  return {
    servers: hosts.length,
    komari: {
      configured: cfg.configured, total: nodes.filter(n => !n.removed).length, online: nodes.filter(n => n.online === true).length, lastSyncAt: cfg.lastSyncAt, stale: cfg.stale,
      // 未导入且未忽略的节点（按首次出现时间倒序，新的在前）
      unimported: nodes.filter(n => !n.removed && !n.boundHostId && !n.ignored).sort((a, b) => (b.firstSeen || 0) - (a.firstSeen || 0)).map(n => ({ uuid: n.uuid, name: n.name, ip: n.ipv4 || n.ipv6 || '', firstSeen: n.firstSeen }))
    },
    sshRecentOk: sshOk,
    tasks: { pending: count('pending'), running: count('running'), failed24h: failed24 },
    recentTasks: engine.listTasks({ pageSize: 10 }).rows,
    favoriteTemplates: all(`SELECT template_id AS id, template_name AS name, COUNT(*) AS uses FROM tasks WHERE created_at > ? GROUP BY template_id ORDER BY uses DESC LIMIT 6`, Date.now() - 30 * 86400000),
    alerts
  }
}

// ---------- 服务器视图（EasyNode 主机 + Komari 绑定 + 状态 + 指纹）----------
async function serverList() {
  const hosts = await hostListDB.findAsync({})
  const nodes = komari.listCachedNodes()
  const nodeByUuid = new Map(nodes.map(n => [n.uuid, n]))
  const bindings = all('SELECT * FROM server_bindings')
  const bindingByHost = new Map(bindings.map(b => [b.host_id, b]))
  const meta = new Map(all('SELECT * FROM server_meta').map(m => [m.host_id, m]))
  const caps = komari.getPublicConfig().capabilities
  return hosts.map((h) => {
    const b = bindingByHost.get(h._id)
    const node = b ? nodeByUuid.get(b.uuid) : null
    const m = meta.get(h._id)
    const hk = h.host ? hostKeys.getHostKey(h.host, h.port || 22) : null
    return {
      id: h._id, name: h.name, host: h.host || '', port: h.port, username: h.username, group: h.group, tags: h.tags || [], remark: h.remark || '',
      sshConfigured: Boolean(h.authType && h[h.authType]),
      sshTest: m?.ssh_test_at ? { ok: Boolean(m.ssh_test_ok), at: m.ssh_test_at, msg: m.ssh_test_msg } : null,
      os: m?.os_info ? { ...JSON.parse(m.os_info), checkedAt: m.os_checked_at } : null,
      hostKey: hk ? { status: hk.status, fingerprint: hk.fingerprint, pending: hk.pending_fingerprint, algo: hk.algo } : null,
      komari: b ? {
        uuid: b.uuid, binding: b.status, name: node?.name, online: node ? node.online : null, version: node?.version,
        metrics: node?.metrics || null, collectedAt: node?.collectedAt || null, removed: node?.removed ?? null,
        control: caps?.exec ? 'exec' : 'monitor_only', url: komari.komariNodeUrl(b.uuid)
      } : null
    }
  })
}

async function testHost(hostId) {
  const started = Date.now()
  let ok = false
  let msg = ''
  try {
    const { client } = await connectHost(hostId)
    try {
      const r = await execScript(client, { script: 'echo OK; id -u', timeoutSec: 20 })
      ok = /OK/.test(r.output)
      msg = ok ? `连接与认证成功（UID ${ r.output.split('\n')[1] || '?' }，${ Date.now() - started } ms）` : '命令执行异常'
    } finally { client.end() }
  } catch (err) {
    msg = err.message
  }
  run(`INSERT INTO server_meta (host_id, ssh_test_ok, ssh_test_at, ssh_test_msg) VALUES (?, ?, ?, ?)
       ON CONFLICT(host_id) DO UPDATE SET ssh_test_ok = excluded.ssh_test_ok, ssh_test_at = excluded.ssh_test_at, ssh_test_msg = excluded.ssh_test_msg`,
  hostId, ok ? 1 : 0, Date.now(), msg)
  return { ok, msg }
}

async function sshTest(ctx) {
  const hostId = ctx.params.id
  const res = await testHost(hostId)
  audit({ actor: await actorOf(), ip: ipOf(ctx), action: 'server.ssh_test', target: hostId, result: res.ok ? 'ok' : 'failed' })
  return res
}

// 并发受限地对一组元素执行异步函数，保持顺序
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k) }
  }))
  return out
}
const BATCH_MAX = 200
function batchIds(body) {
  const ids = [...new Set((body?.hostIds || []).map(String))]
  if (!ids.length) throw httpError(400, '请选择服务器')
  if (ids.length > BATCH_MAX) throw httpError(400, `一次最多 ${ BATCH_MAX } 台`)
  return ids
}

// 扫描指纹：经代理 / 跳板机的服务器走同一通道
async function scanHost(h) {
  if (!usesTransport(h)) return hostKeys.scanHostKey(h.host, h.port || 22)
  const t = await openTransport(h)
  try { return await hostKeys.scanHostKey(h.host, h.port || 22, { sock: t.sock }) } finally { t.close() }
}

// 批量扫描指纹：只获取公钥，不认证
async function scanBatch(ctx) {
  const ids = batchIds(ctx.request.body)
  const hosts = await hostListDB.findAsync({ _id: { $in: ids } })
  return mapLimit(hosts, 10, async (h) => {
    const base = { hostId: h._id, name: h.name, host: h.host, port: h.port || 22 }
    if (!h.host) return { ...base, error: '未填写地址' }
    try {
      const r = await scanHost(h)
      return { ...base, algo: r.algo, fingerprint: r.fingerprint, status: r.record?.status, trusted: r.record?.status === 'trusted' ? r.record.fingerprint : (r.record?.fingerprint || null) }
    } catch (err) {
      // 经跳板机时，跳板机自身指纹未确认会导致失败：给出明确的下一步
      if (h.proxyType === 'jumpHosts' && /HOSTKEY|指纹/.test(err.code || err.message)) {
        return { ...base, error: `跳板机指纹未确认：先信任跳板机（${ err.message.match(/主机 (\S+) /)?.[1] || '跳板机' }）的指纹，再点「重新扫描」` }
      }
      return { ...base, error: err.message }
    }
  })
}

// 批量信任：仅处理首次出现（pending）的指纹；已变化（mismatch）的必须逐台核对，不在批量中处理
async function confirmBatch(ctx) {
  const items = Array.isArray(ctx.request.body?.items) ? ctx.request.body.items : []
  if (!items.length) throw httpError(400, '没有要确认的指纹')
  if (items.length > BATCH_MAX) throw httpError(400, `一次最多 ${ BATCH_MAX } 台`)
  const actor = await actorOf()
  const out = []
  for (const it of items) {
    try {
      const h = await hostOf(it.hostId)
      const rec = hostKeys.getHostKey(h.host, h.port || 22)
      if (rec?.status === 'mismatch') { out.push({ hostId: h._id, ok: false, msg: '指纹已变化，请单独核对' }); continue }
      if (rec?.status === 'trusted') { out.push({ hostId: h._id, ok: true, msg: '已信任' }); continue }
      hostKeys.confirmHostKey(h.host, h.port || 22, String(it.fingerprint || ''), actor)
      out.push({ hostId: h._id, ok: true, msg: '已信任' })
    } catch (err) { out.push({ hostId: it.hostId, ok: false, msg: err.message }) }
  }
  audit({ actor, ip: ipOf(ctx), action: 'hostkey.confirm_batch', target: `${ items.length } 台`, meta: { confirmed: out.filter(o => o.ok).length } })
  return out
}

async function sshTestBatch(ctx) {
  const ids = batchIds(ctx.request.body)
  const res = await mapLimit(ids, 8, async (id) => ({ hostId: id, ...(await testHost(id)) }))
  audit({ actor: await actorOf(), ip: ipOf(ctx), action: 'server.ssh_test_batch', target: `${ ids.length } 台`, meta: { ok: res.filter(r => r.ok).length, failed: res.filter(r => !r.ok).length } })
  return res
}

async function hostOf(id) {
  const h = await hostListDB.findOneAsync({ _id: id })
  if (!h) throw httpError(404, '服务器不存在')
  return h
}

// 从 Komari 导入：只建本地记录（名称、地址、绑定），不含 SSH 凭据；以 UUID 为唯一键，不重复创建
async function importFromKomari(ctx) {
  const { uuids = [], group = 'default' } = ctx.request.body || {}
  const actor = await actorOf()
  const nodes = new Map(komari.listCachedNodes().map(n => [n.uuid, n]))
  const created = []
  const skipped = []
  for (const uuid of uuids) {
    const n = nodes.get(uuid)
    if (!n || n.removed) { skipped.push({ uuid, name: n?.name || uuid, host: n?.ipv4 || n?.ipv6 || '', reason: '节点不存在或已删除' }); continue }
    if (n.boundHostId) { skipped.push({ uuid, name: n.name || uuid, host: n.ipv4 || n.ipv6 || '', reason: '已绑定到本地服务器，未重复创建' }); continue }
    const rec = await hostListDB.insertAsync({ name: n.name || uuid, host: n.ipv4 || n.ipv6 || '', port: 22, username: 'root', authType: 'password', password: '', group, index: Date.now(), remark: '从 Komari 导入，尚未配置 SSH' })
    komari.bindHost(rec._id, uuid, actor)
    created.push({ uuid, hostId: rec._id, name: rec.name, host: rec.host })
  }
  if (created.length) {
    const { addItemsToOrder, ORDER_DOMAIN } = await import('../services/order-service.js')
    for (const c of created) await addItemsToOrder(ORDER_DOMAIN.HOSTS, await hostListDB.findOneAsync({ _id: c.hostId }))
  }
  audit({ actor, ip: ipOf(ctx), action: 'komari.import', meta: { created: created.length, skipped: skipped.length } })
  const results = [
    ...created.map(c => ({ name: c.name, host: c.host, port: 22, ok: true, status: 'added', msg: c.host ? '已创建并绑定，待配置 SSH 凭据' : '已创建并绑定；节点未上报 IP，需手动填写地址' })),
    ...skipped.map(k => ({ name: k.name, host: k.host, ok: false, status: 'duplicate', msg: k.reason }))
  ]
  return { created, skipped, results }
}

// ---------- 路由表 ----------
const r = (method, path, fn) => ({ method, path: '/ops' + path, controller: wrap(fn) })

export default [
  r('post', '/reauth', doReauth),
  r('get', '/dashboard', () => dashboard()),

  // 设置
  r('get', '/settings', () => getAllSettings()),
  r('put', '/settings', async (ctx) => {
    requireReauth(ctx)
    const changed = setSettings(ctx.request.body || {})
    audit({ actor: await actorOf(), ip: ipOf(ctx), action: 'settings.update', meta: changed })
    return changed
  }),

  // Komari
  r('get', '/komari/config', () => komari.getPublicConfig()),
  r('put', '/komari/config', async (ctx) => { requireReauth(ctx); return komari.saveConfig(ctx.request.body || {}, await actorOf()) }),
  r('post', '/komari/test', async () => komari.probeCapabilities()),
  r('post', '/komari/sync', async () => komari.syncNow(await actorOf())),
  r('get', '/komari/nodes', () => komari.listCachedNodes()),
  r('get', '/komari/sync-logs', () => all('SELECT * FROM sync_logs ORDER BY id DESC LIMIT 50')),
  r('post', '/komari/import', importFromKomari),
  r('post', '/komari/ignore', async (ctx) => { const { uuids, ignored = true } = ctx.request.body || {}; if (!Array.isArray(uuids) || !uuids.length) throw httpError(400, '请选择节点'); return komari.setIgnored(uuids, Boolean(ignored), await actorOf()) }),
  r('get', '/komari/route-probe', () => routeProbe.getStatus()),
  r('post', '/komari/route-probe', async (ctx) => {
    const { hostIds = null } = ctx.request.body || {}
    if (hostIds !== null && (!Array.isArray(hostIds) || !hostIds.length)) throw httpError(400, '请选择服务器')
    return routeProbe.startProbe({ hostIds, actor: await actorOf(), ip: ipOf(ctx) })
  }),
  r('post', '/komari/bind', async (ctx) => { const { hostId, uuid } = ctx.request.body || {}; await hostOf(hostId); komari.bindHost(hostId, uuid, await actorOf()); return true }),
  r('post', '/komari/unbind', async (ctx) => { const { hostId } = ctx.request.body || {}; komari.unbindHost(hostId, await actorOf()); return true }),

  // 服务器
  r('get', '/servers', () => serverList()),
  r('post', '/servers/:id/ssh-test', sshTest),
  r('post', '/servers/ssh-test-batch', sshTestBatch),
  r('get', '/servers/:id/history', (ctx) => engine.listTasks({ hostId: ctx.params.id, pageSize: 30 }).rows),

  // 主机指纹
  r('get', '/hostkeys', () => hostKeys.listHostKeys()),
  r('post', '/hostkeys/scan-batch', scanBatch),
  r('post', '/hostkeys/confirm-batch', confirmBatch),
  r('post', '/hostkeys/scan', async (ctx) => {
    const h = await hostOf(ctx.request.body?.hostId)
    return scanHost(h)
  }),
  r('post', '/hostkeys/confirm', async (ctx) => {
    const h = await hostOf(ctx.request.body?.hostId)
    const rec = hostKeys.getHostKey(h.host, h.port || 22)
    if (rec?.status === 'mismatch') requireReauth(ctx) // 指纹变化后重新信任属于敏感操作
    return hostKeys.confirmHostKey(h.host, h.port || 22, String(ctx.request.body?.fingerprint || ''), await actorOf())
  }),

  // 模板
  r('get', '/templates', () => templates.listTemplates()),
  r('get', '/templates/:id/versions', (ctx) => all('SELECT version, created_at FROM action_template_versions WHERE template_id = ? ORDER BY version DESC', ctx.params.id)),
  r('post', '/templates', async (ctx) => { requireReauth(ctx); return templates.createTemplate(ctx.request.body || {}, await actorOf()) }),
  r('put', '/templates/:id', async (ctx) => { requireReauth(ctx); return templates.updateTemplate(ctx.params.id, ctx.request.body || {}, await actorOf()) }),
  r('delete', '/templates/:id', async (ctx) => { requireReauth(ctx); templates.deleteTemplate(ctx.params.id, await actorOf()); return true }),

  // 任务
  r('post', '/tasks', async (ctx) => {
    const { templateId, hostIds, params, secrets, concurrency } = ctx.request.body || {}
    const t = templates.getTemplate(templateId)
    if (!t) throw httpError(404, '模板不存在')
    if (t.risk === 'high' || Object.keys(secrets || {}).length) requireReauth(ctx)
    return engine.createTask({ templateId, hostIds, params, secrets, concurrency, operator: await actorOf(), ip: ipOf(ctx) })
  }),
  r('get', '/tasks', (ctx) => engine.listTasks(ctx.query)),
  r('get', '/tasks/:id', (ctx) => {
    const t = engine.getTask(ctx.params.id)
    if (!t) throw httpError(404, '任务不存在')
    return t
  }),
  r('post', '/tasks/:id/cancel', async (ctx) => engine.cancelTask(ctx.params.id, await actorOf())),
  r('post', '/tasks/:id/retry', async (ctx) => {
    const t = engine.getTask(ctx.params.id)
    if (!t) throw httpError(404, '任务不存在')
    if (t.risk === 'high') requireReauth(ctx)
    return engine.retryFailed(ctx.params.id, { targetIds: ctx.request.body?.targetIds || null, secrets: ctx.request.body?.secrets || {}, operator: await actorOf(), ip: ipOf(ctx) })
  }),

  // SSH 端口变更（阶段二）
  r('get', '/ssh-port-changes', (ctx) => all('SELECT * FROM ssh_port_changes WHERE (? = \'\' OR host_id = ?) ORDER BY created_at DESC LIMIT 50', ctx.query.hostId || '', ctx.query.hostId || '')),
  r('post', '/ssh-port-changes/:id/close-old', async (ctx) => { requireReauth(ctx); return closeOldPort(ctx.params.id, await actorOf()) }),
  r('post', '/ssh-port-changes/:id/abandon', async (ctx) => { requireReauth(ctx); await abandonPortChange(ctx.params.id, await actorOf()); return true }),

  // 初始化向导
  r('post', '/init/detect', async (ctx) => init.detect(ctx.request.body?.hostId, await actorOf())),
  r('post', '/init/runs', async (ctx) => {
    const { hostId, detection, choices } = ctx.request.body || {}
    return init.createRun(hostId, detection, choices, await actorOf())
  }),
  r('post', '/init/runs/:id/start', async (ctx) => init.startRun(ctx.params.id, await actorOf(), ipOf(ctx))),
  r('get', '/init/runs/:id', (ctx) => init.getRun(ctx.params.id)),
  r('get', '/init/host/:hostId', (ctx) => init.listRuns(ctx.params.hostId)),

  // 审计 / 登录日志
  r('get', '/audit', async (ctx) => {
    // 目标多为服务器 / 任务 ID：附带可读名称（targetLabel），原始 ID 仍保留
    const res = listAudit(ctx.query)
    const hostNames = new Map((await hostListDB.findAsync({})).map(h => [h._id, h.name]))
    const taskIds = res.rows.map(x => x.target).filter(t => /^T[a-z0-9]+$/i.test(t || ''))
    const taskNames = new Map(taskIds.length ? all(`SELECT id, template_name FROM tasks WHERE id IN (${ taskIds.map(() => '?').join(',') })`, ...taskIds).map(t => [t.id, t.template_name]) : [])
    res.rows = res.rows.map(x => ({ ...x, targetLabel: hostNames.get(x.target) || taskNames.get(x.target) || '' }))
    return res
  }),
  r('get', '/audit/export', async (ctx) => {
    const { rows } = listAudit({ ...ctx.query, pageSize: 500 })
    const esc = (v) => `"${ String(v ?? '').replace(/"/g, '""') }"`
    const csv = ['时间,操作人,IP,动作,目标,结果,详情(已脱敏)'].concat(rows.map(x => [new Date(x.ts).toISOString(), x.actor, x.ip, x.action, x.target, x.result, x.meta].map(esc).join(','))).join('\n')
    audit({ actor: await actorOf(), ip: ipOf(ctx), action: 'audit.export', meta: { rows: rows.length } })
    ctx.state.responded = true
    ctx.set('Content-Type', 'text/csv; charset=utf-8')
    ctx.set('Content-Disposition', 'attachment; filename="audit.csv"')
    ctx.body = '\ufeff' + csv
  }),
  r('get', '/login-logs', () => all('SELECT * FROM login_logs ORDER BY id DESC LIMIT 200')),

  // 备份
  r('get', '/backups', () => backup.listBackups()),
  r('post', '/backups', async (ctx) => { requireReauth(ctx); return backup.createBackup(await actorOf()) })
]
