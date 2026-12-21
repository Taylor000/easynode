import { ScriptsDB, ScriptGroupDB } from '../utils/db-class.js'
import { listBuiltinScripts } from '../services/script-library.js'
import {
  addItemsToOrder,
  moveItemsToGroup,
  ORDER_DOMAIN,
  removeItemsFromOrder
} from '../services/order-service.js'
const scriptsDB = new ScriptsDB().getInstance()
const scriptGroupDB = new ScriptGroupDB().getInstance()

async function getLocalScriptList({ res }) {
  res.success({ data: listBuiltinScripts() })
}

const addScript = async ({ res, request }) => {
  // useBase64 默认为false
  let { body: { name, description, command, group, useBase64 = false } } = request
  if (!name || !command) return res.fail({ data: false, msg: '参数错误' })
  let record = { name, description, command, group, useBase64 }
  const inserted = await scriptsDB.insertAsync(record)
  await addItemsToOrder(ORDER_DOMAIN.SCRIPTS, inserted)
  res.success({ data: '添加成功' })
}

const updateScriptList = async ({ res, request }) => {
  let { params: { id } } = request
  // useBase64 默认为false
  let { body: { name, description, command, group, useBase64 = false } } = request
  if (!name || !command) return res.fail({ data: false, msg: '参数错误' })
  const oldRecord = await scriptsDB.findOneAsync({ _id: id })
  if (!oldRecord) return res.fail({ data: false, msg: '脚本不存在' })
  await scriptsDB.updateAsync({ _id: id }, { name, description, command, group, useBase64 })
  if (group && group !== oldRecord.group) await moveItemsToGroup(ORDER_DOMAIN.SCRIPTS, [id], group)
  res.success({ data: '修改成功' })
}

const removeScript = async ({ res, request }) => {
  let { params: { id } } = request
  await scriptsDB.removeAsync({ _id: id })
  await removeItemsFromOrder(ORDER_DOMAIN.SCRIPTS, [id])
  res.success({ data: '移除成功' })
}

const batchRemoveScript = async ({ res, request }) => {
  let { body: { ids } } = request
  if (!Array.isArray(ids)) return res.fail({ msg: '参数错误' })
  const numRemoved = await scriptsDB.removeAsync({ _id: { $in: ids } }, { multi: true })
  await removeItemsFromOrder(ORDER_DOMAIN.SCRIPTS, ids)
  res.success({ data: `批量移除成功,数量: ${ numRemoved }` })
}

// 批量导入：{ scripts: [{ name, command, description?, group?, useBase64? }] }；同命令已存在的跳过
const importScript = async ({ res, request }) => {
  const list = request.body?.scripts
  if (!Array.isArray(list) || !list.length) return res.fail({ data: false, msg: '没有可导入的脚本' })
  if (list.length > 2000) return res.fail({ data: false, msg: '单次最多导入 2000 条' })
  const groupIds = new Set((await scriptGroupDB.findAsync({})).map(g => g._id).filter(id => id !== 'builtin'))
  const existing = new Set((await scriptsDB.findAsync({})).map(s => s.command))
  const records = []
  for (const item of list) {
    const command = typeof item?.command === 'string' ? item.command : ''
    if (!command.trim() || existing.has(command)) continue
    existing.add(command)
    records.push({
      name: String(item.name || command.slice(0, 15)).slice(0, 100),
      description: String(item.description || '').slice(0, 500),
      command,
      group: groupIds.has(item.group) ? item.group : 'default',
      useBase64: item.useBase64 === true
    })
  }
  if (!records.length) return res.success({ data: { len: 0 }, msg: '没有新脚本（均已存在）' })
  const inserted = await scriptsDB.insertAsync(records)
  await addItemsToOrder(ORDER_DOMAIN.SCRIPTS, inserted)
  res.success({ data: { len: inserted.length }, msg: `导入成功 ${ inserted.length } 条` })
}

export {
  addScript,
  getLocalScriptList,
  updateScriptList,
  removeScript,
  batchRemoveScript,
  importScript
}
