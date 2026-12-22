// 三网回程线路探测：经 SSH 在各服务器运行 assets/route_probe.py（不落地文件），结果写入绑定的 Komari 节点
import fs from 'node:fs'
import schedule from 'node-schedule'
import { all, run } from './db.js'
import { runOnHost } from './ssh-exec.js'
import { reportRoutes } from './komari.js'
import { audit } from './audit.js'
import { HostListDB } from '../utils/db-class.js'

const PROBE_TIME = { dayOfWeek: 1, hour: 8, minute: 35, tz: 'Asia/Shanghai' }
const CONCURRENCY = 5
const TIMEOUT_SEC = 90
const CARRIERS = ['telecom', 'unicom', 'mobile']
const EXIT_ERRORS = { 7: '未安装 python3', 8: '需要 root 权限' }

const probeSource = fs.readFileSync(new URL('./assets/route_probe.py', import.meta.url), 'utf8')
const script = `
command -v python3 >/dev/null 2>&1 || exit 7
[ "$(id -u)" = 0 ] || exit 8
python3 - --json <<'__ROUTE_PROBE_PY__'
${ probeSource }
__ROUTE_PROBE_PY__
`

let job = null
let state = { running: false, done: 0, total: 0 }

// 从脚本输出中取出可信的线路；三网都无法确认时视为失败
export function parseProbeOutput(output) {
  const line = String(output).split('\n').reverse().find(l => l.startsWith('{'))
  let data
  try { data = JSON.parse(line) } catch { throw new Error(`探测输出无法解析：${ String(output).trim().slice(-200) || '空' }`) }
  const routes = {}
  for (const c of CARRIERS) {
    const r = data.routes?.[c]
    if (r?.confident && r.label) routes[c] = r.label
  }
  if (!Object.keys(routes).length) throw new Error('未能识别任何线路')
  return { routes, detail: data }
}

async function probeHost(hostId, uuid) {
  const now = Date.now()
  let probed = null
  try {
    const r = await runOnHost(hostId, { script, timeoutSec: TIMEOUT_SEC })
    if (r.timedOut) throw new Error('探测超时')
    if (r.exitCode !== 0) throw new Error(EXIT_ERRORS[r.exitCode] || `探测脚本退出码 ${ r.exitCode }：${ r.output.trim().slice(-200) }`)
    probed = parseProbeOutput(r.output)
    await reportRoutes(uuid, probed.routes)
    save(hostId, { ok: 1, error: null, probed, now })
    return true
  } catch (err) {
    save(hostId, { ok: 0, error: err.message.slice(0, 300), probed, now })
    logger.warn(`线路探测失败 ${ hostId }:`, err.message)
    return false
  }
}

// probed 为空（探测失败）时保留上次的 routes / detail
function save(hostId, { ok, error, probed, now }) {
  run(`INSERT INTO route_probes (host_id, ok, error, routes, detail, checked_at, success_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(host_id) DO UPDATE SET ok = excluded.ok, error = excluded.error, checked_at = excluded.checked_at,
       routes = COALESCE(excluded.routes, routes), detail = COALESCE(excluded.detail, detail), success_at = COALESCE(excluded.success_at, success_at)`,
  hostId, ok, error, probed ? JSON.stringify(probed.routes) : null, probed ? JSON.stringify(probed.detail) : null, now, probed ? now : null)
}

// 可探测：已绑定、已配置 SSH、非 Windows
async function listTargets(hostIds) {
  const hosts = new Map((await new HostListDB().getInstance().findAsync({})).map(h => [h._id, h]))
  const wanted = hostIds ? new Set(hostIds) : null
  return all(`SELECT b.host_id, b.uuid FROM server_bindings b
              JOIN komari_nodes n ON n.instance_id = b.instance_id AND n.uuid = b.uuid
              WHERE n.removed = 0 AND n.os NOT LIKE 'Windows%'`)
    .filter(b => {
      const h = hosts.get(b.host_id)
      return h?.authType && h[h.authType] && (!wanted || wanted.has(b.host_id))
    })
}

export async function startProbe({ hostIds = null, actor = 'system', ip = '' } = {}) {
  if (state.running) throw new Error('线路探测正在进行，请稍候')
  state = { running: true, done: 0, total: 0 }
  let targets
  try {
    targets = await listTargets(hostIds)
    if (!targets.length) throw new Error('没有可探测的服务器（需已绑定 Komari、配置 SSH，且不是 Windows）')
  } catch (err) {
    state.running = false
    throw err
  }
  state.total = targets.length
  const queue = [...targets]
  let ok = 0
  const worker = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      if (await probeHost(t.host_id, t.uuid)) ok++
      state.done++
    }
  }
  const finished = Promise.all(Array.from({ length: CONCURRENCY }, worker))
    .catch(err => logger.error('线路探测异常:', err.message))
    .finally(() => {
      state.running = false
      const failed = targets.length - ok
      audit({ actor, ip, action: 'komari.route_probe', target: `${ targets.length } 台服务器`, result: failed ? (ok ? 'partial' : 'failed') : 'ok', meta: { ok, failed } })
      logger.info(`线路探测完成：成功 ${ ok }，失败 ${ failed }`)
    })
  if (actor === 'system') await finished
  return { total: targets.length }
}

export function getStatus() {
  const results = {}
  for (const r of all('SELECT host_id, ok, error, routes, checked_at, success_at FROM route_probes')) {
    results[r.host_id] = { ok: Boolean(r.ok), error: r.error, routes: r.routes ? JSON.parse(r.routes) : null, checkedAt: r.checked_at, successAt: r.success_at }
  }
  const time = `${ String(PROBE_TIME.hour).padStart(2, '0') }:${ String(PROBE_TIME.minute).padStart(2, '0') }`
  return { ...state, time, nextAt: job?.nextInvocation()?.getTime() || null, results }
}

export function scheduleRouteProbe() {
  job = schedule.scheduleJob(PROBE_TIME, () => startProbe().catch(err => logger.error('定时线路探测失败:', err.message)))
}
