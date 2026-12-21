// SSH 主机公钥指纹信任（不可关闭）
import crypto from 'node:crypto'
import ssh2Module from 'ssh2'
import { get, run, all } from './db.js'
import { audit } from './audit.js'
const { Client } = ssh2Module

export class HostKeyError extends Error {
  constructor(code, message, info = {}) {
    super(message)
    this.name = 'HostKeyError'
    this.code = code
    this.info = info
  }
}

const normHost = (host) => String(host || '').trim().toLowerCase()

export function fingerprintOf(keyBuf) {
  return 'SHA256:' + crypto.createHash('sha256').update(keyBuf).digest('base64').replace(/=+$/, '')
}

export function algoOf(keyBuf) {
  try {
    const len = keyBuf.readUInt32BE(0)
    return keyBuf.subarray(4, 4 + len).toString('ascii')
  } catch {
    return 'unknown'
  }
}

export function getHostKey(host, port) {
  return get('SELECT * FROM ssh_host_keys WHERE host = ? AND port = ?', normHost(host), Number(port))
}

export function listHostKeys() {
  return all('SELECT * FROM ssh_host_keys ORDER BY host, port')
}

// 连接前检查：没有已信任指纹时直接拒绝，不尝试认证
export function assertTrusted(host, port) {
  const rec = getHostKey(host, port)
  if (!rec || rec.status === 'pending') {
    throw new HostKeyError('HOSTKEY_UNCONFIRMED', `主机 ${ host }:${ port } 的公钥指纹尚未确认，请先在「服务器管理」中扫描并确认指纹`)
  }
  if (rec.status === 'mismatch') {
    throw new HostKeyError('HOSTKEY_MISMATCH', `主机 ${ host }:${ port } 的公钥指纹已变化（原 ${ rec.fingerprint }，现 ${ rec.pending_fingerprint }），连接已阻断，请核实后重新确认`)
  }
  return rec
}

// 注入 ssh2 connect 选项的校验器
export function makeHostVerifier(host, port) {
  const h = normHost(host)
  const p = Number(port)
  return (keyBuf) => {
    const fp = fingerprintOf(keyBuf)
    const algo = algoOf(keyBuf)
    const rec = getHostKey(h, p)
    if (rec && rec.status === 'trusted' && rec.fingerprint === fp) return true
    if (rec && rec.status === 'trusted' && rec.fingerprint !== fp) {
      run('UPDATE ssh_host_keys SET status = ?, pending_fingerprint = ?, pending_algo = ? WHERE host = ? AND port = ?', 'mismatch', fp, algo, h, p)
      audit({ action: 'hostkey.mismatch', target: `${ h }:${ p }`, result: 'blocked', meta: { old: rec.fingerprint, new: fp } })
      logger.warn(`主机指纹变化，已阻断: ${ h }:${ p }`)
    }
    return false
  }
}

// 首次接入：只获取指纹，不认证
export function scanHostKey(host, port, { sock = null, timeoutMs = 10000 } = {}) {
  const h = normHost(host)
  const p = Number(port)
  return new Promise((resolve, reject) => {
    const client = new Client()
    let captured = null
    const timer = setTimeout(() => {
      client.end()
      if (!captured) reject(new Error('获取主机公钥超时'))
    }, timeoutMs)
    client.on('error', () => {
      clearTimeout(timer)
      if (captured) return resolve(captured)
      reject(new Error('无法获取主机公钥（网络不可达或非 SSH 服务）'))
    })
    client.on('ready', () => { client.end() })
    client.connect({
      host: h, port: p, sock: sock || undefined, username: '__hostkey_scan__',
      readyTimeout: timeoutMs,
      hostVerifier: (keyBuf) => {
        captured = { fingerprint: fingerprintOf(keyBuf), algo: algoOf(keyBuf) }
        clearTimeout(timer)
        resolve(captured)
        return false // 中止，不进行认证
      }
    })
  }).then((result) => {
    const rec = getHostKey(h, p)
    const now = Date.now()
    if (!rec) {
      run(`INSERT INTO ssh_host_keys (host, port, algo, fingerprint, status, pending_fingerprint, pending_algo, first_seen)
           VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`, h, p, result.algo, '', result.fingerprint, result.algo, now)
    } else if (rec.status === 'trusted' && rec.fingerprint !== result.fingerprint) {
      run('UPDATE ssh_host_keys SET status = ?, pending_fingerprint = ?, pending_algo = ? WHERE host = ? AND port = ?', 'mismatch', result.fingerprint, result.algo, h, p)
    } else if (rec.status !== 'trusted') {
      run('UPDATE ssh_host_keys SET pending_fingerprint = ?, pending_algo = ? WHERE host = ? AND port = ?', result.fingerprint, result.algo, h, p)
    }
    return { ...result, record: getHostKey(h, p) }
  })
}

// 管理员确认：必须带上看到的指纹，防止确认期间指纹再次变化
export function confirmHostKey(host, port, fingerprint, actor) {
  const h = normHost(host)
  const p = Number(port)
  const rec = getHostKey(h, p)
  if (!rec || !rec.pending_fingerprint) throw new Error('没有待确认的指纹，请先扫描')
  if (rec.pending_fingerprint !== fingerprint) throw new Error('指纹与待确认记录不一致，请重新扫描')
  run(`UPDATE ssh_host_keys SET fingerprint = ?, algo = ?, status = 'trusted', pending_fingerprint = NULL,
       pending_algo = NULL, confirmed_at = ?, confirmed_by = ? WHERE host = ? AND port = ?`,
  rec.pending_fingerprint, rec.pending_algo || rec.algo, Date.now(), actor, h, p)
  audit({ actor, action: rec.status === 'mismatch' ? 'hostkey.reconfirm' : 'hostkey.confirm', target: `${ h }:${ p }`, meta: { old: rec.fingerprint || null, fingerprint } })
  return getHostKey(h, p)
}

// 仅在工作台验证后（如修改 SSH 端口）由受控处理器调用：把已信任指纹复制到新端口
export function trustSameKeyOnPort(host, fromPort, toPort, actor) {
  const rec = getHostKey(host, fromPort)
  if (!rec || rec.status !== 'trusted') throw new Error('原端口没有已信任的指纹')
  run(`INSERT INTO ssh_host_keys (host, port, algo, fingerprint, status, first_seen, confirmed_at, confirmed_by)
       VALUES (?, ?, ?, ?, 'trusted', ?, ?, ?)
       ON CONFLICT(host, port) DO UPDATE SET algo = excluded.algo, fingerprint = excluded.fingerprint, status = 'trusted',
       pending_fingerprint = NULL, pending_algo = NULL, confirmed_at = excluded.confirmed_at, confirmed_by = excluded.confirmed_by`,
  normHost(host), Number(toPort), rec.algo, rec.fingerprint, Date.now(), Date.now(), actor)
}

export function removeHostKey(host, port, actor) {
  run('DELETE FROM ssh_host_keys WHERE host = ? AND port = ?', normHost(host), Number(port))
  audit({ actor, action: 'hostkey.remove', target: `${ normHost(host) }:${ port }` })
}
