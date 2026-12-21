// 敏感操作再次认证状态（按会话，仅内存）
const reauthUntil = new Map()
export const grantReauth = (sessionId, ms) => reauthUntil.set(sessionId, Date.now() + ms)
export function requireReauth(ctx) {
  const until = reauthUntil.get(ctx.state.sessionId)
  if (!until || until < Date.now()) {
    throw Object.assign(new Error('该操作需要再次验证身份'), { status: 403, code: 'REAUTH_REQUIRED' })
  }
}
