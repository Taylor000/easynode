// 新服务器一键初始化（文档 §7）
import crypto from 'node:crypto'
import { all, get, run } from './db.js'
import { runOnHost } from './ssh-exec.js'
import { createTask, waitForTask } from './task-engine.js'
import { getTemplate } from './templates.js'
import { audit } from './audit.js'
import * as komari from './komari.js'
import { HostListDB } from '../utils/db-class.js'
const hostListDB = new HostListDB().getInstance()

const DETECT = `
. /etc/os-release 2>/dev/null
kv() { printf '%s=%s\\n' "$1" "$2"; }
kv OS_ID "$ID"; kv OS_NAME "$PRETTY_NAME"; kv OS_VER "$VERSION_ID"
kv ARCH "$(dpkg --print-architecture 2>/dev/null || uname -m)"
kv UID "$(id -u)"
kv MEM_MB "$(free -m | awk 'NR==2{print $2}')"; kv SWAP_MB "$(free -m | awk 'NR==3{print $2}')"
kv DISK_FREE_MB "$(df -Pm / | awk 'NR==2{print $4}')"
kv CPU "$(nproc)"
kv TZ "$(timedatectl show -p Timezone --value 2>/dev/null)"
curl -fsS -o /dev/null --max-time 10 https://download.docker.com/linux/ && kv NET_DOCKER ok || kv NET_DOCKER fail
curl -fsS -o /dev/null --max-time 10 https://download.bt.cn/install/install_panel.sh && kv NET_BT ok || kv NET_BT fail
if [ -d /www/server/panel/class ]; then
  if pgrep -f 'BT-Panel|runserver' >/dev/null; then kv BAOTA running; else kv BAOTA stopped; fi
else kv BAOTA none; fi
if command -v docker >/dev/null; then
  if systemctl is-active --quiet docker; then kv DOCKER "running $(docker --version | awk '{print $3}' | tr -d ,)"; else kv DOCKER "stopped $(docker --version | awk '{print $3}' | tr -d ,)"; fi
else kv DOCKER none; fi
if docker compose version >/dev/null 2>&1; then kv COMPOSE "$(docker compose version --short)"; else kv COMPOSE none; fi
if [ -x /opt/komari/agent ] || systemctl list-unit-files 2>/dev/null | grep -q '^komari-agent'; then
  kv AGENT "$(systemctl is-active komari-agent 2>/dev/null)"
else kv AGENT none; fi
kv SSH_PORTS "$(sshd -T 2>/dev/null | awk '/^port /{print $2}' | tr '\\n' ' ')"
kv SSH_PASSWORD_AUTH "$(sshd -T 2>/dev/null | awk '/^passwordauthentication/{print $2}')"
kv SSH_PUBKEY_AUTH "$(sshd -T 2>/dev/null | awk '/^pubkeyauthentication/{print $2}')"
kv SSH_ROOT_LOGIN "$(sshd -T 2>/dev/null | awk '/^permitrootlogin/{print $2}')"
if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then kv FIREWALL ufw
elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then kv FIREWALL firewalld
else kv FIREWALL "iptables:$(iptables -S INPUT 2>/dev/null | awk '/^-P INPUT/{print $3}')"; fi
kv SYSTEMD_RUN "$(command -v systemd-run >/dev/null && echo yes || echo no)"
`

const parseKv = (t) => Object.fromEntries(String(t).split('\n').map(l => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map(m => [m[1], m[2].trim()]))

export async function detect(hostId, actor) {
  const r = await runOnHost(hostId, { script: DETECT, timeoutSec: 90 })
  if (r.exitCode === null) throw new Error('检测中断')
  const kv = parseKv(r.output)
  const state = (v) => (v === 'none' || !v ? 'missing' : (/^running|^active|^\d/.test(v) ? 'ok' : 'abnormal'))
  const items = [
    { key: 'os', label: '系统 / 架构', status: ['debian', 'ubuntu'].includes(kv.OS_ID) ? 'ok' : 'abnormal', value: `${ kv.OS_NAME } / ${ kv.ARCH }` },
    { key: 'root', label: '权限', status: kv.UID === '0' ? 'ok' : 'abnormal', value: kv.UID === '0' ? 'root' : `UID ${ kv.UID }` },
    { key: 'resources', label: 'CPU / 内存 / 磁盘', status: Number(kv.DISK_FREE_MB) > 2048 ? 'ok' : 'abnormal', value: `${ kv.CPU } 核 / ${ kv.MEM_MB } MiB（Swap ${ kv.SWAP_MB } MiB）/ 可用 ${ kv.DISK_FREE_MB } MiB` },
    { key: 'network', label: '网络（Docker / 宝塔下载源）', status: kv.NET_DOCKER === 'ok' && kv.NET_BT === 'ok' ? 'ok' : 'abnormal', value: `docker: ${ kv.NET_DOCKER } · 宝塔: ${ kv.NET_BT }` },
    { key: 'baota', label: '宝塔面板', status: kv.BAOTA === 'none' ? 'missing' : kv.BAOTA === 'running' ? 'ok' : 'abnormal', value: kv.BAOTA },
    { key: 'docker', label: 'Docker', status: state(kv.DOCKER), value: kv.DOCKER },
    { key: 'compose', label: 'Docker Compose', status: state(kv.COMPOSE), value: kv.COMPOSE },
    { key: 'agent', label: 'Komari Agent', status: kv.AGENT === 'none' ? 'missing' : kv.AGENT === 'active' ? 'ok' : 'abnormal', value: kv.AGENT },
    { key: 'ssh', label: 'SSH', status: 'ok', value: `端口 ${ kv.SSH_PORTS } · 密码认证 ${ kv.SSH_PASSWORD_AUTH } · 公钥认证 ${ kv.SSH_PUBKEY_AUTH } · root 登录 ${ kv.SSH_ROOT_LOGIN }` },
    { key: 'firewall', label: '防火墙', status: 'ok', value: kv.FIREWALL },
    { key: 'timezone', label: '时区', status: 'ok', value: kv.TZ }
  ]
  run(`INSERT INTO server_meta (host_id, os_info, os_checked_at) VALUES (?, ?, ?)
       ON CONFLICT(host_id) DO UPDATE SET os_info = excluded.os_info, os_checked_at = excluded.os_checked_at`,
  hostId, JSON.stringify({ id: kv.OS_ID, version: kv.OS_VER, name: kv.OS_NAME, arch: kv.ARCH, uid: kv.UID }), Date.now())
  audit({ actor, action: 'init.detect', target: hostId })
  return { raw: kv, items, detectedAt: Date.now() }
}

// 选择项 -> 有序执行计划（已满足的标记为跳过，执行时前置检测会再次确认）
export function buildPlan(detection, choices = {}) {
  const raw = detection?.raw || {}
  const steps = []
  const add = (key, templateId, label, params = {}, skip = null) => {
    const t = getTemplate(templateId)
    if (!t || !t.enabled) throw new Error(`模板 ${ templateId } 不存在或已停用`)
    steps.push({ key, templateId, label, params, plannedSkip: skip, status: skip ? 'planned_skip' : 'planned' })
  }
  if (choices.timezone) add('timezone', 'sys.timezone', `设置时区 ${ choices.timezone }`, { TZ: choices.timezone }, raw.TZ === choices.timezone ? '已是该时区' : null)
  if (choices.pubkey) add('pubkey', 'ssh.addkey', '添加管理公钥', { PUBKEY: String(choices.pubkey).trim() })
  if (choices.docker || choices.compose) add('docker', 'deploy.docker', '安装 Docker 引擎', {}, raw.DOCKER && raw.DOCKER !== 'none' ? `已安装（${ raw.DOCKER }）` : null)
  if (choices.compose) add('compose', 'deploy.compose', '安装 Docker Compose 插件', {}, raw.COMPOSE && raw.COMPOSE !== 'none' ? `已可用（${ raw.COMPOSE }）` : null)
  if (choices.baota) add('baota', 'deploy.baota', '安装宝塔面板', {}, raw.BAOTA && raw.BAOTA !== 'none' ? `已安装（${ raw.BAOTA }）` : null)
  if (choices.agent) {
    if (!komari.getPublicConfig().configured) throw new Error('Komari 未配置，无法安装 Agent')
    add('agent', 'komari.agent.install', '安装 Komari Agent 并纳管', { NODE_NAME: choices.agentName || '', NODE_GROUP: choices.agentGroup || '' }, raw.AGENT && raw.AGENT !== 'none' ? `已安装（${ raw.AGENT }），不覆盖不升级` : null)
  }
  if (!steps.length) throw new Error('请至少选择一项')
  return steps
}

export async function createRun(hostId, detection, choices, actor) {
  const host = await hostListDB.findOneAsync({ _id: hostId })
  if (!host) throw new Error('服务器不存在')
  const active = get("SELECT id FROM init_runs WHERE host_id = ? AND status = 'running'", hostId)
  if (active) throw new Error('该服务器已有进行中的初始化')
  const plan = buildPlan(detection, choices)
  const id = 'I' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex')
  run('INSERT INTO init_runs (id, host_id, host_name, operator, plan, status, current_step, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)',
    id, hostId, `${ host.name } (${ host.host })`, actor, JSON.stringify(plan), 'planned', Date.now(), Date.now())
  audit({ actor, action: 'init.plan', target: hostId, meta: { runId: id, steps: plan.map(s => s.key) } })
  return getRun(id)
}

export function getRun(id) {
  const r = get('SELECT * FROM init_runs WHERE id = ?', id)
  if (!r) return null
  return { ...r, plan: JSON.parse(r.plan), summary: r.summary ? JSON.parse(r.summary) : null }
}

export function listRuns(hostId) {
  return all('SELECT * FROM init_runs WHERE host_id = ? ORDER BY created_at DESC LIMIT 20', hostId).map(r => ({ ...r, plan: JSON.parse(r.plan), summary: r.summary ? JSON.parse(r.summary) : null }))
}

const saveRun = (id, plan, patch = {}) => {
  run('UPDATE init_runs SET plan = ?, status = COALESCE(?, status), current_step = COALESCE(?, current_step), summary = COALESCE(?, summary), updated_at = ? WHERE id = ?',
    JSON.stringify(plan), patch.status ?? null, patch.current_step ?? null, patch.summary ? JSON.stringify(patch.summary) : null, Date.now(), id)
}

// 按依赖逐项执行；失败即停止，保留已完成状态。重试从失败步骤继续，先由前置检测重新探测
export async function startRun(id, actor, ip) {
  const r = getRun(id)
  if (!r) throw new Error('初始化记录不存在')
  if (r.status === 'running') throw new Error('正在执行')
  if (r.status === 'completed') throw new Error('已完成')
  const plan = r.plan
  saveRun(id, plan, { status: 'running' })
  audit({ actor, ip, action: r.status === 'planned' ? 'init.start' : 'init.resume', target: r.host_id, meta: { runId: id } })
  ;(async () => {
    for (let i = 0; i < plan.length; i++) {
      const step = plan[i]
      if (['success', 'skipped'].includes(step.status)) continue
      step.status = 'running'
      saveRun(id, plan, { current_step: i })
      try {
        const task = await createTask({ templateId: step.templateId, hostIds: [r.host_id], params: step.params, operator: actor, ip, initRunId: id })
        step.taskId = task.id
        saveRun(id, plan)
        const done = await waitForTask(task.id)
        const tg = done.targets[0]
        step.status = tg.status
        step.message = tg.error || tg.verify_output || ''
      } catch (err) {
        step.status = 'failed'
        step.message = err.message
      }
      saveRun(id, plan)
      if (!['success', 'skipped'].includes(step.status)) {
        saveRun(id, plan, { status: 'failed', summary: summarize(plan) })
        audit({ actor, action: 'init.failed', target: r.host_id, result: 'failed', meta: { runId: id, step: step.key } })
        return
      }
    }
    saveRun(id, plan, { status: 'completed', summary: summarize(plan) })
    audit({ actor, action: 'init.completed', target: r.host_id, meta: { runId: id } })
  })().catch(err => logger.error('初始化执行异常:', err.message))
  return getRun(id)
}

function summarize(plan) {
  const manual = []
  for (const s of plan) {
    if (s.key === 'baota' && s.status === 'success') manual.push('宝塔已安装：请登录该服务器执行 `bt default` 查看面板地址与初始账号，并尽快修改')
    if (!['success', 'skipped'].includes(s.status) && s.status !== 'planned') manual.push(`「${ s.label }」${ s.status === 'unknown' || s.status === 'timeout' ? '结果未知，请人工核对后再重试' : '失败：' + (s.message || '请在任务详情中查看输出') }`)
  }
  manual.push('修改 SSH 端口与 root 密码为独立的高风险操作，请在「快捷操作」中单独执行')
  return {
    done: plan.filter(s => s.status === 'success').map(s => s.label),
    skipped: plan.filter(s => s.status === 'skipped').map(s => s.label),
    failed: plan.filter(s => !['success', 'skipped', 'planned', 'planned_skip'].includes(s.status)).map(s => s.label),
    pending: plan.filter(s => s.status === 'planned' || s.status === 'planned_skip').map(s => s.label),
    manual
  }
}
