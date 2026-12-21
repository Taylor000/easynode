// 敏感接口：要求近期「再次验证身份」（ops/reauth.js），成功后写审计日志
import { requireReauth } from '../ops/reauth.js'
import { audit } from '../ops/audit.js'
import { KeyDB } from '../utils/db-class.js'
import { getClientIP } from '../utils/tools.js'

const keyDB = new KeyDB().getInstance()

export const sensitive = (action) => async (ctx, next) => {
  try {
    requireReauth(ctx)
  } catch (err) {
    return ctx.res.fail({ status: 403, msg: err.message, data: { code: err.code } })
  }
  await next()
  const ok = ctx.status >= 200 && ctx.status < 300
  const target = ctx.params?.id || ctx.request.body?.id || (Array.isArray(ctx.request.body?.ids) ? ctx.request.body.ids.join(',') : '') || ctx.request.body?.name || ''
  audit({
    actor: (await keyDB.findOneAsync({}))?.user || 'admin',
    ip: getClientIP(ctx.socket?.remoteAddress, ctx.get('x-forwarded-for')),
    action,
    target: String(target).slice(0, 200),
    result: ok ? 'ok' : 'failed'
  })
}
