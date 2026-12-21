import { sendServerChan, sendEmail, sendTg, sendWebhook } from '../utils/notify.js'
import { NotifyConfigDB, NotifyDB } from '../utils/db-class.js'
const notifyDB = new NotifyDB().getInstance()
const notifyConfigDB = new NotifyConfigDB().getInstance()

// 通知渠道中的密钥类字段：读取时不返回明文，只返回「已设置」标记；保存时留空表示沿用原值
const SECRET_FIELDS = [['sct', 'sendKey'], ['email', 'pass'], ['tg', 'token'], ['webhook', 'url'], ['webhook', 'headers']]
// 已移除功能的通知事件（批量指令、定时任务），不再展示
const OBSOLETE_TYPES = ['onekey_complete', 'scheduled_task_execution']

async function getNotifyConfig({ res }) {
  const data = await notifyConfigDB.findOneAsync({})
  if (!data) return res.success({ data })
  const secretsSet = {}
  for (const [ch, f] of SECRET_FIELDS) {
    if (!data[ch]) continue
    secretsSet[`${ ch }.${ f }`] = Boolean(data[ch][f])
    data[ch][f] = ''
  }
  return res.success({ data: { ...data, secretsSet } })
}

async function updateNotifyConfig({ res, request }) {
  let { body: { noticeConfig } } = request
  if (!noticeConfig || typeof noticeConfig !== 'object') return res.fail({ msg: '参数错误' })
  delete noticeConfig.secretsSet
  delete noticeConfig._id
  const stored = await notifyConfigDB.findOneAsync({}) || {}
  for (const [ch, f] of SECRET_FIELDS) {
    if (noticeConfig[ch] && !noticeConfig[ch][f] && stored[ch]?.[f]) noticeConfig[ch][f] = stored[ch][f]
  }
  let { type } = noticeConfig
  try {
    // console.log('noticeConfig: ', noticeConfig[type])
    switch (type) {
      case 'sct':
        await sendServerChan(noticeConfig[type]['sendKey'], 'EasyNode通知测试', '这是一条测试通知')
        break
      case 'email':
        await sendEmail(noticeConfig[type], 'EasyNode通知测试', '这是一条测试通知')
        break
      case 'tg':
        await sendTg(noticeConfig[type], 'EasyNode通知测试', '这是一条测试通知')
        break
      case 'webhook':
        await sendWebhook(noticeConfig[type], 'EasyNode通知测试', '这是一条测试通知')
        break
    }
    await notifyConfigDB.update({}, { $set: noticeConfig }, { upsert: true })
    return res.success({ msg: '测试通过 | 保存成功' })
  } catch (error) {
    return res.fail({ msg: error.message })
  }
}

async function getNotifyList({ res }) {
  const data = (await notifyDB.findAsync({})).filter(item => !OBSOLETE_TYPES.includes(item.type))
  res.success({ data })
}

async function updateNotifyList({ res, request }) {
  let { body: { type, sw } } = request
  if (!([true, false].includes(sw))) return res.fail({ msg: `Error type for sw：${ sw }, must be Boolean` })
  await notifyDB.updateAsync({ type }, { $set: { sw } })
  res.success()
}

export {
  getNotifyConfig,
  updateNotifyConfig,
  getNotifyList,
  updateNotifyList
}
