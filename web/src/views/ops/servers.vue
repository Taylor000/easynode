<template>
  <div class="ops_page">
    <PageHeader crumb="服务器" title="服务器总览" desc="所有纳管服务器的就绪状态、监控与操作入口。点击行查看详情。">
      <el-input v-model="kw" placeholder="搜索名称 / IP / 标签" clearable style="width: 220px" />
      <el-button type="primary" @click="$router.push('/server')">添加服务器</el-button>
      <el-button :loading="loading" @click="load">刷新</el-button>
    </PageHeader>

    <div class="filters">
      <div v-for="f in filterDefs" :key="f.key" class="filter" :class="{ active: filter === f.key }" @click="filter = f.key">
        <span class="dot" :class="f.dot" />{{ f.label }} <b>{{ counts[f.key] }}</b>
      </div>
    </div>

    <el-empty v-if="!list.length && !loading" description="还没有服务器">
      <el-button type="primary" @click="$router.push('/server')">手动添加</el-button>
      <el-button @click="$router.push('/komari')">从 Komari 导入</el-button>
    </el-empty>

    <el-table v-else v-loading="loading" :data="filtered" class="clickable" row-key="id" @row-click="openDetail">
      <el-table-column label="服务器" min-width="180">
        <template #default="{ row }">
          <div class="srv_name"><span class="dot" :class="readiness(row).dot" />{{ row.name }}</div>
          <div class="muted mono small">{{ row.host || '未填写地址' }}{{ row.host ? ':' + row.port : '' }}</div>
        </template>
      </el-table-column>
      <el-table-column label="SSH 就绪" min-width="230">
        <template #default="{ row }">
          <div class="ready_steps">
            <span v-for="s in steps(row)" :key="s.key" class="rs" :class="s.state">{{ s.label }}</span>
          </div>
          <el-button v-if="readiness(row).next" size="small" type="primary" link @click.stop="doNext(row)">{{ readiness(row).next }} →</el-button>
          <span v-else-if="row.sshTest" class="muted small">测试于 {{ fmtAgo(row.sshTest.at) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="监控（Komari）" min-width="200">
        <template #default="{ row }">
          <template v-if="row.komari">
            <div>
              <span class="dot" :class="row.komari.removed ? 'bad' : row.komari.online ? 'ok' : 'off'" />
              {{ row.komari.removed ? '节点已删除' : row.komari.online ? '在线' : row.komari.online === false ? '离线' : '未知' }}
              <span class="muted small"> · {{ fmtAgo(row.komari.collectedAt) }}</span>
            </div>
            <div v-if="row.komari.metrics" class="meters">
              <span>CPU {{ num(row.komari.metrics.cpu) }}%</span>
              <span>内存 {{ pct(row.komari.metrics.ram, row.komari.metrics.ramTotal) ?? '--' }}%</span>
              <span>磁盘 {{ pct(row.komari.metrics.disk, row.komari.metrics.diskTotal) ?? '--' }}%</span>
            </div>
          </template>
          <el-button v-else link type="primary" size="small" @click.stop="openBind(row)">绑定节点</el-button>
        </template>
      </el-table-column>
      <el-table-column label="系统" min-width="120">
        <template #default="{ row }"><span class="small">{{ row.os ? `${ row.os.name || row.os.id }` : '--' }}</span><div class="muted small">{{ row.os?.arch || '' }}</div></template>
      </el-table-column>
      <el-table-column label="" width="190" fixed="right">
        <template #default="{ row }">
          <div @click.stop>
            <el-button size="small" :disabled="!readiness(row).ok" @click="$router.push({ path: '/terminal', query: { hostIds: row.id } })">终端</el-button>
            <el-button size="small" type="primary" plain :disabled="!readiness(row).ok" @click="$router.push({ path: '/actions', query: { hostId: row.id } })">操作</el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <!-- 详情 -->
    <el-drawer v-model="detail.visible" size="min(720px, 92vw)" :with-header="false">
      <template v-if="cur">
        <div class="dt_head">
          <div>
            <div class="dt_title"><span class="dot" :class="readiness(cur).dot" />{{ cur.name }}</div>
            <div class="muted mono">{{ cur.username }}@{{ cur.host }}:{{ cur.port }}</div>
          </div>
          <el-button text @click="detail.visible = false">关闭</el-button>
        </div>
        <div class="dt_actions">
          <el-button type="primary" :disabled="!readiness(cur).ok" @click="$router.push({ path: '/actions', query: { hostId: cur.id } })">快捷操作</el-button>
          <el-button :disabled="!readiness(cur).ok" @click="$router.push({ path: '/terminal', query: { hostIds: cur.id } })">打开终端</el-button>
          <el-button :disabled="!readiness(cur).ok" @click="$router.push({ path: '/init', query: { hostId: cur.id } })">初始化向导</el-button>
          <el-button @click="$router.push('/server')">编辑 SSH 信息</el-button>
        </div>

        <el-card shadow="never" class="section">
          <template #header>SSH 就绪检查</template>
          <el-steps :active="readiness(cur).done" finish-status="success" align-center>
            <el-step title="配置凭据" :description="cur.sshConfigured ? '已配置' : '未配置'" />
            <el-step title="确认主机指纹" :description="hkText(cur)" :status="cur.hostKey?.status === 'mismatch' ? 'error' : ''" />
            <el-step title="连接测试" :description="cur.sshTest ? (cur.sshTest.ok ? '通过' : '失败') : '未测试'" :status="cur.sshTest && !cur.sshTest.ok ? 'error' : ''" />
          </el-steps>
          <div v-if="cur.sshTest" class="muted small" style="margin-top: 8px">最近测试：{{ fmtTime(cur.sshTest.at) }} · {{ cur.sshTest.msg }}</div>
          <div style="margin-top: 10px">
            <el-button size="small" :disabled="!cur.host" @click="openHostKey(cur)">主机指纹</el-button>
            <el-button size="small" :disabled="!cur.sshConfigured || cur.hostKey?.status !== 'trusted'" :loading="testing[cur.id]" @click="sshTest(cur)">连接测试</el-button>
          </div>
        </el-card>

        <el-card shadow="never" class="section">
          <template #header>
            <div class="card_title">
              <span>Komari 监控</span>
              <span v-if="cur.komari">
                <el-link :href="cur.komari.url" target="_blank" type="primary">在 Komari 中查看</el-link>
                <el-button link type="danger" size="small" style="margin-left: 8px" @click="unbind(cur)">解除绑定</el-button>
              </span>
              <el-button v-else link type="primary" @click="openBind(cur)">绑定节点</el-button>
            </div>
          </template>
          <template v-if="cur.komari?.metrics">
            <div class="gauges">
              <div v-for="g in gauges(cur)" :key="g.label" class="gauge">
                <el-progress type="dashboard" :percentage="g.value ?? 0" :width="86" :color="g.value > 85 ? '#f56c6c' : g.value > 70 ? '#e6a23c' : '#409eff'" />
                <div class="muted small">{{ g.label }}</div>
              </div>
            </div>
            <div class="muted small">Agent {{ cur.komari.version || '--' }} · 运行 {{ uptime(cur.komari.metrics.uptime) }} · 负载 {{ cur.komari.metrics.load ?? '--' }} · 采集于 {{ fmtTime(cur.komari.collectedAt) }} · 仅监控（操作经 SSH 执行）</div>
          </template>
          <div v-else-if="cur.komari" class="muted">暂无监控数据</div>
          <div v-else class="muted">未绑定 Komari 节点。可在初始化向导中安装 Agent，或绑定已有节点。</div>
        </el-card>

        <el-tabs v-model="detail.tab" class="section" @tab-change="loadTab">
          <el-tab-pane label="操作历史" name="history">
            <el-table :data="detail.history" size="small" class="clickable" @row-click="r => $router.push({ path: '/tasks', query: { id: r.id } })">
              <el-table-column label="时间" width="150"><template #default="{ row }">{{ fmtTime(row.created_at) }}</template></el-table-column>
              <el-table-column prop="template_name" label="操作" />
              <el-table-column label="状态" width="110"><template #default="{ row }"><el-tag size="small" :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column>
            </el-table>
          </el-tab-pane>
          <el-tab-pane label="SSH 端口变更" name="port">
            <div v-if="!detail.ports.length" class="muted">暂无记录。修改端口请使用「快捷操作 → 修改 SSH 端口」。</div>
            <div v-for="c in detail.ports" :key="c.id" class="port_item">
              <div><b>{{ c.old_port }} → {{ c.new_port }}</b> <el-tag size="small" :type="phaseType(c.phase)">{{ phaseText(c.phase) }}</el-tag> <span class="muted small">{{ fmtTime(c.created_at) }}</span></div>
              <div class="muted small">{{ c.message }}</div>
              <div v-if="c.phase === 'dual_active'" style="margin-top: 8px">
                <el-alert type="warning" :closable="false" title="新旧端口同时可用。请先自行用新端口登录确认，再关闭旧端口。" />
                <el-button type="danger" size="small" style="margin-top: 6px" :loading="detail.portLoading" @click="closeOld(c)">关闭旧端口 {{ c.old_port }}</el-button>
                <el-button size="small" style="margin-top: 6px" :loading="detail.portLoading" @click="abandon(c)">放弃变更</el-button>
              </div>
            </div>
          </el-tab-pane>
        </el-tabs>
      </template>
    </el-drawer>

    <!-- 指纹 -->
    <el-dialog v-model="hk.visible" title="确认 SSH 主机指纹" width="min(580px, 94vw)" append-to-body>
      <el-alert type="info" :closable="false" show-icon title="首次连接或指纹变化时必须人工确认，以防中间人攻击。">
        可在云厂商控制台 / VNC 中执行 <code class="mono">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code> 比对。
      </el-alert>
      <el-descriptions :column="1" border size="small" style="margin-top: 12px">
        <el-descriptions-item label="服务器">{{ hk.row?.host }}:{{ hk.row?.port }}</el-descriptions-item>
        <el-descriptions-item label="已信任指纹"><span class="mono">{{ ['trusted', 'mismatch'].includes(hk.row?.hostKey?.status) ? hk.row.hostKey.fingerprint : '无' }}</span></el-descriptions-item>
        <el-descriptions-item label="本次扫描"><span class="mono">{{ hk.scan ? `${ hk.scan.algo } ${ hk.scan.fingerprint }` : '点击「扫描」获取' }}</span></el-descriptions-item>
      </el-descriptions>
      <el-alert v-if="hk.scan?.record?.status === 'mismatch'" type="error" :closable="false" show-icon style="margin-top: 10px"
        title="指纹与已信任记录不一致！可能是系统重装，也可能是中间人攻击。确认前将阻断所有 SSH 操作。" />
      <el-alert v-if="hk.scan?.record?.status === 'trusted'" type="success" :closable="false" show-icon style="margin-top: 10px" title="指纹与已信任记录一致，无需操作。" />
      <el-checkbox v-if="hk.scan && hk.scan.record?.status !== 'trusted'" v-model="hk.ack" style="margin-top: 10px">我已核对，指纹一致</el-checkbox>
      <template #footer>
        <el-button :loading="hk.loading" @click="scan">{{ hk.scan ? '重新扫描' : '扫描' }}</el-button>
        <el-button type="primary" :disabled="!hk.scan || !hk.ack || hk.scan.record?.status === 'trusted'" :loading="hk.loading" @click="confirmKey">确认信任</el-button>
      </template>
    </el-dialog>

    <!-- 绑定 -->
    <el-dialog v-model="bind.visible" title="绑定 Komari 节点" width="min(520px, 94vw)" append-to-body>
      <el-select v-model="bind.uuid" filterable placeholder="选择节点" style="width: 100%">
        <el-option v-for="n in bindable" :key="n.uuid" :label="`${ n.name } (${ n.ipv4 || n.ipv6 || n.uuid.slice(0, 8) })`" :value="n.uuid">
          <span class="dot" :class="n.online ? 'ok' : 'off'" />{{ n.name }} <span class="muted small">{{ n.ipv4 || n.ipv6 }}</span>
        </el-option>
      </el-select>
      <p class="muted small">同一节点只能绑定一台服务器；以 UUID 为准，与 IP 无关。{{ suggested ? `建议：${ suggested.name }（IP 一致）` : '' }}</p>
      <template #footer>
        <el-button type="primary" :disabled="!bind.uuid" @click="doBind">绑定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onActivated } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import $api from '@/api'
import PageHeader from './components/page-header.vue'
import { fmtTime, fmtAgo, pct, statusText, statusType } from './common.js'

const router = useRouter()
const list = ref([])
const nodes = ref([])
const loading = ref(false)
const kw = ref('')
const filter = ref('all')
const testing = reactive({})
const detail = reactive({ visible: false, id: null, tab: 'history', history: [], ports: [], portLoading: false })
const cur = computed(() => list.value.find(s => s.id === detail.id))

const num = v => (typeof v === 'number' ? v.toFixed(0) : '--')
const uptime = s => (s ? (s > 86400 ? `${ Math.floor(s / 86400) } 天` : `${ Math.floor(s / 3600) } 小时`) : '--')
const hkText = s => ({ trusted: '已信任', mismatch: '指纹已变化！', pending: '待确认' }[s.hostKey?.status] || '未扫描')
function readiness(s) {
  if (!s.sshConfigured) return { ok: false, done: 0, dot: 'warn', next: '配置 SSH 凭据', key: 'cred' }
  if (s.hostKey?.status === 'mismatch') return { ok: false, done: 1, dot: 'bad', next: '核对变化的指纹', key: 'hk' }
  if (s.hostKey?.status !== 'trusted') return { ok: false, done: 1, dot: 'warn', next: '确认主机指纹', key: 'hk' }
  if (!s.sshTest) return { ok: true, done: 2, dot: 'warn', next: '连接测试', key: 'test' }
  if (!s.sshTest.ok) return { ok: true, done: 2, dot: 'bad', next: '重新测试', key: 'test' }
  return { ok: true, done: 3, dot: 'ok', next: null }
}
function steps(s) {
  const r = readiness(s)
  const st = i => (r.done > i ? 'done' : r.done === i ? (r.dot === 'bad' ? 'bad' : 'cur') : '')
  return [{ key: 1, label: '凭据', state: st(0) }, { key: 2, label: '指纹', state: st(1) }, { key: 3, label: '连通', state: st(2) }]
}
function doNext(row) {
  const k = readiness(row).key
  if (k === 'cred') router.push('/server')
  else if (k === 'hk') openHostKey(row)
  else sshTest(row)
}
const filterDefs = [
  { key: 'all', label: '全部', dot: '' },
  { key: 'ready', label: '可操作', dot: 'ok' },
  { key: 'todo', label: '待配置', dot: 'warn' },
  { key: 'bad', label: '异常', dot: 'bad' },
  { key: 'offline', label: '监控离线', dot: 'off' }
]
const match = (s, k) => (k === 'all' ? true : k === 'ready' ? readiness(s).dot === 'ok' : k === 'todo' ? readiness(s).dot === 'warn' : k === 'bad' ? readiness(s).dot === 'bad' : s.komari && s.komari.online === false)
const counts = computed(() => Object.fromEntries(filterDefs.map(f => [f.key, list.value.filter(s => match(s, f.key)).length])))
const filtered = computed(() => {
  const k = kw.value.trim().toLowerCase()
  return list.value.filter(s => match(s, filter.value) && (!k || [s.name, s.host, s.remark, ...(s.tags || [])].join(' ').toLowerCase().includes(k)))
})
const gauges = s => [
  { label: 'CPU', value: Math.round(s.komari.metrics.cpu || 0) },
  { label: '内存', value: pct(s.komari.metrics.ram, s.komari.metrics.ramTotal) },
  { label: '磁盘', value: pct(s.komari.metrics.disk, s.komari.metrics.diskTotal) }
]

async function load() {
  loading.value = true
  try { list.value = (await $api.opsGet('/servers')).data } finally { loading.value = false }
}
onMounted(load)
onActivated(load)

function openDetail(row) {
  Object.assign(detail, { visible: true, id: row.id, tab: 'history', history: [], ports: [] })
  loadTab()
}
async function loadTab() {
  if (!detail.id) return
  if (detail.tab === 'history') detail.history = (await $api.opsGet(`/servers/${ detail.id }/history`)).data
  else detail.ports = (await $api.opsGet('/ssh-port-changes', { hostId: detail.id })).data
}

async function sshTest(row) {
  testing[row.id] = true
  try {
    const { data } = await $api.opsPost(`/servers/${ row.id }/ssh-test`)
    ElMessage({ type: data.ok ? 'success' : 'error', message: data.msg, duration: 5000 })
    load()
  } finally { testing[row.id] = false }
}

const hk = reactive({ visible: false, row: null, scan: null, ack: false, loading: false })
function openHostKey(row) { Object.assign(hk, { visible: true, row, scan: null, ack: false }); scan() }
async function scan() {
  hk.loading = true
  try { hk.scan = (await $api.opsPost('/hostkeys/scan', { hostId: hk.row.id })).data; hk.ack = false } finally { hk.loading = false }
}
async function confirmKey() {
  hk.loading = true
  try {
    await $api.opsPost('/hostkeys/confirm', { hostId: hk.row.id, fingerprint: hk.scan.fingerprint })
    ElMessage.success('已信任该指纹，正在进行连接测试…')
    hk.visible = false
    await load()
    const row = list.value.find(s => s.id === hk.row.id)
    if (row?.sshConfigured) sshTest(row)
  } finally { hk.loading = false }
}

const bind = reactive({ visible: false, row: null, uuid: '' })
const bindable = computed(() => nodes.value.filter(n => !n.removed && !n.boundHostId))
const suggested = computed(() => bindable.value.find(n => bind.row && (n.ipv4 === bind.row.host || n.ipv6 === bind.row.host)))
async function openBind(row) {
  nodes.value = (await $api.opsGet('/komari/nodes')).data
  Object.assign(bind, { visible: true, row, uuid: '' })
  if (suggested.value) bind.uuid = suggested.value.uuid
}
async function doBind() {
  await $api.opsPost('/komari/bind', { hostId: bind.row.id, uuid: bind.uuid })
  ElMessage.success('已绑定')
  bind.visible = false
  load()
}
async function unbind(row) {
  await ElMessageBox.confirm('解除绑定不会删除 Komari 节点，也不会卸载 Agent。', '解除绑定', { type: 'warning' })
  await $api.opsPost('/komari/unbind', { hostId: row.id })
  load()
}

const PHASE = { applying: ['应用中', 'primary'], dual_active: ['新旧端口并存', 'warning'], completed: ['已完成', 'success'], abandoned: ['已放弃', 'info'], rolled_back: ['已回滚', 'info'], failed: ['失败', 'danger'], unknown: ['状态未知', 'danger'] }
const phaseText = p => PHASE[p]?.[0] || p
const phaseType = p => PHASE[p]?.[1] || 'info'
async function closeOld(c) {
  await ElMessageBox.confirm(`确认已能通过新端口 ${ c.new_port } 正常登录？关闭旧端口 ${ c.old_port } 后，若新端口不可用，需要通过控制台恢复。`, '关闭旧端口', { type: 'warning', confirmButtonText: '确认关闭' })
  detail.portLoading = true
  try { await $api.opsPost(`/ssh-port-changes/${ c.id }/close-old`); ElMessage.success('旧端口已关闭'); loadTab(); load() } finally { detail.portLoading = false }
}
async function abandon(c) {
  await ElMessageBox.confirm(`放弃本次变更，移除新端口 ${ c.new_port }，仅保留 ${ c.old_port }？`, '放弃变更', { type: 'warning' })
  detail.portLoading = true
  try { await $api.opsPost(`/ssh-port-changes/${ c.id }/abandon`); ElMessage.success('已放弃变更'); loadTab() } finally { detail.portLoading = false }
}
</script>

<style lang="scss" src="./ops.scss"></style>
<style scoped>
.filters { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.filter { padding: 6px 12px; border-radius: 16px; background: var(--el-fill-color-light); font-size: 13px; cursor: pointer; user-select: none; }
.filter b { margin-left: 4px; }
.filter.active { background: var(--el-color-primary-light-8); color: var(--el-color-primary); }
.srv_name { font-weight: 600; }
.ready_steps { display: inline-flex; gap: 4px; margin-right: 8px; }
.rs { font-size: 11px; padding: 1px 8px; border-radius: 10px; background: var(--el-fill-color); color: var(--el-text-color-placeholder); }
.rs.done { background: var(--el-color-success-light-8); color: var(--el-color-success); }
.rs.cur { background: var(--el-color-warning-light-8); color: var(--el-color-warning); }
.rs.bad { background: var(--el-color-danger-light-8); color: var(--el-color-danger); }
.meters { display: flex; gap: 10px; font-size: 12px; color: var(--el-text-color-regular); }
.dt_head { display: flex; justify-content: space-between; align-items: flex-start; }
.dt_title { font-size: 18px; font-weight: 600; }
.dt_actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.dt_actions .el-button { margin-left: 0; }
.gauges { display: flex; gap: 24px; justify-content: center; margin-bottom: 8px; }
.gauge { text-align: center; }
.port_item { padding: 10px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
</style>
