// Server Ops Center 前端公共工具
import dayjs from 'dayjs'

export const fmtTime = (ts) => (ts ? dayjs(ts).format('YYYY-MM-DD HH:mm:ss') : '--')
export const fmtAgo = (ts) => {
  if (!ts) return '--'
  const s = Math.round((Date.now() - ts) / 1000)
  if (s < 60) return `${ s } 秒前`
  if (s < 3600) return `${ Math.round(s / 60) } 分钟前`
  if (s < 86400) return `${ Math.round(s / 3600) } 小时前`
  return `${ Math.round(s / 86400) } 天前`
}
export const fmtBytes = (n) => {
  if (n === null || n === undefined) return '--'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = Number(n)
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${ v.toFixed(i ? 1 : 0) } ${ u[i] }`
}
export const pct = (used, total) => (total ? Math.round((used / total) * 100) : null)

export const STATUS = {
  pending: { text: '等待中', type: 'info' },
  running: { text: '执行中', type: 'primary' },
  success: { text: '成功', type: 'success' },
  partial: { text: '部分成功', type: 'warning' },
  failed: { text: '失败', type: 'danger' },
  skipped: { text: '已跳过', type: 'info' },
  cancelled: { text: '已取消', type: 'info' },
  timeout: { text: '超时（结果未知）', type: 'warning' },
  unknown: { text: '结果未知', type: 'warning' },
  planned: { text: '待执行', type: 'info' }
}
export const statusText = (s) => STATUS[s]?.text || s
export const statusType = (s) => STATUS[s]?.type || 'info'
export const RISK = { low: { text: '低风险', type: 'success' }, medium: { text: '中风险', type: 'warning' }, high: { text: '高风险', type: 'danger' } }

// 在浏览器中生成随机密码（服务端永不回传秘密参数）
export function randomPassword(len = 16) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789-_#%+='
  const buf = new Uint32Array(len)
  crypto.getRandomValues(buf)
  return Array.from(buf, n => chars[n % chars.length]).join('')
}
