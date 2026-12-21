// 受控处理器：修改 root 密码（文档 §8.2）
// 秘密不进入命令正文/进程参数/日志：经 stdin 写入远端 600 临时文件，由 bash 内建 printf 送入 chpasswd
import ssh2Module from 'ssh2'
import { getSetting } from '../settings.js'
import { makeHostVerifier, assertTrusted } from '../host-keys.js'
import { AESEncryptAsync, AESDecryptAsync } from '../../utils/encrypt.js'
import { audit } from '../audit.js'
import { HostListDB, CredentialsDB } from '../../utils/db-class.js'
const { Client } = ssh2Module
const hostListDB = new HostListDB().getInstance()
const credentialsDB = new CredentialsDB().getInstance()

function tryPasswordLogin(host, port, username, password) {
  assertTrusted(host, port)
  return new Promise((resolve) => {
    const c = new Client()
    const done = (ok, msg) => { try { c.end() } catch { /* ignore */ } resolve({ ok, msg }) }
    c.on('ready', () => done(true, 'ok'))
    c.on('error', (e) => done(false, e.level === 'client-authentication' ? '认证失败' : e.message))
    c.on('keyboard-interactive', (n, i, l, prompts, finish) => finish([password]))
    c.connect({
      host, port, username, password, tryKeyboard: true,
      hostVerifier: makeHostVerifier(host, port),
      readyTimeout: Number(getSetting('ssh.authTimeoutSec')) * 1000
    })
  })
}

export async function rootPasswordHandler(ctx) {
  const { task, target, secrets, conn, append, exec, markSubmitted } = ctx
  const pwd = secrets.NEW_PASSWORD || ''
  const minLen = Number(getSetting('password.minLength')) || 8
  if (pwd.length < minLen) return { status: 'failed', error: `新密码至少 ${ minLen } 位（可在表单中点击「生成随机密码」）` }
  if (/[\r\n:]/.test(pwd)) return { status: 'failed', error: '密码不能包含换行或冒号' }
  const { host, port, username } = conn.authInfo
  if (username !== 'root') {
    const sudoCheck = await exec('[ "$(id -u)" = "0" ] && echo ROOT || echo NOTROOT', { timeoutSec: 20 })
    if (!/ROOT/.test(sudoCheck.output) || /NOTROOT/.test(sudoCheck.output)) return { status: 'failed', error: '当前 SSH 用户不是 root，无法修改 root 密码' }
  }
  const info = await exec(`echo "PASSWORD_AUTH=$(sshd -T 2>/dev/null | awk '/^passwordauthentication/{print $2}')"; echo "PERMIT_ROOT=$(sshd -T 2>/dev/null | awk '/^permitrootlogin/{print $2}')"`, { timeoutSec: 20 })
  const passwordAuth = /PASSWORD_AUTH=yes/.test(info.output)
  const permitRoot = /PERMIT_ROOT=yes/.test(info.output)
  append(`[检测] sshd PasswordAuthentication=${ passwordAuth ? 'yes' : 'no' }，PermitRootLogin=${ permitRoot ? 'yes' : 'no/受限' }\n`)

  markSubmitted()
  const r = await exec(`
[ "$(id -u)" = "0" ] || { echo "需要 root"; exit 3; }
printf 'root:%s\\n' "$(secret NEW_PASSWORD)" | chpasswd
rc=$?
[ $rc -eq 0 ] && echo "CHPASSWD_OK" || echo "CHPASSWD_FAIL rc=$rc"
exit $rc
`, { timeoutSec: 60 })
  if (r.exitCode === null) return { status: 'unknown', error: '连接中断，密码可能已修改也可能未修改，请勿盲目重试，先用旧/新密码分别核实' }
  if (r.exitCode !== 0) return { status: 'failed', exitCode: r.exitCode, error: 'chpasswd 执行失败，密码未修改' }

  // 登录验证（仅当 sshd 允许 root 密码登录时可验证；不擅自开启密码认证）
  let verifyStatus = 'limited'
  let verifyOutput = ''
  if (passwordAuth && permitRoot) {
    const v = await tryPasswordLogin(host, port, 'root', pwd)
    verifyStatus = v.ok ? 'passed' : 'failed'
    verifyOutput = v.ok ? '已用新密码通过 SSH 实际登录验证' : `新密码登录验证失败：${ v.msg }`
  } else {
    verifyOutput = 'sshd 不允许 root 密码登录，无法通过 SSH 验证新密码（未修改 sshd 设置）。chpasswd 已成功执行。'
  }
  append(`[验证] ${ verifyOutput }\n`)

  // 仅在确认成功后更新本地加密凭据
  let credentialNote = '本地凭据未使用该密码，无需更新'
  const hostRec = await hostListDB.findOneAsync({ _id: target.host_id })
  if (username === 'root' && verifyStatus === 'passed') {
    if (hostRec.authType === 'password') {
      await hostListDB.updateAsync({ _id: target.host_id }, { $set: { password: await AESEncryptAsync(pwd) } })
      credentialNote = '已更新本地加密凭据'
    } else if (hostRec.authType === 'credential') {
      const credId = await AESDecryptAsync(hostRec.credential)
      const cred = await credentialsDB.findOneAsync({ _id: credId })
      let sharedCount = 0
      for (const h of await hostListDB.findAsync({ authType: 'credential' })) {
        if (await AESDecryptAsync(h.credential).catch(() => '') === credId) sharedCount++
      }
      if (cred?.authType === 'password' && sharedCount === 1) {
        await credentialsDB.updateAsync({ _id: credId }, { $set: { password: await AESEncryptAsync(pwd) } })
        credentialNote = '已更新本地加密凭据'
      } else if (cred?.authType === 'password') {
        credentialNote = `凭据「${ cred.name }」被 ${ sharedCount } 台服务器共用，未自动更新，请手动处理`
      }
    }
  } else if (username === 'root' && hostRec.authType === 'password') {
    credentialNote = '未能验证新密码，本地凭据保持不变；如需更新请确认后手动修改'
  }
  append(`[凭据] ${ credentialNote }\n`)
  audit({ actor: task.operator, action: 'ssh.root_password', target: target.host_id, result: verifyStatus === 'failed' ? 'verify_failed' : 'ok', meta: { verifyStatus, credentialNote } })
  if (verifyStatus === 'failed') return { status: 'failed', exitCode: 0, verifyStatus, verifyOutput, error: '密码已修改但登录验证失败，请通过控制台核实，禁止盲目重试' }
  return { status: 'success', exitCode: 0, verifyStatus, verifyOutput: verifyOutput + '；' + credentialNote }
}
