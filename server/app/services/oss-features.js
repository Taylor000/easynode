// Server Ops Center：原 EasyNode Plus 加密模块（plus.js）中功能的开源实现
// 包括：Docker 容器列表 / 命令执行、SOCKS5 与 HTTP 代理连接、服务器间文件传输任务创建
import net from 'node:net'
import crypto from 'node:crypto'
import { SocksClient } from 'socks'

// ---------- SSH 命令 ----------
// 执行命令，退出码非 0 时以 stderr 作为错误抛出
export function execSshCommand(sshClient, command, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('命令执行超时')) } }, timeoutMs)
    sshClient.exec(command, (err, stream) => {
      if (err) { clearTimeout(timer); done = true; return reject(err) }
      let out = ''
      let errOut = ''
      stream.on('data', d => { out += d.toString('utf8') })
      stream.stderr.on('data', d => { errOut += d.toString('utf8') })
      stream.on('close', (code) => {
        clearTimeout(timer)
        if (done) return
        done = true
        if (code === 0 || code === null) resolve(out)
        else reject(new Error((errOut || out).trim() || `命令退出码 ${ code }`))
      })
    })
  })
}

// ---------- Docker ----------
const parseDockerTime = (s) => {
  // docker 输出形如 "2026-12-21 12:00:00 +0800 CST"
  const m = String(s || '').match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})/)
  return m ? `${ m[1] }T${ m[2] }${ m[3] }:${ m[4] }` : s
}

// 返回容器数组；目标机未安装 Docker 或无权限时返回 null
export async function getDockerContainers(sshClient) {
  let raw
  try {
    raw = await execSshCommand(sshClient, 'docker ps -a --no-trunc --format \'{{json .}}\'', { timeoutMs: 30000 })
  } catch (err) {
    logger.warn('获取 Docker 容器列表失败:', err.message)
    return null
  }
  const list = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const c = JSON.parse(line)
      list.push({
        id: c.ID,
        name: String(c.Names || '').split(',')[0],
        image: c.Image,
        command: c.Command,
        status: c.State || (String(c.Status).startsWith('Up') ? 'running' : 'exited'),
        uptime: c.Status,
        ports: c.Ports ? String(c.Ports).split(',').map(p => p.trim()).filter(Boolean) : [],
        createdAt: parseDockerTime(c.CreatedAt),
        size: c.Size || '',
        networks: c.Networks || ''
      })
    } catch { /* 忽略无法解析的行 */ }
  }
  return list
}

// ---------- 代理 ----------
const PROXY_TIMEOUT = 15000

export async function createSocks5Connection(proxy, host, port) {
  const { socket } = await SocksClient.createConnection({
    proxy: {
      host: proxy.host,
      port: Number(proxy.port),
      type: 5,
      ...(proxy.username ? { userId: proxy.username, password: proxy.password || '' } : {})
    },
    command: 'connect',
    destination: { host, port: Number(port) },
    timeout: PROXY_TIMEOUT
  })
  return socket
}

// HTTP 代理：CONNECT 隧道
export function createHttpConnection(proxy, host, port) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: proxy.host, port: Number(proxy.port) })
    const fail = (err) => { sock.destroy(); reject(err) }
    sock.setTimeout(PROXY_TIMEOUT, () => fail(new Error('HTTP 代理连接超时')))
    sock.once('error', fail)
    sock.once('connect', () => {
      const target = `${ host.includes(':') ? `[${ host }]` : host }:${ Number(port) }`
      const auth = proxy.username ? `Proxy-Authorization: Basic ${ Buffer.from(`${ proxy.username }:${ proxy.password || '' }`).toString('base64') }\r\n` : ''
      sock.write(`CONNECT ${ target } HTTP/1.1\r\nHost: ${ target }\r\n${ auth }\r\n`)
    })
    let buf = Buffer.alloc(0)
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk])
      const end = buf.indexOf('\r\n\r\n')
      if (end === -1) {
        if (buf.length > 16384) fail(new Error('HTTP 代理响应过长'))
        return
      }
      sock.off('data', onData)
      const status = buf.subarray(0, buf.indexOf('\r\n')).toString()
      if (!/^HTTP\/1\.[01] 200/.test(status)) return fail(new Error(`HTTP 代理拒绝连接: ${ status }`))
      sock.setTimeout(0)
      sock.off('error', fail)
      const rest = buf.subarray(end + 4)
      if (rest.length) sock.unshift(rest)
      resolve(sock)
    }
    sock.on('data', onData)
  })
}

// ---------- 服务器间文件传输 ----------
const MAX_PATHS = 500
export async function createTransferTask(config, socket, hostListDB, fileTransferDB, executeTransfer) {
  const { sourceHostId, targetHostId, sourcePaths, targetPath, method = 'rsync', options = {} } = config || {}
  if (!sourceHostId || !targetHostId) throw new Error('请选择源服务器和目标服务器')
  if (sourceHostId === targetHostId) throw new Error('源服务器与目标服务器不能相同')
  if (!Array.isArray(sourcePaths) || !sourcePaths.length) throw new Error('请选择要传输的文件')
  if (sourcePaths.length > MAX_PATHS) throw new Error(`一次最多传输 ${ MAX_PATHS } 项`)
  if (typeof targetPath !== 'string' || !targetPath.trim()) throw new Error('目标路径不能为空')
  if (method !== 'rsync') throw new Error('仅支持 rsync 传输')
  const [src, dst] = await Promise.all([hostListDB.findOneAsync({ _id: sourceHostId }), hostListDB.findOneAsync({ _id: targetHostId })])
  if (!src || !dst) throw new Error('服务器不存在')
  const paths = sourcePaths.map(p => ({ path: String(p?.path || ''), type: String(p?.type || '-'), size: Number(p?.size) || 0 }))
  if (paths.some(p => !p.path.startsWith('/'))) throw new Error('源路径必须为绝对路径')
  const now = Date.now()
  const task = {
    taskId: crypto.randomUUID(),
    sourceHostId, targetHostId,
    sourceHostName: src.name, targetHostName: dst.name,
    sourcePaths: paths,
    targetPath,
    method,
    options: { delete: Boolean(options.delete), partial: options.partial !== false, compress: options.compress !== false, ...(Array.isArray(options.excludePatterns) ? { excludePatterns: options.excludePatterns.map(String).slice(0, 50) } : {}) },
    status: 'pending',
    progress: 0, speed: 0,
    totalFiles: paths.length, completedFiles: 0,
    totalSize: paths.reduce((s, p) => s + p.size, 0),
    createTime: now, updateTime: now
  }
  await fileTransferDB.insertAsync(task)
  executeTransfer(task, socket) // 异步执行，进度通过 socket 推送
  return task
}
