<template>
  <div class="ops_page">
    <PageHeader crumb="运维操作" title="任务中心" desc="所有操作的执行记录与输出。「结果未知 / 超时」的目标需人工核对后再重新提交。">
        <el-select v-model="q.status" placeholder="状态" clearable style="width: 140px" @change="load">
          <el-option v-for="(v, k) in STATUS" :key="k" :label="v.text" :value="k" />
        </el-select>
        <el-button :loading="loading" @click="load">刷新</el-button>
    </PageHeader>
    <el-table v-loading="loading" :data="rows" size="small" class="clickable" @row-click="r => open(r.id)">
      <el-table-column label="创建时间" width="160"><template #default="{ row }">{{ fmtTime(row.created_at) }}</template></el-table-column>
      <el-table-column prop="template_name" label="操作" min-width="150" />
      <el-table-column label="风险" width="80"><template #default="{ row }"><el-tag size="small" :type="RISK[row.risk]?.type">{{ RISK[row.risk]?.text }}</el-tag></template></el-table-column>
      <el-table-column label="目标 / 结果" min-width="200">
        <template #default="{ row }">
          {{ row.stats.total }} 台
          <span v-for="(n, s) in row.stats" v-show="s !== 'total'" :key="s" style="margin-left: 6px"><el-tag size="small" :type="statusType(s)">{{ statusText(s) }} {{ n }}</el-tag></span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="130"><template #default="{ row }"><el-tag :type="statusType(row.status)" size="small">{{ statusText(row.status) }}</el-tag></template></el-table-column>
      <el-table-column prop="operator" label="操作人" width="90" />
    </el-table>
    <el-pagination v-model:current-page="q.page" :page-size="q.pageSize" :total="total" layout="total, prev, pager, next" style="margin-top: 10px" @current-change="load" />

    <el-drawer v-model="detail.visible" :title="detail.task ? `${ detail.task.template_name } · ${ detail.task.id }` : ''" size="70%" @closed="stopPoll">
      <template v-if="detail.task">
        <el-descriptions :column="3" size="small" border>
          <el-descriptions-item label="状态"><el-tag :type="statusType(detail.task.status)">{{ statusText(detail.task.status) }}</el-tag></el-descriptions-item>
          <el-descriptions-item label="操作人">{{ detail.task.operator }}</el-descriptions-item>
          <el-descriptions-item label="模板版本">v{{ detail.task.template_version }}</el-descriptions-item>
          <el-descriptions-item label="创建">{{ fmtTime(detail.task.created_at) }}</el-descriptions-item>
          <el-descriptions-item label="开始">{{ fmtTime(detail.task.started_at) }}</el-descriptions-item>
          <el-descriptions-item label="结束">{{ fmtTime(detail.task.finished_at) }}</el-descriptions-item>
          <el-descriptions-item label="参数" :span="3"><span class="mono">{{ JSON.stringify(detail.task.params) }}</span></el-descriptions-item>
        </el-descriptions>
        <div class="toolbar" style="margin-top: 10px">
          <el-button v-if="['pending', 'running'].includes(detail.task.status)" type="danger" plain @click="cancel">取消未开始的目标</el-button>
          <el-button v-if="detail.task.stats.failed" type="warning" plain @click="retry">重试失败项（{{ detail.task.stats.failed }}）</el-button>
          <span v-if="detail.task.stats.unknown || detail.task.stats.timeout" class="muted">「结果未知 / 超时」的目标不会自动重试，请先人工核对服务器状态，再重新提交。</span>
        </div>
        <el-collapse v-model="detail.open">
          <el-collapse-item v-for="t in detail.task.targets" :key="t.id" :name="t.id">
            <template #title>
              <el-tag size="small" :type="statusType(t.status)" style="margin-right: 8px">{{ statusText(t.status) }}</el-tag>
              <b>{{ t.host_name }}</b>
              <span v-if="t.exit_code !== null" class="muted" style="margin-left: 8px">退出码 {{ t.exit_code }}</span>
              <span v-if="t.error" style="margin-left: 8px; color: var(--el-color-danger)">{{ t.error }}</span>
            </template>
            <div v-if="t.truncated" class="muted">输出过长，已截断（保留开头与结尾）</div>
            <pre class="output">{{ t.output || '（无输出）' }}</pre>
            <template v-if="t.verify_output">
              <div class="muted">后置验证：{{ t.verify_status }}</div>
              <pre class="output">{{ t.verify_output }}</pre>
            </template>
          </el-collapse-item>
        </el-collapse>
      </template>
    </el-drawer>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onActivated, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import $api from '@/api'
import PageHeader from './components/page-header.vue'
import { fmtTime, statusText, statusType, STATUS, RISK } from './common.js'

const route = useRoute()
const rows = ref([])
const total = ref(0)
const loading = ref(false)
const q = reactive({ page: 1, pageSize: 30, status: '' })
const detail = reactive({ visible: false, task: null, open: [] })
let timer = null

async function load() {
  loading.value = true
  try {
    const { data } = await $api.opsGet('/tasks', q)
    rows.value = data.rows
    total.value = data.total
  } finally { loading.value = false }
}
async function refreshDetail() {
  if (!detail.task) return
  const { data } = await $api.opsGet(`/tasks/${ detail.task.id }`, {}, { skipErrorMessage: true })
  detail.task = data
  if (!['pending', 'running'].includes(data.status)) { stopPoll(); load() }
}
async function open(id) {
  const { data } = await $api.opsGet(`/tasks/${ id }`)
  detail.task = data
  detail.open = data.targets.length === 1 ? [data.targets[0].id] : data.targets.filter(t => !['success', 'skipped'].includes(t.status)).map(t => t.id)
  detail.visible = true
  stopPoll()
  if (['pending', 'running'].includes(data.status)) timer = setInterval(refreshDetail, 2000)
}
function stopPoll() { if (timer) clearInterval(timer); timer = null }
async function cancel() {
  await ElMessageBox.confirm('取消仅对尚未开始的目标生效；正在执行的目标会继续，直至完成或超时。', '取消任务', { type: 'warning' })
  await $api.opsPost(`/tasks/${ detail.task.id }/cancel`)
  refreshDetail()
}
async function retry() {
  await ElMessageBox.confirm('仅重试状态为「失败」的目标，并使用与原任务相同的模板版本。若原任务含秘密参数，需要重新提交任务。', '重试失败项', { type: 'warning' })
  const { data } = await $api.opsPost(`/tasks/${ detail.task.id }/retry`)
  ElMessage.success('已创建重试任务')
  open(data.id)
  load()
}
onMounted(async () => { await load(); if (route.query.id) open(route.query.id) })
onActivated(() => { load(); if (route.query.id && detail.task?.id !== route.query.id) open(route.query.id) })
onBeforeUnmount(stopPoll)
</script>

<style lang="scss" src="./ops.scss"></style>
