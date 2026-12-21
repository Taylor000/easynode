import jwt from 'jsonwebtoken'
import axios from 'axios'
import speakeasy from 'speakeasy'
import QRCode from 'qrcode'
import { UAParser as uap } from 'ua-parser-js'
import { v4 as uuidv4 } from 'uuid'
import PackageJsonModule from '../../package.json' with { type: 'json' }
const version = PackageJsonModule.version
import getLicenseInfo from '../utils/get-plus.js'
import { sendNoticeAsync } from '../utils/notify.js'
import { InvalidCiphertextError, RSADecryptAsync, AESEncryptAsync, SHA1Encrypt, SHA256Encrypt, hashPassword, verifyPassword } from '../utils/encrypt.js'
import { getSetting } from '../ops/settings.js'
import { audit, logLogin } from '../ops/audit.js'
import { getClientIP, getNetIPInfo, randomStr, timingSafeEqual } from '../utils/tools.js'
import { KeyDB, SessionDB } from '../utils/db-class.js'
import { RuntimeState } from '../utils/runtime-state.js'
import { DEFAULT_LOCK_DURATION_MS, DEFAULT_MAX_ATTEMPTS, loginAttemptLimiter } from '../utils/login-attempt-limiter.js'
import { cookieSecure } from '../config/index.js'
import { disconnectAllSessionConnections, revokeAllSessions } from '../utils/auth-session.js'

const keyDB = new KeyDB().getInstance()
const sessionDB = new SessionDB().getInstance()
const runtimeState = new RuntimeState().getInstance()

// 仅允许三种登录有效期：3天 / 7天 / 30天
const ALLOWED_JWT_EXPIRES = {
  '3d': 3 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000
}

const getpublicKey = async ({ res }) => {
  let { publicKey: data } = await keyDB.findOneAsync({})
  if (!data) return res.fail({ msg: 'publicKey not found, Try to restart the server', status: 500 })
  res.success({ data })
}

const parseLoginAgentInfo = (userAgent = '') => {
  const nativeMatch = userAgent.match(/^EasyNode-(Android|iOS|macOS|Windows|Linux|Native)\/(\S+)\s*(?:\(([^)]*)\))?/)
  if (nativeMatch) {
    const [, clientName, appVersion, parenContent = ''] = nativeMatch
    const parts = parenContent.split(';').map(s => s.trim()).filter(Boolean)
    return {
      browser: { name: `EasyNode ${ clientName }`, version: appVersion || '' },
      os: { name: clientName, version: parts.join('; ') || '' }
    }
  }
  return uap(userAgent)
}

const respondLoginLocked = (ctx, lockStatus) => {
  const { res } = ctx
  const retryAfterSeconds = lockStatus.retryAfterSeconds
  ctx.set('Retry-After', String(retryAfterSeconds))
  return res.fail({
    status: 429,
    data: { retryAfterSeconds },
    msg: `登录失败次数过多，请在 ${ retryAfterSeconds } 秒后重试`
  })
}

const notifyLoginLocked = async (clientIp) => {
  // 异步查询IP归属地，不阻塞锁定响应
  getNetIPInfo(clientIp).then(({ country = '未知', city = '未知' } = {}) => {
    sendNoticeAsync(
      'err_login',
      '登录错误提醒',
      `错误登录次数: ${ DEFAULT_MAX_ATTEMPTS }\n地点：${ country }${ city }\nIP: ${ clientIp }\n锁定时间: ${ DEFAULT_LOCK_DURATION_MS / 60_000 }分钟`
    )
  }).catch(error => {
    logger.error('查询登录锁定IP归属地失败:', error)
    // 即使IP查询失败也发送通知
    sendNoticeAsync(
      'err_login',
      '登录错误提醒',
      `错误登录次数: ${ DEFAULT_MAX_ATTEMPTS }\n地点：未知\nIP: ${ clientIp }\n锁定时间: ${ DEFAULT_LOCK_DURATION_MS / 60_000 }分钟`
    )
  })
}

const failLoginAttempt = (ctx, clientIp, msg) => {
  const loginName = String(ctx.request.body?.loginName || '')
  logLogin({ username: loginName, ip: clientIp, ok: false, reason: msg, ua: ctx.get('user-agent') })
  if (loginName) loginAttemptLimiter.recordFailure(`account:${ loginName.toLowerCase() }`)
  const lockStatus = loginAttemptLimiter.recordFailure(clientIp)
  if (lockStatus.locked) {
    if (lockStatus.justLocked) {
      notifyLoginLocked(clientIp).catch(error => logger.error('发送登录锁定通知失败:', error.message))
    }
    return respondLoginLocked(ctx, lockStatus)
  }
  return ctx.res.fail({
    status: 400,
    msg: `${ msg } ${ lockStatus.failedAttempts }/${ DEFAULT_MAX_ATTEMPTS }`
  })
}

const login = async (ctx) => {
  const { res, request } = ctx
  const clientIp = getClientIP(ctx.socket?.remoteAddress, ctx.get('x-forwarded-for')) || 'unknown'
  const lockStatus = loginAttemptLimiter.getStatus(clientIp)
  if (lockStatus.locked) return respondLoginLocked(ctx, lockStatus)
  const accountKey = `account:${ String(request.body?.loginName || '').toLowerCase() }`
  const accountLock = loginAttemptLimiter.getStatus(accountKey)
  if (accountLock.locked) return respondLoginLocked(ctx, accountLock)

  const body = request.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return failLoginAttempt(ctx, clientIp, '请求非法!')
  }

  let { loginName, ciphertext, jwtExpires, mfa2Token } = body
  const { header } = request
  if (
    typeof loginName !== 'string' || !loginName ||
    typeof ciphertext !== 'string' || !ciphertext ||
    typeof jwtExpires !== 'string' || !jwtExpires
  ) {
    return failLoginAttempt(ctx, clientIp, '请求非法!')
  }

  if (typeof ALLOWED_JWT_EXPIRES[jwtExpires] !== 'number') return failLoginAttempt(ctx, clientIp, '请求非法!')
  // Server Ops Center: 会话绝对有效期统一为设置值（默认 24 小时）
  const absoluteHours = Number(getSetting('session.absoluteHours')) || 24
  const jwtExpiresDuration = absoluteHours * 60 * 60 * 1000
  jwtExpires = `${ absoluteHours }h`
  const jwtExpireAt = Date.now() + jwtExpiresDuration

  let loginPwd
  try {
    loginPwd = await RSADecryptAsync(ciphertext)
  } catch (error) {
    if (error instanceof InvalidCiphertextError) return failLoginAttempt(ctx, clientIp, '请求非法!')
    logger.error('登录密码解密失败:', error)
    return res.fail({ status: 500, msg: '登录失败, 请查看服务端日志' })
  }

  let keyRecord
  try {
    keyRecord = await keyDB.findOneAsync({})
  } catch (error) {
    logger.error('读取登录配置失败:', error)
    return res.fail({ status: 500, msg: '登录失败, 请查看服务端日志' })
  }

  const { user, pwd, enableMFA2, secret, jwtToken, _id: userId } = keyRecord || {}
  if (
    typeof user !== 'string' || typeof pwd !== 'string' ||
    typeof jwtToken !== 'string' || !jwtToken || !userId
  ) {
    logger.error('登录配置缺少用户名、密码或签名密钥')
    return res.fail({ status: 500, msg: '登录失败, 请查看服务端日志' })
  }

  if (enableMFA2) {
    if (typeof secret !== 'string' || !secret) {
      logger.error('MFA2 已启用但缺少密钥')
      return res.fail({ status: 500, msg: '登录失败, 请查看服务端日志' })
    }
    let isValid
    try {
      isValid = speakeasy.totp.verify({ secret, encoding: 'base32', token: String(mfa2Token), window: 1 })
    } catch (error) {
      logger.error('MFA2 验证配置异常:', error)
      return res.fail({ status: 500, msg: '登录失败, 请查看服务端日志' })
    }
    if (!isValid) return failLoginAttempt(ctx, clientIp, 'MFA2验证失败')
  }

  try {
    // Server Ops Center: scrypt 校验；用户名不区分大小写，也可用邮箱登录
    const nameOk = timingSafeEqual(loginName.toLowerCase(), user.toLowerCase()) ||
      (keyRecord.email && timingSafeEqual(loginName.toLowerCase(), String(keyRecord.email).toLowerCase()))
    const passwordOk = verifyPassword(loginPwd, pwd)
    if (!nameOk || !passwordOk || keyRecord.disabled) {
      return failLoginAttempt(ctx, clientIp, keyRecord.disabled ? '账号已停用' : '用户名或密码错误')
    }
  } catch {
    return failLoginAttempt(ctx, clientIp, '请求非法!')
  }

  try {
    const { token, session, deviceId } = await beforeLoginHandler(
      clientIp,
      jwtExpires,
      jwtExpireAt,
      parseLoginAgentInfo(header?.['user-agent'] || ''),
      { jwtToken, userId }
    )
    loginAttemptLimiter.reset(clientIp)
    loginAttemptLimiter.reset(accountKey)
    logLogin({ username: user, ip: clientIp, ok: true, ua: header?.['user-agent'] || '' })
    audit({ actor: user, ip: clientIp, action: 'auth.login' })
    ctx.cookies.set('session', session, {
      httpOnly: true,
      expires: new Date(jwtExpireAt),
      sameSite: 'strict',
      secure: cookieSecure
    })
    return res.success({ data: { token, deviceId, mustChangePassword: Boolean(keyRecord.mustChangePassword) }, msg: '登录成功' })
  } catch (error) {
    logger.error('登录失败:', error)
    return res.fail({ status: 500, msg: '登录失败, 请查看服务端日志' })
  }
}

const beforeLoginHandler = async (clientIp, jwtExpires, jwtExpireAt, agentInfo, authSnapshot) => {
  const session = uuidv4()
  const deviceId = uuidv4()
  const { jwtToken, userId } = authSnapshot
  let token = jwt.sign({ create: Date.now(), userId, session }, `${ jwtToken }-${ userId }`, { expiresIn: jwtExpires })
  const tokenHash = SHA256Encrypt(token)
  token = await AESEncryptAsync(token) // 对称加密token后再传输给前端

  // 先插入session记录，IP信息使用占位符
  await sessionDB.insertAsync({
    session,
    tokenHash,
    userId,
    deviceId,
    revoked: false,
    ip: clientIp,
    country: '查询中',
    city: '查询中',
    agentInfo,
    create: Date.now(),
    expireAt: jwtExpireAt
  })

  // 异步查询IP归属地并更新数据库（不阻塞登录响应）
  getNetIPInfo(clientIp).then(clientIPInfo => {
    const { ip, country, city } = clientIPInfo || {}
    logger.info('登录成功:', JSON.stringify({ ip, ua: [agentInfo?.browser?.name, agentInfo?.os?.name].filter(Boolean).join(' / ') || 'unknown' }))

    // 更新session记录中的IP信息
    sessionDB.updateAsync({ session }, { $set: { ip, country, city } }).catch(error => {
      logger.error('更新IP归属地信息失败:', error)
    })

    // 登录通知
    sendNoticeAsync('login', '登录提醒', `地点：${ country + city }\nIP: ${ ip }\n设备信息: ${ agentInfo?.browser?.name } ${ agentInfo?.os?.name }`)
  }).catch(error => {
    logger.error('查询IP归属地失败:', error)
    // 即使查询失败也更新为未知，避免一直显示"查询中"
    sessionDB.updateAsync({ session }, { $set: { country: '未知', city: '未知' } }).catch(e => {
      logger.error('更新IP归属地信息失败:', e)
    })
  })

  return { token, session, deviceId }
}

const updatePwd = async (ctx) => {
  const { res, request } = ctx
  let { body: { oldLoginName, oldPwd, newLoginName, newPwd, newEmail } } = request
  let keyObj = await keyDB.findOneAsync({})
  let { user, pwd } = keyObj
  let clearOld
  try { clearOld = await RSADecryptAsync(oldPwd) } catch { return res.fail({ data: false, msg: '请求非法' }) }
  if (String(oldLoginName || '').toLowerCase() !== user.toLowerCase() || !verifyPassword(clearOld, pwd)) {
    return res.fail({ data: false, msg: '原用户名或密码校验失败' })
  }
  newLoginName = String(newLoginName || '').trim()
  if (!/^[A-Za-z0-9_.@-]{2,64}$/.test(newLoginName)) return res.fail({ data: false, msg: '用户名只能包含字母、数字及 _ . @ -，长度 2-64' })
  let clearNew
  try { clearNew = await RSADecryptAsync(newPwd) } catch { return res.fail({ data: false, msg: '请求非法' }) }
  const minLen = Number(getSetting('password.minLength')) || 8
  // 项目约束：最少 8 位，不做其他复杂度限制
  if (typeof clearNew !== 'string' || clearNew.length < minLen) return res.fail({ data: false, msg: `新密码至少 ${ minLen } 位` })
  if (newEmail !== undefined) {
    newEmail = String(newEmail || '').trim()
    if (newEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return res.fail({ data: false, msg: '邮箱格式不正确' })
    keyObj.email = newEmail
  }
  keyObj.user = newLoginName
  keyObj.pwd = hashPassword(clearNew)
  keyObj.mustChangePassword = false
  keyObj.passwordChangedAt = Date.now()
  keyObj.jwtToken = randomStr(32)
  await keyDB.updateAsync({ _id: keyObj._id }, { $set: keyObj })
  try {
    await revokeAllSessions(sessionDB)
  } finally {
    disconnectAllSessionConnections()
  }
  ctx.cookies.set('session', '', {
    httpOnly: true,
    expires: new Date(0),
    sameSite: 'strict',
    secure: cookieSecure
  })
  const ip = getClientIP(ctx.socket?.remoteAddress, ctx.get('x-forwarded-for'))
  audit({ actor: newLoginName, ip, action: 'auth.update_account', meta: { oldUser: user, newUser: newLoginName, emailChanged: newEmail !== undefined } })
  sendNoticeAsync('updatePwd', '用户密码修改提醒', `原用户名：${ user }\n更新用户名: ${ newLoginName }`)
  res.success({ data: true, msg: '修改成功，请重新登录' })
}

const getProfile = async ({ res }) => {
  const { user, email = '', mustChangePassword = false, enableMFA2 = false, passwordChangedAt = 0 } = await keyDB.findOneAsync({})
  res.success({ data: { username: user, email, mustChangePassword, enableMFA2, passwordChangedAt } })
}

const getEasynodeVersion = async ({ res }) => {
  // Server Ops Center: 不连外部检查更新（禁止自动更新）
  res.success({ data: { version, upstream: 'EasyNode', checkDisabled: true }, msg: 'success' })
}

let tempSecret = null
const getMFA2Status = async ({ res }) => {
  const { enableMFA2 = false } = await keyDB.findOneAsync({})
  res.success({ data: enableMFA2, msg: 'success' })
}
const getMFA2Code = async ({ res }) => {
  const { user, enableMFA2: mfaOn } = await keyDB.findOneAsync({})
  // 已启用时必须先用当前验证码关闭，防止会话被盗后被直接替换密钥
  if (mfaOn) return res.fail({ msg: '两步验证已启用，如需更换请先关闭' })
  let { otpauth_url, base32 } = speakeasy.generateSecret({ name: `EasyNode-${ user }`, length: 20 })
  tempSecret = base32
  const qrImage = await QRCode.toDataURL(otpauth_url)
  const data = { qrImage, secret: tempSecret }
  res.success({ data, msg: 'success' })
}

const enableMFA2 = async ({ res, request }) => {
  const { body: { token } } = request
  if (!token) return res.fail({ data: false, msg: '参数错误' })
  if (!tempSecret) return res.fail({ msg: '请先获取二维码' })
  try {
    const isValid = speakeasy.totp.verify({ secret: tempSecret, encoding: 'base32', token, window: 1 })
    if (!isValid) return res.fail({ msg: '验证失败' })
    const keyConfig = await keyDB.findOneAsync({})
    if (keyConfig.enableMFA2) return res.fail({ msg: '两步验证已启用，如需更换请先关闭' })
    keyConfig.enableMFA2 = true
    keyConfig.secret = tempSecret
    tempSecret = null
    await keyDB.updateAsync({ _id: keyConfig._id }, { $set: keyConfig })
    res.success({ msg: '验证成功' })
  } catch (error) {
    logger.error('MFA2验证失败:', error.message)
    res.fail({ msg: `验证失败: ${ error.message }` })
  }
}

const disableMFA2 = async ({ res, request }) => {
  const { body: { token } } = request
  if (!token) return res.fail({ data: false, msg: '请输入MFA2验证码' })

  try {
    const keyConfig = await keyDB.findOneAsync({})
    const { secret } = keyConfig

    // 验证MFA2 token
    const isValid = speakeasy.totp.verify({ secret, encoding: 'base32', token: String(token), window: 1 })
    if (!isValid) return res.fail({ msg: '验证码错误' })

    // 验证通过，禁用MFA2
    keyConfig.enableMFA2 = false
    keyConfig.secret = null
    await keyDB.updateAsync({ _id: keyConfig._id }, { $set: keyConfig })
    res.success({ msg: '禁用成功' })
  } catch (error) {
    logger.error('禁用MFA2失败:', error.message)
    res.fail({ msg: `禁用失败: ${ error.message }` })
  }
}

export {
  getProfile,
  login,
  getpublicKey,
  updatePwd,
  getEasynodeVersion,
  getMFA2Status,
  getMFA2Code,
  enableMFA2,
  disableMFA2
}
