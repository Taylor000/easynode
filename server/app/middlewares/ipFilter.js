// 白名单IP
import { isAllowedIp, getClientIP } from '../utils/tools.js'


const ipFilter = async (ctx, next) => {
  const requestIP = getClientIP(ctx.socket.remoteAddress, ctx.get('x-forwarded-for'))
  if (isAllowedIp(requestIP)) return await next()
  // Server Ops Center: 不在名单中一律 404，不提示白名单的存在
  ctx.status = 404
  ctx.body = 'Not Found'
}

export default ipFilter
