// Komari Provider（按本机 Komari 1.2.0 实测接口实现，见项目文档 §5.0/§5.1）
// - API Key 仅在内存中解密使用，绝不返回前端
// - 节点列表中的 Agent token 在此层立即剔除
import fs from 'node:fs'
import crypto from 'node:crypto'
import { get, run, all, tx } from './db.js'
import { AESEncryptAsync, AESDecryptAsync } from '../utils/encrypt.js'
import { getSetting } from './settings.js'
import { audit } from './audit.js'

export class NotSupportedError extends Error {
  constructor(what) { super(`Komari 当前版本不支持：${ what }`); this.code = 'NOT_SUPPORTED' }
}

// ---------- 配置 ----------
export function getConfigRow() {
  return get('SELECT * FROM komari_config WHERE id = 1')
}

export function getPublicConfig() {
  const row = getConfigRow()
  if (!row) return { configured: false }
  const failLimit = Number(getSetting('komari.staleAfterFailures'))
  return {
    configured: Boolean(row.base_url && row.api_key_enc),
    baseUrl: row.base_url,
    instanceId: row.instance_id,
    syncIntervalMin: row.sync_interval_min,
    version: row.version,
    capabilities: row.capabilities ? JSON.parse(row.capabilities) : null,
    lastSyncAt: row.last_sync_at,
    lastSyncOk: Boolean(row.last_sync_ok),
    lastError: row.last_error,
    failCount: row.fail_count,
    stale: row.fail_count >= failLimit,
    apiKeySet: Boolean(row.api_key_enc)
  }
}

const normalizeUrl = (u) => {
  const url = new URL(String(u).trim())
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Komari 地址必须使用 HTTPS')
  return url.origin
}

const instanceIdOf = (baseUrl) => crypto.createHash('sha256').update(baseUrl).digest('hex').slice(0, 16)

export async function saveConfig({ baseUrl, apiKey, syncIntervalMin }, actor) {
  const origin = normalizeUrl(baseUrl)
  const existing = getConfigRow()
  let apiKeyEnc = existing?.api_key_enc || null
  if (apiKey) {
    if (String(apiKey).length < 12) throw new Error('API Key 至少 12 位')
    apiKeyEnc = await AESEncryptAsync(String(apiKey))
  }
  if (!apiKeyEnc) throw new Error('请填写 API Key')
  const interval = Math.min(60, Math.max(1, Number(syncIntervalMin) || Number(getSetting('komari.syncIntervalMin'))))
  const instanceId = instanceIdOf(origin)
  run(`INSERT INTO komari_config (id, base_url, api_key_enc, instance_id, sync_interval_min)
       VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET base_url = excluded.base_url, api_key_enc = excluded.api_key_enc,
       instance_id = excluded.instance_id, sync_interval_min = excluded.sync_interval_min`,
  origin, apiKeyEnc, instanceId, interval)
  audit({ actor, action: 'komari.config.save', target: origin, meta: { apiKeyChanged: Boolean(apiKey), syncIntervalMin: interval } })
  restartSyncTimer()
  return getPublicConfig()
}

// 首次启动：从宿主机 secrets 文件导入（文档 §5.0）
export async function importFromSecretFile() {
  const file = process.env.KOMARI_API_KEY_FILE
  const url = process.env.KOMARI_BASE_URL
  if (!file || !url) return false
  const row = getConfigRow()
  if (row?.api_key_enc) return false
  let key
  try { key = fs.readFileSync(file, 'utf8').trim() } catch { return false }
  if (!key) return false
  await saveConfig({ baseUrl: url, apiKey: key, syncIntervalMin: getSetting('komari.syncIntervalMin') }, 'system')
  logger.info('已从 secrets 文件导入 Komari 配置')
  return true
}

// ---------- HTTP ----------
async function request(path, { method = 'GET', body = null } = {}) {
  const row = getConfigRow()
  if (!row?.base_url || !row?.api_key_enc) throw new Error('Komari 未配置')
  const key = await AESDecryptAsync(row.api_key_enc)
  const res = await fetch(row.base_url + path, {
    method,
    headers: { Authorization: `Bearer ${ key }`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(Number(getSetting('komari.requestTimeoutSec')) * 1000)
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = null }
  if (!res.ok) {
    const msg = data?.message || data?.error || `HTTP ${ res.status }`
    const err = new Error(`Komari 请求失败：${ msg }`)
    err.status = res.status
    throw err
  }
  return data
}

async function rpc(method, params = {}) {
  const data = await request('/api/rpc2', { method: 'POST', body: { jsonrpc: '2.0', id: Date.now(), method, params } })
  if (data?.error) throw new Error(`Komari RPC 错误：${ data.error.message || data.error.code }`)
  return data?.result
}

// ---------- Provider 方法（文档 §5.2）----------
export async function probeCapabilities() {
  const v = await request('/api/version')
  await request('/api/admin/client/list') // 验证认证
  const version = v?.data?.version || 'unknown'
  const caps = {
    version,
    hash: v?.data?.hash || '',
    auth: true,
    listNodes: true,
    latestStatus: true,
    createNode: true,
    installToken: true,
    exec: false, // 1.2.0 无命令下发 API
    cancelTask: false,
    terminalEmbed: false, // 强制同源 Origin，只做跳转
    checkedAt: Date.now()
  }
  run('UPDATE komari_config SET capabilities = ?, version = ? WHERE id = 1', JSON.stringify(caps), version)
  return caps
}

const stripNode = (n) => ({
  uuid: n.uuid, name: n.name || '', ipv4: n.ipv4 || '', ipv6: n.ipv6 || '',
  os: n.os || '', arch: n.arch || '', version: n.version || '', region: n.region || '',
  group: n.group || '', hidden: Boolean(n.hidden)
}) // token 等字段在此丢弃

export async function listNodes() {
  const data = await request('/api/admin/client/list')
  const list = Array.isArray(data) ? data : (data?.data || [])
  return list.map(stripNode)
}

export async function getNode(uuid) {
  const data = await request(`/api/admin/client/${ encodeURIComponent(uuid) }`)
  return stripNode(data?.data || data || {})
}

export async function getLatestStatus() {
  const result = await rpc('common:getNodesLatestStatus', {})
  return result || {}
}

export async function createNode({ name, group = '' }) {
  const data = await request('/api/admin/client/add', { method: 'POST', body: { name, group } })
  if (!data?.uuid) throw new Error('Komari 未返回节点 UUID')
  return { uuid: data.uuid, token: data.token } // token 仅供调用方在内存中使用
}

export async function getInstallToken(uuid) {
  const data = await request(`/api/admin/client/${ encodeURIComponent(uuid) }/token`)
  if (!data?.token) throw new Error('未能获取安装凭据')
  return data.token
}

export async function removeNode(uuid) {
  return request(`/api/admin/client/${ encodeURIComponent(uuid) }/remove`, { method: 'POST' })
}

// 写入自动探测的三网线路；未包含的运营商保留 Komari 中的上次结果，手动指定的线路不受影响
export async function reportRoutes(uuid, routes) {
  return request(`/api/admin/client/${ encodeURIComponent(uuid) }/route`, { method: 'POST', body: { routes } })
}

export const submitTask = async () => { throw new NotSupportedError('命令下发') }
export const queryTask = async () => { throw new NotSupportedError('任务查询') }
export const cancelTask = async () => { throw new NotSupportedError('取消任务') }

// ---------- 同步 ----------
let syncing = false
export async function syncNow(actor = 'system') {
  if (syncing) return { skipped: true }
  syncing = true
  const row = getConfigRow()
  if (!row?.base_url) { syncing = false; return { skipped: true, reason: 'not_configured' } }
  const instanceId = row.instance_id
  const now = Date.now()
  try {
    const [nodes, status] = await Promise.all([listNodes(), getLatestStatus().catch(() => ({}))])
    tx(() => {
      const seen = new Set()
      for (const n of nodes) {
        if (!n.uuid) continue
        seen.add(n.uuid)
        run(`INSERT INTO komari_nodes (instance_id, uuid, name, ipv4, ipv6, os, arch, version, region, group_name, removed, first_seen, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
             ON CONFLICT(instance_id, uuid) DO UPDATE SET name = excluded.name, ipv4 = excluded.ipv4, ipv6 = excluded.ipv6,
             os = excluded.os, arch = excluded.arch, version = excluded.version, region = excluded.region,
             group_name = excluded.group_name, removed = 0, updated_at = excluded.updated_at`,
        instanceId, n.uuid, n.name, n.ipv4, n.ipv6, n.os, n.arch, n.version, n.region, n.group, now, now)
        const st = status[n.uuid]
        if (st) {
          run(`INSERT INTO server_health_cache (instance_id, uuid, data, source, collected_at, synced_at)
               VALUES (?, ?, ?, 'komari', ?, ?)
               ON CONFLICT(instance_id, uuid) DO UPDATE SET data = excluded.data, collected_at = excluded.collected_at, synced_at = excluded.synced_at`,
          instanceId, n.uuid, JSON.stringify(st), st.time ? Date.parse(st.time) : null, now)
        }
      }
      // 远端已删除：只标记，不删除本地服务器；节点重新出现时自动恢复（上面的 upsert 会把 removed 置回 0）
      // 防误判：Komari 返回空列表而本地原有节点时，视为异常响应，本次不做删除标记
      const active = all('SELECT uuid FROM komari_nodes WHERE instance_id = ? AND removed = 0', instanceId)
      if (seen.size === 0 && active.length > 0) {
        logger.warn(`Komari 返回 0 个节点（本地有 ${ active.length } 个），疑似异常响应，跳过删除标记`)
      } else {
        for (const r of active) {
          if (!seen.has(r.uuid)) run('UPDATE komari_nodes SET removed = 1, updated_at = ? WHERE instance_id = ? AND uuid = ?', now, instanceId, r.uuid)
        }
      }
      run(`UPDATE server_bindings SET status = CASE WHEN uuid IN (SELECT uuid FROM komari_nodes WHERE instance_id = ? AND removed = 1) THEN 'lost' ELSE 'bound' END
           WHERE instance_id = ?`, instanceId, instanceId)
      run('UPDATE komari_config SET last_sync_at = ?, last_sync_ok = 1, last_error = NULL, fail_count = 0 WHERE id = 1', now)
      run('INSERT INTO sync_logs (ts, ok, nodes, message) VALUES (?, 1, ?, ?)', now, nodes.length, actor === 'system' ? 'auto' : `manual:${ actor }`)
    })
    return { ok: true, nodes: nodes.length }
  } catch (err) {
    run('UPDATE komari_config SET last_sync_at = ?, last_sync_ok = 0, last_error = ?, fail_count = fail_count + 1 WHERE id = 1', now, err.message)
    run('INSERT INTO sync_logs (ts, ok, nodes, message) VALUES (?, 0, NULL, ?)', now, err.message.slice(0, 500))
    logger.warn('Komari 同步失败:', err.message)
    return { ok: false, error: err.message }
  } finally {
    syncing = false
  }
}

let timer = null
export function restartSyncTimer() {
  if (timer) clearInterval(timer)
  const row = getConfigRow()
  if (!row?.base_url) return
  const minutes = Math.min(60, Math.max(1, Number(row.sync_interval_min) || 5))
  timer = setInterval(() => { syncNow().catch(() => {}) }, minutes * 60 * 1000)
  timer.unref?.()
}

// ---------- 节点 / 绑定视图 ----------
export function listCachedNodes() {
  const row = getConfigRow()
  if (!row) return []
  const failLimit = Number(getSetting('komari.staleAfterFailures'))
  const stale = row.fail_count >= failLimit
  return all(`SELECT n.*, h.data AS status_data, h.collected_at, h.synced_at, b.host_id AS bound_host_id
              FROM komari_nodes n
              LEFT JOIN server_health_cache h ON h.instance_id = n.instance_id AND h.uuid = n.uuid
              LEFT JOIN server_bindings b ON b.instance_id = n.instance_id AND b.uuid = n.uuid
              WHERE n.instance_id = ? ORDER BY n.name`, row.instance_id)
    .map(r => ({ ...summarizeNode(r), stale }))
}

const ONLINE_WINDOW_MS = 3 * 60 * 1000
export function summarizeNode(r) {
  let st = null
  try { st = r.status_data ? JSON.parse(r.status_data) : null } catch { st = null }
  const collected = r.collected_at || null
  const online = st ? (st.online === true || (collected && Date.now() - collected < ONLINE_WINDOW_MS)) : null
  return {
    uuid: r.uuid, name: r.name, ipv4: r.ipv4, ipv6: r.ipv6, os: r.os, arch: r.arch, version: r.version,
    region: r.region, group: r.group_name, removed: Boolean(r.removed),
    ignored: Boolean(r.ignored), firstSeen: r.first_seen || null,
    boundHostId: r.bound_host_id || null,
    online: r.removed ? false : online,
    metrics: st ? {
      cpu: st.cpu, ram: st.ram, ramTotal: st.ram_total, disk: st.disk, diskTotal: st.disk_total,
      load: st.load, uptime: st.uptime
    } : null,
    collectedAt: collected, syncedAt: r.synced_at || null
  }
}

export function bindHost(hostId, uuid, actor) {
  const row = getConfigRow()
  if (!row) throw new Error('Komari 未配置')
  const node = get('SELECT * FROM komari_nodes WHERE instance_id = ? AND uuid = ?', row.instance_id, uuid)
  if (!node) throw new Error('Komari 节点不存在，请先同步')
  const other = get('SELECT host_id FROM server_bindings WHERE instance_id = ? AND uuid = ?', row.instance_id, uuid)
  if (other && other.host_id !== hostId) throw new Error('该 Komari 节点已绑定到其他服务器')
  run(`INSERT INTO server_bindings (host_id, instance_id, uuid, status, bound_at) VALUES (?, ?, ?, 'bound', ?)
       ON CONFLICT(host_id) DO UPDATE SET instance_id = excluded.instance_id, uuid = excluded.uuid, status = 'bound', bound_at = excluded.bound_at`,
  hostId, row.instance_id, uuid, Date.now())
  audit({ actor, action: 'komari.bind', target: hostId, meta: { uuid } })
}

// 未导入提醒的忽略标记：只影响本系统，不改动 Komari
export function setIgnored(uuids, ignored, actor) {
  const row = getConfigRow()
  if (!row) throw new Error('Komari 未配置')
  const list = [...new Set((uuids || []).map(String))].slice(0, 1000)
  tx(() => { for (const u of list) run('UPDATE komari_nodes SET ignored = ? WHERE instance_id = ? AND uuid = ?', ignored ? 1 : 0, row.instance_id, u) })
  audit({ actor, action: ignored ? 'komari.ignore' : 'komari.unignore', target: `${ list.length } 个节点`, meta: { uuids: list } })
  return { count: list.length }
}

export function unbindHost(hostId, actor) {
  run('DELETE FROM server_bindings WHERE host_id = ?', hostId)
  audit({ actor, action: 'komari.unbind', target: hostId })
}

export function bindingOf(hostId) {
  return get(`SELECT b.*, n.name, n.removed FROM server_bindings b
              LEFT JOIN komari_nodes n ON n.instance_id = b.instance_id AND n.uuid = b.uuid WHERE b.host_id = ?`, hostId)
}

export function komariNodeUrl(uuid) {
  const row = getConfigRow()
  return row?.base_url ? `${ row.base_url }/instance/${ encodeURIComponent(uuid) }` : null
}
