<template>
  <div class="ops_page">
    <div class="ops_head">
      <h3>服务器</h3>
      <div class="toolbar">
        <el-input v-model="kw" placeholder="搜索名称 / IP / 标签" clearable style="width: 220px" />
        <el-button @click="$router.push('/server')">添加 / 编辑 SSH 信息</el-button>
        <el-button :loading="loading" @click="load">刷新</el-button>
      </div>
    </div>
    <el-alert v-if="!list.length && !loading" type="info" :closable="false" show-icon
      title="还没有服务器。可在「SSH 实例」中添加，或在「Komari」页面从节点批量导入后再补充 SSH 凭据。" />
    <el-table v-loading="loading" :data="filtered" size="small" row-key="id">
      <el-table-column label="名称" min-width="150">
        <template #default="{ row }">
          <div>{{ row.name }}</div>
          <div class="muted mono">{{ row.host }}:{{ row.port }}</div>
        </template>
      </el-table-column>
      <el-table-column label="Komari" min-width="170">
        <template #default="{ row }">
          <template v-if="row.komari">
            <el-tag :type="row.komari.removed ? 'danger' : row.komari.online ? 'success' : 'info'" size="small">
              {{ row.komari.removed ? '节点已删除' : row.komari.online ? '在线' : row.komari.online === false ? '离线' : '未知' }}
            </el-tag>
            <el-tag size="small" type="info" style="margin-left: 4px">{{ row.komari.control === 'exec' ? '可控制' : '仅监控' }}</el-tag>
            <div v-if="row.komari.metrics" class="muted">
              CPU {{ row.komari.metrics.cpu?.toFixed?.(0) ?? '--' }}% · 内存 {{ pct(row.komari.metrics.ram, row.komari.metrics.ramTotal) ?? '--' }}% · 磁盘 {{ pct(row.komari.metrics.disk, row.komari.metrics.diskTotal) ?? '--' }}%
            </div>
            <div class="muted">采集于 {{ fmtAgo(row.komari.collectedAt) }} · <el-link :href="row.komari.url" target="_blank" type="primary">Komari 详情</el-link></div>
          </template>
          <el-button v-else link type="primary" @click="openBind(row)">绑定节点</el-button>
        </template>
      </el-table-column>
      <el-table-column label="SSH" min-width="170">
        <template #default="{ row }">
          <div>
            <el-tag v-if="!row.sshConfigured" size="small" type="warning">未配置凭据</el-tag>
            <el-tag v-else-if="!row.hostKey || row.hostKey.status === 'pending'" size="small" type="warning">指纹待确认</el-tag>
            <el-tag v-else-if="row.hostKey.status === 'mismatch'" size="small" type="danger">指纹已变化！</el-tag>
            <el-tag v-else-if="row.sshTest" size="small" :type="row.sshTest.ok ? 'success' : 'danger'">{{ row.sshTest.ok ? '可连接' : '连接失败' }}</el-tag>
            <el-tag v-else size="small" type="info">未测试</el-tag>
          </div>
          <div v-if="row.sshTest" class="muted" :title="row.sshTest.msg">{{ fmtAgo(row.sshTest.at) }}</div>
        </template>
      </el-table-column>
      <el-table-column label="系统" min-width="130">
        <template #default="{ row }">{{ row.os ? `${ row.os.name || row.os.id } / ${ row.os.arch }` : '--' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="300" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" :disabled="!row.host" @click="openHostKey(row)">指纹</el-button>
          <el-button link type="primary" :disabled="!row.sshConfigured" :loading="testing[row.id]" @click="sshTest(row)">连接测试</el-button>
          <el-button link type="primary" :disabled="!row.sshConfigured" @click="$router.push({ path: '/terminal', query: { hostIds: row.id } })">终端</el-button>
          <el-dropdown trigger="click" @command="c => more(c, row)">
            <el-button link type="primary">更多</el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="action">快捷操作</el-dropdown-item>
                <el-dropdown-item command="init">初始化向导</el-dropdown-item>
                <el-dropdown-item command="history">操作历史</el-dropdown-item>
                <el-dropdown-item command="port">SSH 端口变更记录</el-dropdown-item>
                <el-dropdown-item v-if="row.komari" command="unbind" divided>解除 Komari 绑定</el-dropdown-item>
                <el-dropdown-item v-else command="bind" divided>绑定 Komari 节点</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </template>
      </el-table-column>
    </el-table>

    <!-- 指纹 -->
    <el-dialog v-model="hk.visible" title="SSH 主机公钥指纹" width="560px">
      <p class="muted">首次连接或指纹变化时必须人工确认。请通过云厂商控制台 / VNC 执行
        <code class="mono">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code> 比对。</p>
      <el-descriptions :column="1" border size="small">
        <el-descriptions-item label="服务器">{{ hk.row?.host }}:{{ hk.row?.port }}</el-descriptions-item>
        <el-descriptions-item label="已信任指纹">{{ hk.row?.hostKey?.status === 'trusted' || hk.row?.hostKey?.status === 'mismatch' ? hk.row.hostKey.fingerprint : '无' }}</el-descriptions-item>
        <el-descriptions-item v-if="hk.scan" label="本次扫描">
          <span class="mono">{{ hk.scan.algo }} {{ hk.scan.fingerprint }}</span>
        </el-descriptions-item>
      </el-descriptions>
      <el-alert v-if="hk.scan?.record?.status === 'mismatch'" type="error" :closable="false" show-icon style="margin-top: 10px"
        title="指纹与已信任记录不一致！可能是系统重装，也可能是中间人攻击。确认前将阻断所有 SSH 操作。" />
      <el-checkbox v-if="hk.scan && hk.scan.record?.status !== 'trusted'" v-model="hk.ack" style="margin-top: 10px">我已通过控制台核对，指纹一致</el-checkbox>
      <template #footer>
        <el-button :loading="hk.loading" @click="scan">扫描</el-button>
        <el-button type="primary" :disabled="!hk.scan || !hk.ack || hk.scan.record?.status === 'trusted'" :loading="hk.loading" @click="confirmKey">确认信任</el-button>
      </template>
    </el-dialog>

    <!-- 绑定 -->
    <el-dialog v-model="bind.visible" title="绑定 Komari 节点" width="520px">
      <el-select v-model="bind.uuid" filterable placeholder="选择节点" style="width: 100%">
        <el-option v-for="n in bindable" :key="n.uuid" :label="`${ n.name } (${ n.ipv4 || n.ipv6 || n.uuid.slice(0, 8) })`" :value="n.uuid" />
      </el-select>
      <p class="muted">同一节点只能绑定一台服务器；绑定以 UUID 为准，与 IP 无关。</p>
      <template #footer>
        <el-button type="primary" :disabled="!bind.uuid" @click="doBind">绑定</el-button>
      </template>
    </el-dialog>

    <!-- 历史 -->
    <el-drawer v-model="hist.visible" :title="`操作历史 · ${ hist.row?.name || '' }`" size="50%">
      <el-table :data="hist.rows" size="small" @row-click="r => $router.push({ path: '/tasks', query: { id: r.id } })">
        <el-table-column label="时间" width="160"><template #default="{ row }">{{ fmtTime(row.created_at) }}</template></el-table-column>
        <el-table-column prop="template_name" label="操作" />
        <el-table-column label="状态" width="120"><template #default="{ row }"><el-tag size="small" :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column>
        <el-table-column prop="operator" label="操作人" width="80" />
      </el-table>
    </el-drawer>

    <!-- 端口变更 -->
    <el-drawer v-model="port.visible" :title="`SSH 端口变更 · ${ port.row?.name || '' }`" size="50%">
      <div v-if="!port.rows.length" class="muted">暂无记录。修改端口请使用「快捷操作 → 修改 SSH 端口」。</div>
      <el-card v-for="c in port.rows" :key="c.id" shadow="never" style="margin-bottom: 8px">
        <div><b>{{ c.old_port }} → {{ c.new_port }}</b> <el-tag size="small" :type="phaseType(c.phase)">{{ phaseText(c.phase) }}</el-tag></div>
        <div class="muted">{{ fmtTime(c.created_at) }} · {{ c.message }}</div>
        <div v-if="c.phase === 'dual_active'" style="margin-top: 8px">
          <el-alert type="warning" :closable="false" title="新旧端口同时可用。请先自行用新端口登录确认，再关闭旧端口。" />
          <el-button type="danger" size="small" style="margin-top: 6px" :loading="port.loading" @click="closeOld(c)">关闭旧端口 {{ c.old_port }}</el-button>
          <el-button size="small" style="margin-top: 6px" :loading="port.loading" @click="abandon(c)">放弃变更（仅保留旧端口）</el-button>
        </div>
      </el-card>
    </el-drawer>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onActivated } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import $api from '@/api'
import { fmtTime, fmtAgo, pct, statusText, statusType } from './common.js'

const router = useRouter()
const list = ref([])
const nodes = ref([])
const loading = ref(false)
const kw = ref('')
const testing = reactive({})
const filtered = computed(() => {
  const k = kw.value.trim().toLowerCase()
  if (!k) return list.value
  return list.value.filter(s => [s.name, s.host, s.remark, ...(s.tags || [])].join(' ').toLowerCase().includes(k))
})
const bindable = computed(() => nodes.value.filter(n => !n.removed && !n.boundHostId))

async function load() {
  loading.value = true
  try { list.value = (await $api.opsGet('/servers')).data } finally { loading.value = false }
}
onMounted(load)
onActivated(load)

async function sshTest(row) {
  testing[row.id] = true
  try {
    const { data } = await $api.opsPost(`/servers/${ row.id }/ssh-test`)
    ElMessage({ type: data.ok ? 'success' : 'error', message: data.msg, duration: 5000 })
    load()
  } finally { testing[row.id] = false }
}

const hk = reactive({ visible: false, row: null, scan: null, ack: false, loading: false })
function openHostKey(row) { Object.assign(hk, { visible: true, row, scan: null, ack: false }) }
async function scan() {
  hk.loading = true
  try { hk.scan = (await $api.opsPost('/hostkeys/scan', { hostId: hk.row.id })).data; hk.ack = false } finally { hk.loading = false }
}
async function confirmKey() {
  hk.loading = true
  try {
    await $api.opsPost('/hostkeys/confirm', { hostId: hk.row.id, fingerprint: hk.scan.fingerprint })
    ElMessage.success('已信任该指纹')
    hk.visible = false
    load()
  } finally { hk.loading = false }
}

const bind = reactive({ visible: false, row: null, uuid: '' })
async function openBind(row) {
  nodes.value = (await $api.opsGet('/komari/nodes')).data
  Object.assign(bind, { visible: true, row, uuid: '' })
}
async function doBind() {
  await $api.opsPost('/komari/bind', { hostId: bind.row.id, uuid: bind.uuid })
  ElMessage.success('已绑定')
  bind.visible = false
  load()
}

const hist = reactive({ visible: false, row: null, rows: [] })
const port = reactive({ visible: false, row: null, rows: [], loading: false })
const PHASE = { applying: ['应用中', 'primary'], dual_active: ['新旧端口并存', 'warning'], completed: ['已完成', 'success'], abandoned: ['已放弃', 'info'], rolled_back: ['已回滚', 'info'], failed: ['失败', 'danger'], unknown: ['状态未知', 'danger'] }
const phaseText = p => PHASE[p]?.[0] || p
const phaseType = p => PHASE[p]?.[1] || 'info'
async function loadPort() { port.rows = (await $api.opsGet('/ssh-port-changes', { hostId: port.row.id })).data }
async function closeOld(c) {
  await ElMessageBox.confirm(`确认已能通过新端口 ${ c.new_port } 正常登录？关闭旧端口 ${ c.old_port } 后，若新端口不可用，需要通过控制台恢复。`, '关闭旧端口', { type: 'warning', confirmButtonText: '确认关闭' })
  port.loading = true
  try { await $api.opsPost(`/ssh-port-changes/${ c.id }/close-old`); ElMessage.success('旧端口已关闭'); loadPort(); load() } finally { port.loading = false }
}
async function abandon(c) {
  await ElMessageBox.confirm(`放弃本次变更，移除新端口 ${ c.new_port }，仅保留 ${ c.old_port }？`, '放弃变更', { type: 'warning' })
  port.loading = true
  try { await $api.opsPost(`/ssh-port-changes/${ c.id }/abandon`); ElMessage.success('已放弃变更'); loadPort() } finally { port.loading = false }
}

async function more(cmd, row) {
  if (cmd === 'action') router.push({ path: '/actions', query: { hostId: row.id } })
  if (cmd === 'init') router.push({ path: '/init', query: { hostId: row.id } })
  if (cmd === 'history') { Object.assign(hist, { visible: true, row, rows: (await $api.opsGet(`/servers/${ row.id }/history`)).data }) }
  if (cmd === 'port') { Object.assign(port, { visible: true, row }); loadPort() }
  if (cmd === 'bind') openBind(row)
  if (cmd === 'unbind') {
    await ElMessageBox.confirm('解除绑定不会删除 Komari 节点，也不会卸载 Agent。', '解除绑定', { type: 'warning' })
    await $api.opsPost('/komari/unbind', { hostId: row.id })
    load()
  }
}
</script>

<style lang="scss" src="./ops.scss"></style>
