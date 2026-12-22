<template>
  <div class="ops_page">
    <PageHeader crumb="监控" title="Komari 监控" desc="连接 Komari 获取节点与实时状态；可将节点导入为本地服务器。Komari 1.2.0 仅用于监控与 Agent 纳管。">
        <el-button :loading="testing" @click="test">能力探测</el-button>
        <el-button type="primary" :loading="syncing" @click="sync">立即同步</el-button>
    </PageHeader>
    <el-row :gutter="12">
      <el-col :md="10">
        <el-card shadow="never">
          <template #header>连接配置</template>
          <el-form label-width="110px">
            <el-form-item label="Komari 地址"><el-input v-model="form.baseUrl" placeholder="https://tz.example.com" /></el-form-item>
            <el-form-item label="API Key">
              <el-input v-model="form.apiKey" type="password" show-password autocomplete="new-password" :placeholder="cfg.apiKeySet ? '已设置（留空不修改）' : '在 Komari 后台生成'" />
            </el-form-item>
            <el-form-item label="同步间隔"><el-input-number v-model="form.syncIntervalMin" :min="1" :max="60" /> <span class="muted" style="margin-left: 6px">分钟</span></el-form-item>
            <el-button type="primary" @click="save">保存</el-button>
          </el-form>
          <el-divider />
          <div class="muted">版本：{{ cfg.version || '--' }}</div>
          <div class="muted">最近同步：{{ cfg.lastSyncAt ? fmtTime(cfg.lastSyncAt) : '从未' }} {{ cfg.lastSyncAt ? (cfg.lastSyncOk ? '✅' : '❌') : '' }}</div>
          <div v-if="cfg.lastError" class="muted" style="color: var(--el-color-danger)">{{ cfg.lastError }}</div>
          <el-alert v-if="cfg.stale" type="error" :closable="false" style="margin-top: 6px" :title="`已连续失败 ${ cfg.failCount } 次，数据已过期`" />
          <div v-if="cfg.capabilities" style="margin-top: 8px">
            <el-tag v-for="(v, k) in capLabels" :key="k" size="small" :type="cfg.capabilities[k] ? 'success' : 'info'" style="margin: 2px">{{ v }}：{{ cfg.capabilities[k] ? '支持' : '不支持' }}</el-tag>
            <div class="muted" style="margin-top: 4px">Komari 1.2.0 无远程执行接口：所有操作经 SSH 执行，Komari 仅提供监控与 Agent 纳管。</div>
          </div>
        </el-card>
        <el-card shadow="never" style="margin-top: 12px">
          <template #header>同步日志</template>
          <div v-for="l in logs" :key="l.id" class="muted">{{ fmtTime(l.ts) }} {{ l.ok ? '✅' : '❌' }} {{ l.nodes ?? '' }} {{ l.message || '' }}</div>
        </el-card>
      </el-col>
      <el-col :md="14">
        <el-card shadow="never">
          <template #header>
            <div class="nodes_head">
            <span>节点（{{ nodes.length }}）</span>
            <span class="nodes_actions">
              <el-button size="small" :loading="probe.running" @click="probeRoutes(null)">{{ probe.running ? `探测中 ${ probe.done }/${ probe.total }` : '探测全部线路' }}</el-button>
              <el-button size="small" :disabled="!selected.length" @click="setIgnored(false)">取消忽略</el-button>
              <el-button size="small" :disabled="!selected.length" @click="setIgnored(true)">忽略所选</el-button>
              <el-button size="small" type="primary" :disabled="!selected.length" @click="importSel">导入为本地服务器（{{ selected.length }}）</el-button>
            </span>
            </div>
          </template>
          <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px">
            <el-radio-group v-model="view" size="small" style="flex: none; flex-wrap: nowrap">
              <el-radio-button value="all">全部 {{ nodes.length }}</el-radio-button>
              <el-radio-button value="unimported">未导入 {{ counts.unimported }}</el-radio-button>
              <el-radio-button value="ignored">已忽略 {{ counts.ignored }}</el-radio-button>
            </el-radio-group>
            <el-input v-model="kw" size="small" placeholder="搜索名称 / IP" clearable style="flex: 1; min-width: 120px" />
          </div>
          <div class="muted" style="margin-bottom: 8px">三网回程线路每周一 {{ probe.time }} 自动探测并写入 Komari；下次 {{ probe.nextAt ? fmtTime(probe.nextAt) : '--' }}</div>
          <el-table :data="filtered" size="small" max-height="640" @selection-change="v => selected = v">
            <el-table-column type="selection" :selectable="r => !r.boundHostId && !r.removed" width="40" />
            <el-table-column label="名称" min-width="140">
              <template #default="{ row }">{{ row.name }}<div class="muted mono">{{ row.ipv4 || row.ipv6 || '' }}</div></template>
            </el-table-column>
            <el-table-column label="状态" width="90">
              <template #default="{ row }"><el-tag size="small" :type="row.removed ? 'danger' : row.online ? 'success' : 'info'">{{ row.removed ? '已删除' : row.online ? '在线' : '离线' }}</el-tag></template>
            </el-table-column>
            <el-table-column label="系统" min-width="100"><template #default="{ row }">{{ row.os }} {{ row.arch }}</template></el-table-column>
            <el-table-column prop="version" label="Agent" width="80" />
            <el-table-column label="回程线路" min-width="108">
              <template #default="{ row }">
                <template v-if="row.boundHostId">
                  <div v-if="probeOf(row)?.routes">
                    <div v-for="(name, key) in CARRIERS" :key="key" class="muted">{{ name }} {{ probeOf(row).routes[key] || '未识别' }}</div>
                  </div>
                  <div v-if="probeOf(row) && !probeOf(row).ok" class="route_error">{{ probeOf(row).error }}</div>
                  <div class="muted">{{ probeOf(row) ? fmtAgo(probeOf(row).checkedAt) : '未探测' }} <el-button link type="primary" size="small" :disabled="probe.running" @click="probeRoutes([row.boundHostId])">探测</el-button></div>
                </template>
                <span v-else class="muted">—</span>
              </template>
            </el-table-column>
            <el-table-column label="导入" width="90">
              <template #default="{ row }">
                <el-tag v-if="row.boundHostId" size="small" type="success">已导入</el-tag>
                <el-tag v-else-if="row.removed" size="small" type="info">—</el-tag>
                <el-tag v-else-if="row.ignored" size="small" type="info">已忽略</el-tag>
                <el-tag v-else size="small" type="warning">未导入</el-tag>
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </el-col>
    </el-row>
    <BatchResultDialog v-model="importResult.visible" title="Komari 导入结果" :summary="importResult.summary" :rows="importResult.rows">
      <template #footer><el-button @click="$router.push('/ops-servers')">去服务器总览</el-button></template>
    </BatchResultDialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onActivated, onDeactivated, onBeforeUnmount, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import $api from '@/api'
import PageHeader from './components/page-header.vue'
import BatchResultDialog from '@/components/batch-result-dialog.vue'
import { fmtTime, fmtAgo } from './common.js'

const cfg = ref({})
const form = reactive({ baseUrl: '', apiKey: '', syncIntervalMin: 5 })
const importResult = reactive({ visible: false, summary: '', rows: [] })
const nodes = ref([])
const logs = ref([])
const selected = ref([])
const kw = ref('')
const testing = ref(false)
const syncing = ref(false)
const capLabels = { listNodes: '节点列表', latestStatus: '实时状态', createNode: '创建节点', installToken: '安装令牌', exec: '远程执行' }
const route = useRoute()
const view = ref(route.query.view === 'unimported' ? 'unimported' : 'all')
const isUnimported = n => !n.removed && !n.boundHostId && !n.ignored
const counts = computed(() => ({ unimported: nodes.value.filter(isUnimported).length, ignored: nodes.value.filter(n => n.ignored && !n.boundHostId && !n.removed).length }))
const filtered = computed(() => {
  const k = kw.value.trim().toLowerCase()
  const base = view.value === 'unimported' ? nodes.value.filter(isUnimported) : view.value === 'ignored' ? nodes.value.filter(n => n.ignored && !n.boundHostId && !n.removed) : nodes.value
  return k ? base.filter(n => `${ n.name } ${ n.ipv4 } ${ n.ipv6 } ${ n.group }`.toLowerCase().includes(k)) : base
})
async function setIgnored(ignored) {
  const { data } = await $api.opsPost('/komari/ignore', { uuids: selected.value.map(n => n.uuid), ignored })
  ElMessage.success(ignored ? `已忽略 ${ data.count } 个节点，不再提醒导入` : `已取消忽略 ${ data.count } 个节点`)
  load()
}

const CARRIERS = { telecom: '电信', unicom: '联通', mobile: '移动' }
const probe = ref({ running: false, done: 0, total: 0, results: {} })
const probeOf = row => probe.value.results[row.boundHostId]
let probeTimer = null
const stopProbeTimer = () => { clearTimeout(probeTimer); probeTimer = null }
async function loadProbe() {
  stopProbeTimer()
  const { data } = await $api.opsGet('/komari/route-probe')
  probe.value = data
  if (data.running) probeTimer = setTimeout(() => loadProbe().catch(() => {}), 3000)
}
async function probeRoutes(hostIds) {
  const { data } = await $api.opsPost('/komari/route-probe', hostIds ? { hostIds } : {})
  ElMessage.success(`已开始探测 ${ data.total } 台服务器`)
  loadProbe()
}
onDeactivated(stopProbeTimer)
onBeforeUnmount(stopProbeTimer)

async function load() {
  loadProbe().catch(() => {})
  const [c, n, l] = await Promise.all([$api.opsGet('/komari/config'), $api.opsGet('/komari/nodes'), $api.opsGet('/komari/sync-logs')])
  cfg.value = c.data
  Object.assign(form, { baseUrl: c.data.baseUrl || '', apiKey: '', syncIntervalMin: c.data.syncIntervalMin || 5 })
  nodes.value = n.data
  logs.value = l.data.slice(0, 15)
}
async function save() {
  await $api.opsPut('/komari/config', { ...form })
  ElMessage.success('已保存')
  load()
}
async function test() {
  testing.value = true
  try { await $api.opsPost('/komari/test'); ElMessage.success('探测完成'); load() } finally { testing.value = false }
}
async function sync() {
  syncing.value = true
  try { const { data } = await $api.opsPost('/komari/sync'); ElMessage.success(`同步完成：${ data.nodes } 个节点`); load() } finally { syncing.value = false }
}
async function importSel() {
  const { data } = await $api.opsPost('/komari/import', { uuids: selected.value.map(n => n.uuid) })
  Object.assign(importResult, { visible: true, summary: `新增 ${ data.created.length } 台，跳过 ${ data.skipped.length } 台。可到「服务器总览 → 批量配置 SSH」统一设置凭据。`, rows: data.results || [] })
  load()
}
onMounted(load)
watch(() => route.query.view, (v) => { if (v === 'unimported') view.value = 'unimported' })
onActivated(load)
</script>

<style lang="scss" src="./ops.scss"></style>

<style scoped>
.route_error { color: var(--el-color-danger); font-size: 12px; line-height: 1.4; }
.nodes_head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.nodes_actions { display: flex; gap: 6px; flex-wrap: wrap; }
.nodes_actions .el-button + .el-button { margin-left: 0; }
</style>
