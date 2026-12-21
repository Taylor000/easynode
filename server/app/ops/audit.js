// 审计日志：绝不记录秘密
import { run, all, get } from './db.js'
import { redactText } from './redact.js'

export function audit({ actor = 'system', ip = '', action, target = '', result = 'ok', meta = null }) {
  try {
    const metaText = meta ? redactText(JSON.stringify(meta)) : null
    run('INSERT INTO audit_logs (ts, actor, ip, action, target, result, meta) VALUES (?, ?, ?, ?, ?, ?, ?)',
      Date.now(), actor, ip, action, String(target || ''), result, metaText)
  } catch (err) {
    logger.error('写入审计日志失败:', err.message)
  }
}

export function listAudit({ page = 1, pageSize = 50, action = '', actor = '', since = 0, until = 0 } = {}) {
  const where = []
  const args = []
  if (action) { where.push('action LIKE ?'); args.push(`%${ action }%`) }
  if (actor) { where.push('actor = ?'); args.push(actor) }
  if (since) { where.push('ts >= ?'); args.push(Number(since)) }
  if (until) { where.push('ts <= ?'); args.push(Number(until)) }
  const clause = where.length ? `WHERE ${ where.join(' AND ') }` : ''
  const total = get(`SELECT COUNT(*) AS c FROM audit_logs ${ clause }`, ...args).c
  const limit = Math.min(Number(pageSize) || 50, 500)
  const offset = (Math.max(Number(page) || 1, 1) - 1) * limit
  const rows = all(`SELECT * FROM audit_logs ${ clause } ORDER BY id DESC LIMIT ? OFFSET ?`, ...args, limit, offset)
  return { total, rows }
}

export function logLogin({ username, ip, ok, reason = '', ua = '' }) {
  try {
    run('INSERT INTO login_logs (ts, username, ip, ok, reason, ua) VALUES (?, ?, ?, ?, ?, ?)',
      Date.now(), String(username || '').slice(0, 64), ip, ok ? 1 : 0, reason, String(ua || '').slice(0, 300))
  } catch (err) {
    logger.error('写入登录日志失败:', err.message)
  }
}
