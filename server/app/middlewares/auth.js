import { apiPrefix } from '../config/index.js'
import { verifyAuthSync, enumLoginCode } from '../utils/verify-auth.js'
import { KeyDB } from '../utils/db-class.js'
const keyDB = new KeyDB().getInstance()
// 首次登录必须修改密码：在此之前只允许访问以下接口
const mustChangeAllowed = ['/user/profile', '/pwd', '/get-pub-pem', '/logout'].map(item => (apiPrefix + item))

let whitePath = [
  '/login',
  '/get-pub-pem'
].map(item => (apiPrefix + item))
logger.warn('路由白名单：', whitePath)

const useAuth = async (ctx, next) => {
  const { request, res, cookies } = ctx
  const { path, headers } = request
  if (whitePath.includes(path)) {
    return await next()
  }

  const { token } = headers
  if (!token) return res.fail({ msg: '未登录(token)', status: 401 })

  const session = cookies.get('session')
  if (!session) return res.fail({ msg: '未登录(session)', status: 401 })
  // 验证token
  const { code } = await verifyAuthSync(token, session)
  let failMsg = ''
  switch (code) {
    case enumLoginCode.SUCCESS: {
      const { mustChangePassword } = await keyDB.findOneAsync({})
      if (mustChangePassword && !mustChangeAllowed.includes(path)) {
        return res.fail({ msg: '首次登录必须先修改密码', status: 403, data: { code: 'MUST_CHANGE_PASSWORD' } })
      }
      ctx.state.sessionId = session
      return await next()
    }
    case enumLoginCode.EXPIRES:
      failMsg = 'TOKEN已过期, 请重新登录'
      break
    case enumLoginCode.SID_EXPIRES:
      failMsg = 'SESSION过期, 请重新登录'
      break
    case enumLoginCode.ERROR_TOKEN:
      failMsg = 'TOKEN校验失败, 请重新登录'
      break
    case enumLoginCode.REVOKED_TOKEN:
      failMsg = 'TOKEN已被注销, 请重新登录'
      break
    case enumLoginCode.ERROR_UID:
      logger.error('用户id校验失败(可能存在外部攻击): ', path)
      failMsg = 'UID错误!!!'
      break
  }
  logger.warn('验证失败: ', code, failMsg)
  return res.fail({ msg: failMsg || '身份验证失败(未知错误!)', status: 403 })
}

export default useAuth
