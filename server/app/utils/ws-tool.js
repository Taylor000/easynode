import { Server } from 'socket.io'
import { verifyWsAuthSync } from './verify-auth.js'
import { registerSocketServer } from './auth-session.js'
import { basePath } from '../config/index.js'

// Server Ops Center: 仅接受可信 Origin（PUBLIC_ORIGIN，逗号分隔）；路径挂在 BASE_PATH 下
const trustedOrigins = String(process.env.PUBLIC_ORIGIN || '')
  .split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean)

export const isTrustedOrigin = (origin) => {
  if (!origin) return false
  if (trustedOrigins.length === 0) return process.env.EXEC_ENV === 'local'
  return trustedOrigins.includes(String(origin).replace(/\/+$/, ''))
}

const createSecureWs = (httpServer, path, otherConfig = {}) => {
  const serverIo = new Server(httpServer, {
    path: basePath + path,
    cors: {
      origin: (origin, cb) => cb(null, isTrustedOrigin(origin)),
      credentials: true
    },
    allowRequest: (req, cb) => {
      const ok = isTrustedOrigin(req.headers.origin)
      if (!ok) logger.warn(`拒绝不可信 Origin 的 WebSocket 请求: ${ req.headers.origin || '(无)' } ${ path }`)
      cb(ok ? null : 'origin not allowed', ok)
    },
    pingInterval: 25000, // Cloudflare 空闲约 100 秒断开
    pingTimeout: 20000,
    ...otherConfig
  })
  serverIo.use(verifyWsAuthSync)
  registerSocketServer(serverIo)
  return serverIo
}

export {
  createSecureWs
}
