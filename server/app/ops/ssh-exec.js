// SSH 命令执行器（任务系统、检测、受控处理器共用）
// 安全传参：脚本经 stdin 交给远端 bash，不进入命令行；秘密写入远端 700 临时目录中的文件，
// 由 trap 在退出时删除；普通参数以 P_<NAME> 环境变量导出（值单引号转义）。
import crypto from 'node:crypto'
import ssh2Module from 'ssh2'
import { getConnectionOptions } from '../socket/terminal.js'
import { getSetting } from './settings.js'
import { makeHostVerifier } from './host-keys.js'
const { Client } = ssh2Module

export const shQuote = (v) => `'${ String(v).replace(/'/g, `'\\''`) }'`

export function buildRemoteScript({ script, params = {}, secrets = {} }) {
  const tag = crypto.randomBytes(12).toString('hex')
  const exports = Object.entries(params)
    .filter(([k]) => /^[A-Z0-9_]{1,64}$/.test(k))
    .map(([k, v]) => `export P_${ k }=${ shQuote(v ?? '') }`)
    .join('\n')
  const secretLines = Object.entries(secrets)
    .filter(([k]) => /^[A-Z0-9_]{1,64}$/.test(k))
    .map(([k, v]) => `${ k }=${ Buffer.from(String(v), 'utf8').toString('base64') }`)
    .join('\n')
  const body = [
    '#!/bin/bash',
    'export LC_ALL=C LANG=C DEBIAN_FRONTEND=noninteractive',
    'secret() { grep -m1 "^$1=" "$SECRET_FILE" 2>/dev/null | cut -d= -f2- | base64 -d; }',
    exports,
    script
  ].join('\n')
  // 外层包装：只有这一段由远端 bash 从 stdin 读取
  return [
    'umask 077',
    '__ops_dir=$(mktemp -d /tmp/.ops.XXXXXXXX) || exit 97',
    'trap \'rm -rf "$__ops_dir"\' EXIT',
    `cat > "$__ops_dir/s" <<'__OPS_SECRET_${ tag }'`,
    secretLines,
    `__OPS_SECRET_${ tag }`,
    `cat > "$__ops_dir/run.sh" <<'__OPS_SCRIPT_${ tag }'`,
    body,
    `__OPS_SCRIPT_${ tag }`,
    'SECRET_FILE="$__ops_dir/s" bash "$__ops_dir/run.sh" </dev/null 2>&1',
    '__ops_rc=$?',
    'exit $__ops_rc',
    ''
  ].join('\n')
}

// 建立已认证的 SSH 连接（指纹校验在 getConnectionOptions 中强制）
export async function connectHost(hostId, { override = null } = {}) {
  const { authInfo, hostInfo } = await getConnectionOptions(hostId)
  if (hostInfo.proxyType === 'proxyServer' && hostInfo.proxyServer) {
    throw new Error('任务执行暂不支持经代理连接的服务器，请使用终端')
  }
  if (hostInfo.proxyType === 'jumpHosts' && Array.isArray(hostInfo.jumpHosts) && hostInfo.jumpHosts.length) {
    throw new Error('跳板机功能已禁用')
  }
  const opts = { ...authInfo, readyTimeout: Number(getSetting('ssh.authTimeoutSec')) * 1000 }
  if (override) {
    Object.assign(opts, override)
    if (override.port && override.port !== authInfo.port) {
      // 新端口：必须呈现与原端口一致的已信任主机密钥
      opts.hostVerifier = override.hostVerifier || makeHostVerifier(authInfo.host, authInfo.port)
    }
  }
  const authType = authInfo.authType
  return new Promise((resolve, reject) => {
    const client = new Client()
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      client.end()
      reject(new Error('SSH 连接超时'))
    }, Number(getSetting('ssh.connectTimeoutSec')) * 1000 + Number(getSetting('ssh.authTimeoutSec')) * 1000)
    client.on('keyboard-interactive', (name, instr, lang, prompts, finish) => finish([authInfo[authType]]))
    client.on('ready', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ client, authInfo, hostInfo })
    })
    client.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const msg = /verification failed|Host denied/i.test(err.message)
        ? '主机公钥指纹与已信任记录不一致，连接已阻断'
        : err.level === 'client-authentication' ? 'SSH 认证失败' : err.message
      reject(new Error(msg))
    })
    client.connect({ tryKeyboard: true, ...opts })
  })
}

// 执行一次远端脚本。onData 用于实时输出。返回 { exitCode, output, timedOut }
export function execScript(client, { script, params, secrets, timeoutSec, onData, outputLimit }) {
  const payload = buildRemoteScript({ script, params, secrets })
  const limit = outputLimit || Number(getSetting('task.outputLimitBytes'))
  return new Promise((resolve, reject) => {
    client.exec('bash -s', (err, stream) => {
      if (err) return reject(err)
      const chunks = []
      let size = 0
      let total = 0
      let exitCode = null
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        try { stream.signal('KILL') } catch { /* ignore */ }
        try { stream.close() } catch { /* ignore */ }
      }, Math.max(5, Number(timeoutSec) || 600) * 1000)
      const onChunk = (buf) => {
        total += buf.length
        // 内存中最多保留 limit*2，最终由 truncateOutput 截断
        if (size < limit * 2) { chunks.push(buf); size += buf.length } else {
          chunks.push(buf)
          size += buf.length
          while (size > limit * 2 && chunks.length > 1) {
            const removed = chunks.splice(1, 1)[0]
            size -= removed.length
          }
        }
        if (onData) onData(buf.toString('utf8'))
      }
      stream.on('data', onChunk)
      stream.stderr.on('data', onChunk)
      stream.on('exit', (code) => { exitCode = typeof code === 'number' ? code : null })
      stream.on('close', () => {
        clearTimeout(timer)
        resolve({ exitCode, output: Buffer.concat(chunks).toString('utf8'), totalBytes: total, timedOut })
      })
      stream.end(payload)
    })
  })
}

// 便捷：连接 -> 执行 -> 断开
export async function runOnHost(hostId, opts) {
  const { client } = await connectHost(hostId, opts.connect || {})
  try {
    return await execScript(client, opts)
  } finally {
    client.end()
  }
}
