import { ScriptsDB, ScriptGroupDB } from '../utils/db-class.js'
import { addGroupToOrder, getLayout, moveItemsToGroup, ORDER_DOMAIN } from '../services/order-service.js'

const scriptsDB = new ScriptsDB().getInstance()
const scriptGroupDB = new ScriptGroupDB().getInstance()
const RESERVED = ['builtin', 'default']

const addScriptGroup = async ({ res, request }) => {
  const name = String(request.body?.name || '').trim()
  if (!name) return res.fail({ data: false, msg: '请输入分组名称' })
  if (name.length > 50) return res.fail({ data: false, msg: '分组名称最多 50 个字符' })
  if (await scriptGroupDB.countAsync({ name })) return res.fail({ data: false, msg: '已存在同名分组' })
  const group = await scriptGroupDB.insertAsync({ name })
  await addGroupToOrder(ORDER_DOMAIN.SCRIPTS, group._id)
  res.success({ data: '添加成功' })
}

const updateScriptGroup = async ({ res, request }) => {
  const { id } = request.params
  const name = String(request.body?.name || '').trim()
  if (!id || !name) return res.fail({ data: false, msg: '参数错误' })
  if (id === 'builtin') return res.fail({ data: false, msg: '内置分组不可修改' })
  if (name.length > 50) return res.fail({ data: false, msg: '分组名称最多 50 个字符' })
  if (!await scriptGroupDB.findOneAsync({ _id: id })) return res.fail({ data: false, msg: '分组不存在' })
  await scriptGroupDB.updateAsync({ _id: id }, { $set: { name } })
  res.success({ data: '修改成功' })
}

// 删除分组：分组内脚本移到「默认分组」
const removeScriptGroup = async ({ res, request }) => {
  const { id } = request.params
  if (RESERVED.includes(id)) return res.fail({ data: false, msg: '保留分组，禁止删除' })
  if (!await scriptGroupDB.findOneAsync({ _id: id })) return res.fail({ data: false, msg: '分组不存在' })
  const order = await getLayout(ORDER_DOMAIN.SCRIPTS)
  const movedIds = order.sections.find(section => section.groupId === id)?.itemIds || []
  await scriptsDB.updateAsync({ group: id }, { $set: { group: 'default' } }, { multi: true })
  await scriptGroupDB.removeAsync({ _id: id })
  await moveItemsToGroup(ORDER_DOMAIN.SCRIPTS, movedIds, 'default')
  res.success({ data: '移除成功' })
}

export {
  addScriptGroup,
  updateScriptGroup,
  removeScriptGroup
}
