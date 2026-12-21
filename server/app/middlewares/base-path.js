// Server Ops Center: 管理入口固定在 BASE_PATH（默认 /admin），其余路径一律 404。
// 进入后剥离前缀，下游沿用 EasyNode 原有路由（/api/v1、/sftp-cache、静态资源）。
import { basePath } from '../config/index.js'
import { isLoopbackIP } from '../utils/tools.js'

const useBasePath = async (ctx, next) => {
  if (ctx.path === '/healthz') {
    // 仅本机（容器内健康检查）可访问，不返回业务数据
    if (!isLoopbackIP(String(ctx.socket.remoteAddress || '').replace(/^::ffff:/, ''))) { ctx.status = 404; ctx.body = 'Not Found'; return }
    ctx.body = { ok: true }
    return
  }
  if (ctx.path !== basePath && !ctx.path.startsWith(basePath + '/')) {
    ctx.status = 404
    ctx.body = 'Not Found'
    return
  }
  if (ctx.path === basePath) { ctx.redirect(basePath + '/'); return }
  ctx.path = ctx.path.slice(basePath.length) || '/'
  await next()
}

export default useBasePath
