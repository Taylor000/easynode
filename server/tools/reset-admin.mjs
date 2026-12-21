// 重置管理员密码：必须在应用停止时运行，见 deploy/scripts/reset-admin-password.sh
// 新密码从 INIT_ADMIN_PASSWORD_FILE 读取（由宿主机脚本生成，不出现在命令行），下次登录强制修改。
// 可选参数：--disable-mfa（同时关闭两步验证，用于丢失验证器的情况）
import fs from 'node:fs'
import crypto from 'node:crypto'
import { hashPassword } from '../app/utils/encrypt.js'
// 使用应用自身的单例（encrypt.js 已引用 KeyDB），避免同一文件被两个实例同时加载写入
import { KeyDB, SessionDB } from '../app/utils/db-class.js'

globalThis.logger ||= console
const disableMfa = process.argv.includes('--disable-mfa')
const pwFile = process.env.INIT_ADMIN_PASSWORD_FILE || '/run/secrets/initial_admin_password'
const pwd = fs.readFileSync(pwFile, 'utf8').trim()
if (pwd.length < 8) { console.error('新密码至少 8 位'); process.exit(2) }

const keyDB = new KeyDB().getInstance()
const rec = await keyDB.findOneAsync({})
if (!rec) { console.error('尚未初始化管理员，直接启动应用即可'); process.exit(1) }

const patch = { pwd: hashPassword(pwd), mustChangePassword: true, passwordChangedAt: Date.now(), jwtToken: crypto.randomBytes(16).toString('hex') }
if (disableMfa) Object.assign(patch, { enableMFA2: false, secret: null })
await keyDB.updateAsync({ _id: rec._id }, { $set: patch })
await keyDB.compactDatafileAsync()

// 撤销所有已登录会话
const sessionDB = new SessionDB().getInstance()
const { numAffected: revoked } = await sessionDB.updateAsync({ revoked: false }, { $set: { revoked: true } }, { multi: true })
await sessionDB.compactDatafileAsync()

// 审计
try {
  const { audit } = await import('../app/ops/audit.js')
  audit({ actor: 'host-root', ip: 'localhost', action: 'auth.reset_admin_password', target: rec.user, meta: { mfaDisabled: disableMfa, sessionsRevoked: revoked } })
} catch (err) { console.warn('写入审计日志失败（不影响重置）:', err.message) }

console.log(`已重置管理员「${ rec.user }」的密码；撤销 ${ revoked } 个会话${ disableMfa ? '；已关闭两步验证' : '' }。下次登录必须修改密码。`)
