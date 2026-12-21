// 统一任务系统（文档 §9）
// 状态：pending 待执行 / running 运行中 / success 成功 / skipped 已跳过 / failed 失败 /
//       timeout 超时 / unknown 结果未知 / cancel_requested 取消请求 / cancelled 已取消
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { all, get, run, tx } from './db.js'
import { getSetting } from './settings.js'
import { getTemplate, getTemplateVersion, validateParams } from './templates.js'
import { connectHost, execScript } from './ssh-exec.js'
import { redactText, truncateOutput } from './redact.js'
import { audit } from './audit.js'
import { HostListDB } from '../utils/db-class.js'
const hostListDB = new HostListDB().getInstance()

export const events = new EventEmitter()
events.setMaxListeners(100)

const TERMINAL = new Set(['success', 'skipped', 'failed', 'timeout', 'unknown', 'cancelled'])
const secretStore = new Map() // taskId -> secrets（仅内存，绝不持久化）
const handlers = new Map()    // handler 名称 -> async fn(ctx)
const liveOutput = new Map()  // targetId -> string（运行中的实时输出）
const runningTargets = new Map() // targetId -> { hostId, exclusive }

export function registerHandler(name, fn) { handlers.set(name, fn) }

// ---------- 创建 ----------
export async function createTask({ templateId, hostIds, params = {}, secrets = {}, operator, ip = '', concurrency, initRunId = null, retryOf = null, templateSnapshot = null }) {
  const template = templateSnapshot || getTemplate(templateId)
  if (!template) throw new Error('模板不存在')
  if (!template.enabled && !templateSnapshot) throw new Error('模板已停用')
  hostIds = [...new Set((hostIds || []).map(String))]
  if (!hostIds.length) throw new Error('请选择目标服务器')
  if (hostIds.length > 1 && !template.allowBatch) throw new Error(`「${ template.name }」不允许批量执行，请逐台执行`)
  if (template.channel === 'komari') throw new Error('Komari 当前版本不支持命令下发，请使用 SSH 通道')

  const { params: cleanParams, secrets: cleanSecrets, display } = validateParams(template, params, secrets)
  const hosts = []
  for (const id of hostIds) {
    const h = await hostListDB.findOneAsync({ _id: id })
    if (!h) throw new Error(`服务器不存在: ${ id }`)
    hosts.push(h)
  }
  const maxConc = Number(getSetting('task.maxConcurrency'))
  const conc = template.risk === 'high' ? 1 : Math.max(1, Math.min(maxConc, Number(concurrency) || template.maxConcurrency || Number(getSetting('task.defaultConcurrency'))))
  const id = 'T' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex')
  const exclusive = template.risk === 'low' ? 0 : 1
  tx(() => {
    run(`INSERT INTO tasks (id, operator, template_id, template_version, template_name, kind, risk, params, channel, concurrency, timeout_sec, status, created_at, retry_of, init_run_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ssh', ?, ?, 'pending', ?, ?, ?)`,
    id, operator, template.id, template.version, template.name, template.kind, template.risk, JSON.stringify(display),
    conc, template.timeoutSec, Date.now(), retryOf, initRunId)
    for (const h of hosts) {
      run('INSERT INTO task_targets (task_id, host_id, host_name, channel, status, exclusive) VALUES (?, ?, ?, ?, ?, ?)',
        id, h._id, `${ h.name } (${ h.host })`, 'ssh', 'pending', exclusive)
    }
  })
  if (Object.keys(cleanSecrets).length) secretStore.set(id, cleanSecrets)
  // 参数仅存脱敏版本；执行时需要的普通参数从任务记录重建
  paramStore.set(id, cleanParams)
  audit({ actor: operator, ip, action: 'task.create', target: id, meta: { template: template.id, version: template.version, risk: template.risk, hosts: hosts.map(h => h._id), params: display } })
  schedule()
  return getTask(id)
}

const paramStore = new Map() // taskId -> 普通参数（未脱敏；重启后从 params 列恢复：普通参数本身不含秘密）

// ---------- 查询 ----------
export function getTask(id) {
  const t = get('SELECT * FROM tasks WHERE id = ?', id)
  if (!t) return null
  const targets = all('SELECT * FROM task_targets WHERE task_id = ? ORDER BY id', id).map(tg => ({
    ...tg,
    // 实时输出同样脱敏后才返回给浏览器
    output: tg.status === 'running' && liveOutput.has(tg.id) ? redactText(liveOutput.get(tg.id), Object.values(secretStore.get(id) || {})) : tg.output
  }))
  return { ...t, params: JSON.parse(t.params || '{}'), targets, stats: statsOf(targets) }
}

const statsOf = (targets) => {
  const s = { total: targets.length }
  for (const t of targets) s[t.status] = (s[t.status] || 0) + 1
  return s
}

export function listTasks({ page = 1, pageSize = 30, status = '', hostId = '', templateId = '', since = 0, until = 0 } = {}) {
  const where = []
  const args = []
  if (status) { where.push('t.status = ?'); args.push(status) }
  if (templateId) { where.push('t.template_id = ?'); args.push(templateId) }
  if (hostId) { where.push('EXISTS (SELECT 1 FROM task_targets x WHERE x.task_id = t.id AND x.host_id = ?)'); args.push(hostId) }
  if (since) { where.push('t.created_at >= ?'); args.push(Number(since)) }
  if (until) { where.push('t.created_at <= ?'); args.push(Number(until)) }
  const clause = where.length ? 'WHERE ' + where.join(' AND ') : ''
  const total = get(`SELECT COUNT(*) AS c FROM tasks t ${ clause }`, ...args).c
  const limit = Math.min(Number(pageSize) || 30, 200)
  const offset = (Math.max(1, Number(page) || 1) - 1) * limit
  const rows = all(`SELECT t.* FROM tasks t ${ clause } ORDER BY t.created_at DESC LIMIT ? OFFSET ?`, ...args, limit, offset)
  for (const r of rows) {
    r.stats = statsOf(all('SELECT status FROM task_targets WHERE task_id = ?', r.id))
    r.params = JSON.parse(r.params || '{}')
  }
  return { total, rows }
}

// ---------- 调度 ----------
let scheduling = false
let rescheduleWanted = false
export function schedule() {
  if (scheduling) { rescheduleWanted = true; return }
  scheduling = true
  try {
    const globalMax = Number(getSetting('task.maxConcurrency'))
    const tasks = all("SELECT * FROM tasks WHERE status IN ('pending','running') ORDER BY created_at")
    for (const task of tasks) {
      if (task.cancel_requested) continue
      const runningOfTask = [...runningTargets.values()].filter(r => r.taskId === task.id).length
      let slots = task.concurrency - runningOfTask
      if (slots <= 0) continue
      const pending = all("SELECT * FROM task_targets WHERE task_id = ? AND status = 'pending' ORDER BY id", task.id)
      for (const tg of pending) {
        if (slots <= 0 || runningTargets.size >= globalMax) break
        // 服务器级互斥：变更类任务独占；只读任务不能与独占任务并行
        const onHost = [...runningTargets.values()].filter(r => r.hostId === tg.host_id)
        if (onHost.some(r => r.exclusive) || (tg.exclusive && onHost.length)) continue
        startTarget(task, tg)
        slots--
      }
    }
  } finally {
    scheduling = false
    if (rescheduleWanted) { rescheduleWanted = false; setImmediate(schedule) }
  }
}

function startTarget(task, tg) {
  runningTargets.set(tg.id, { taskId: task.id, hostId: tg.host_id, exclusive: Boolean(tg.exclusive) })
  const now = Date.now()
  run("UPDATE task_targets SET status = 'running', started_at = ? WHERE id = ?", now, tg.id)
  if (task.status === 'pending') run("UPDATE tasks SET status = 'running', started_at = ? WHERE id = ?", now, task.id)
  events.emit('change', task.id)
  executeTarget(task, tg)
    .catch((err) => {
      logger.error('任务目标执行异常:', err.message)
      finishTarget(tg.id, { status: 'unknown', error: `执行器异常: ${ err.message }` })
    })
    .finally(() => {
      runningTargets.delete(tg.id)
      liveOutput.delete(tg.id)
      refreshTaskStatus(task.id)
      schedule()
    })
}

function finishTarget(targetId, patch) {
  const secrets = Object.values(secretStore.get(get('SELECT task_id FROM task_targets WHERE id = ?', targetId)?.task_id) || {})
  const limit = Number(getSetting('task.outputLimitBytes'))
  const out = patch.output !== undefined ? truncateOutput(redactText(patch.output, secrets), limit) : null
  run(`UPDATE task_targets SET status = ?, finished_at = ?, exit_code = ?, output = COALESCE(?, output), truncated = ?,
       precheck_output = COALESCE(?, precheck_output), verify_status = COALESCE(?, verify_status),
       verify_output = COALESCE(?, verify_output), error = COALESCE(?, error), remote_task_id = COALESCE(?, remote_task_id) WHERE id = ?`,
  patch.status, Date.now(), patch.exitCode ?? null, out ? out.text : null, out?.truncated ? 1 : 0,
  patch.precheckOutput !== undefined ? redactText(patch.precheckOutput, secrets) : null,
  patch.verifyStatus ?? null, patch.verifyOutput !== undefined ? redactText(patch.verifyOutput, secrets) : null,
  patch.error ? redactText(patch.error, secrets) : null, patch.remoteId ?? null, targetId)
}

function refreshTaskStatus(taskId) {
  const task = get('SELECT * FROM tasks WHERE id = ?', taskId)
  if (!task) return
  const targets = all('SELECT status FROM task_targets WHERE task_id = ?', taskId).map(r => r.status)
  if (!targets.every(s => TERMINAL.has(s))) { events.emit('change', taskId); return }
  let status = 'success'
  if (targets.includes('unknown')) status = 'unknown'
  else if (targets.some(s => s === 'failed' || s === 'timeout')) status = 'failed'
  else if (targets.includes('cancelled')) status = targets.some(s => s === 'success') ? 'failed' : 'cancelled'
  else if (targets.every(s => s === 'skipped')) status = 'skipped'
  run('UPDATE tasks SET status = ?, finished_at = ? WHERE id = ?', status, Date.now(), taskId)
  secretStore.delete(taskId)
  paramStore.delete(taskId)
  events.emit('change', taskId)
  events.emit('finished', taskId, status)
  audit({ actor: task.operator, action: 'task.finish', target: taskId, result: status, meta: { template: task.template_id } })
}

// ---------- 执行 ----------
const OS_PROBE = `. /etc/os-release 2>/dev/null; echo "OS_ID=$ID"; echo "OS_VER=$VERSION_ID"; echo "OS_NAME=$PRETTY_NAME"; echo "ARCH=$(dpkg --print-architecture 2>/dev/null || uname -m)"; echo "UID=$(id -u)"`

function parseKv(text) {
  const out = {}
  for (const line of String(text).split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m) out[m[1]] = m[2].trim()
  }
  return out
}
const normArch = (a) => ({ x86_64: 'amd64', aarch64: 'arm64' })[a] || a

async function executeTarget(task, tg) {
  const template = getTemplateVersion(task.template_id, task.template_version) || getTemplate(task.template_id)
  if (!template) return finishTarget(tg.id, { status: 'failed', error: '模板版本不存在' })
  const secrets = secretStore.get(task.id) || {}
  const params = paramStore.get(task.id) || JSON.parse(task.params || '{}')
  const needsSecret = template.params.some(p => p.type === 'secret' && p.required)
  if (needsSecret && !Object.keys(secrets).length) {
    return finishTarget(tg.id, { status: 'failed', error: '秘密参数仅保存在内存中，服务重启后已丢失，请重新提交任务' })
  }
  if (get('SELECT cancel_requested FROM tasks WHERE id = ?', task.id)?.cancel_requested) {
    return finishTarget(tg.id, { status: 'cancelled', error: '任务已取消（未提交）' })
  }

  // 1) 建立连接（此阶段失败 = 尚未提交，可以安全地判定为失败）
  let conn
  try {
    conn = await connectHost(tg.host_id)
  } catch (err) {
    return finishTarget(tg.id, { status: 'failed', error: `连接失败（未执行）: ${ err.message }` })
  }
  const { client } = conn
  let submitted = false
  let log = ''
  const append = (s) => {
    log += s
    liveOutput.set(tg.id, log.length > 2 * 1024 * 1024 ? log.slice(-2 * 1024 * 1024) : log)
  }
  try {
    // 2) 系统 / 架构兼容性
    const probe = await execScript(client, { script: OS_PROBE, timeoutSec: 30 })
    const kv = parseKv(probe.output)
    run(`INSERT INTO server_meta (host_id, os_info, os_checked_at) VALUES (?, ?, ?)
         ON CONFLICT(host_id) DO UPDATE SET os_info = excluded.os_info, os_checked_at = excluded.os_checked_at`,
    tg.host_id, JSON.stringify({ id: kv.OS_ID, version: kv.OS_VER, name: kv.OS_NAME, arch: normArch(kv.ARCH), uid: kv.UID }), Date.now())
    if (!template.os.includes(kv.OS_ID) || !template.arch.includes(normArch(kv.ARCH))) {
      return finishTarget(tg.id, { status: 'failed', error: `系统不受支持：${ kv.OS_NAME || kv.OS_ID } / ${ kv.ARCH }（模板支持 ${ template.os.join(',') } / ${ template.arch.join(',') }）` })
    }

    // 3) 内置受控处理器
    if (template.kind === 'handler') {
      const fn = handlers.get(template.handler)
      if (!fn) return finishTarget(tg.id, { status: 'failed', error: `处理器不存在: ${ template.handler }` })
      if (template.precheck) {
        const pre = await execScript(client, { script: template.precheck, params, timeoutSec: 120 })
        append(`[前置检测]\n${ pre.output }\n`)
        if (pre.exitCode === 10) return finishTarget(tg.id, { status: 'skipped', exitCode: 10, precheckOutput: pre.output, output: log })
        if (pre.exitCode !== 0) return finishTarget(tg.id, { status: 'failed', exitCode: pre.exitCode, precheckOutput: pre.output, output: log, error: '前置检测未通过（未执行）' })
      }
      const result = await fn({
        task, target: tg, template, params, secrets, conn, append,
        markSubmitted: () => { submitted = true },
        exec: (script, opts = {}) => execScript(client, { script, params, secrets, timeoutSec: opts.timeoutSec || template.timeoutSec, onData: append, ...opts })
      })
      return finishTarget(tg.id, { ...result, output: result.output ?? log })
    }

    // 4) 脚本模板：前置检测 -> 执行 -> 后置验证
    let precheckOutput
    if (template.precheck) {
      const pre = await execScript(client, { script: template.precheck, params, secrets, timeoutSec: Math.min(300, template.timeoutSec) })
      precheckOutput = pre.output
      append(`[前置检测] exit=${ pre.exitCode }\n${ pre.output }\n`)
      if (pre.timedOut) return finishTarget(tg.id, { status: 'failed', precheckOutput, output: log, error: '前置检测超时（未执行）' })
      if (pre.exitCode === 10) return finishTarget(tg.id, { status: 'skipped', exitCode: 10, precheckOutput, output: log + '已满足要求，跳过执行\n' })
      if (pre.exitCode !== 0) return finishTarget(tg.id, { status: 'failed', exitCode: pre.exitCode, precheckOutput, output: log, error: '前置检测未通过（未执行）' })
    }
    append('[执行]\n')
    submitted = true
    const main = await execScript(client, { script: template.script, params, secrets, timeoutSec: template.timeoutSec, onData: append })
    if (main.timedOut) {
      return finishTarget(tg.id, { status: 'timeout', precheckOutput, output: log, error: `超过 ${ template.timeoutSec } 秒未确认结果；远端进程可能仍在运行，请人工核对` })
    }
    if (main.exitCode === null) {
      return finishTarget(tg.id, { status: 'unknown', precheckOutput, output: log, error: '连接中断，未获得退出码，结果未知' })
    }
    if (main.exitCode !== 0) return finishTarget(tg.id, { status: 'failed', exitCode: main.exitCode, precheckOutput, output: log, error: `执行阶段失败（退出码 ${ main.exitCode }）` })
    if (template.postcheck) {
      const post = await execScript(client, { script: template.postcheck, params, secrets, timeoutSec: 120 })
      append(`\n[后置验证] exit=${ post.exitCode }\n${ post.output }`)
      const ok = post.exitCode === 0
      return finishTarget(tg.id, { status: ok ? 'success' : 'failed', exitCode: 0, precheckOutput, output: log, verifyStatus: ok ? 'passed' : 'failed', verifyOutput: post.output, error: ok ? null : '执行完成但后置验证未通过' })
    }
    return finishTarget(tg.id, { status: 'success', exitCode: 0, precheckOutput, output: log })
  } catch (err) {
    return finishTarget(tg.id, {
      status: submitted ? 'unknown' : 'failed',
      output: log,
      error: submitted ? `执行过程中出错，结果未知: ${ err.message }` : `执行前出错（未提交）: ${ err.message }`
    })
  } finally {
    client.end()
  }
}

// ---------- 取消 / 重试 ----------
export function cancelTask(taskId, actor) {
  const task = get('SELECT * FROM tasks WHERE id = ?', taskId)
  if (!task) throw new Error('任务不存在')
  if (TERMINAL.has(task.status)) throw new Error('任务已结束')
  tx(() => {
    run('UPDATE tasks SET cancel_requested = 1 WHERE id = ?', taskId)
    run("UPDATE task_targets SET status = 'cancelled', finished_at = ?, error = '取消（未提交）' WHERE task_id = ? AND status = 'pending'", Date.now(), taskId)
  })
  audit({ actor, action: 'task.cancel', target: taskId })
  refreshTaskStatus(taskId)
  const stillRunning = get("SELECT COUNT(*) AS c FROM task_targets WHERE task_id = ? AND status = 'running'", taskId).c
  return { stillRunning } // 已提交的目标继续运行至结束，不显示为已取消
}

export async function retryFailed(taskId, { targetIds = null, secrets = {}, operator, ip }) {
  const task = getTask(taskId)
  if (!task) throw new Error('任务不存在')
  if (task.kind === 'handler') throw new Error('受控处理器任务不支持直接重试，请重新发起（会重新检测当前状态）')
  // 只有明确失败的目标允许重试；超时 / 结果未知必须人工核对
  const failed = task.targets.filter(t => t.status === 'failed' && (!targetIds || targetIds.includes(t.id)))
  if (!failed.length) throw new Error('没有可重试的目标（仅「失败」状态可重试；超时与结果未知需人工核对）')
  const snapshot = getTemplateVersion(task.template_id, task.template_version)
  if (!snapshot) throw new Error('原模板版本不存在')
  // 重试前会重新执行前置检测（实际状态探测）
  return createTask({
    templateId: task.template_id, hostIds: failed.map(t => t.host_id),
    params: paramsForRetry(task, snapshot), secrets, operator, ip,
    concurrency: task.concurrency, retryOf: taskId, templateSnapshot: snapshot
  })
}

function paramsForRetry(task, template) {
  const out = {}
  for (const p of template.params) if (p.type !== 'secret') out[p.name] = task.params[p.name]
  return out
}

// ---------- 启动恢复 ----------
export function recoverOnStartup() {
  const now = Date.now()
  const lost = all("SELECT id, task_id FROM task_targets WHERE status = 'running'")
  for (const t of lost) {
    run("UPDATE task_targets SET status = 'unknown', finished_at = ?, error = '工作台重启时该目标正在执行，结果未知，请人工核对（不会自动重新执行）' WHERE id = ?", now, t.id)
  }
  // 普通参数从记录恢复；带秘密参数的任务无法继续
  for (const task of all("SELECT * FROM tasks WHERE status IN ('pending','running')")) {
    paramStore.set(task.id, JSON.parse(task.params || '{}'))
  }
  for (const id of new Set(lost.map(t => t.task_id))) refreshTaskStatus(id)
  if (lost.length) logger.warn(`启动恢复：${ lost.length } 个执行中的目标已标记为结果未知`)
  schedule()
}

// ---------- 等待（初始化向导使用）----------
export function waitForTask(taskId) {
  return new Promise((resolve) => {
    const check = () => {
      const t = get('SELECT status FROM tasks WHERE id = ?', taskId)
      if (t && TERMINAL.has(t.status)) { events.off('finished', onFin); resolve(getTask(taskId)) }
    }
    const onFin = (id) => { if (id === taskId) check() }
    events.on('finished', onFin)
    check()
  })
}

export function pruneOldTasks(days) {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
  return run("DELETE FROM tasks WHERE created_at < ? AND status NOT IN ('pending','running')", cutoff).changes
}

export const isTerminal = (s) => TERMINAL.has(s)
export const runningCount = () => runningTargets.size
