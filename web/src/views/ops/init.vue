<template>
  <div class="ops_page">
    <PageHeader crumb="运维操作" title="新服务器初始化" desc="检测环境 → 选择项目 → 按依赖顺序执行；已满足的项目自动跳过，失败即停止并可从失败处继续。" />
    <el-steps :active="step" finish-status="success" simple style="margin-bottom: 16px">
      <el-step title="选择服务器" /><el-step title="环境检测" /><el-step title="选择项目" /><el-step title="执行" />
    </el-steps>

    <div class="toolbar">
      <el-select v-model="hostId" filterable placeholder="选择服务器（需已配置 SSH 并确认指纹）" style="width: 360px" @change="reset">
        <el-option v-for="s in servers" :key="s.id" :value="s.id" :disabled="!ready(s)" :label="`${ s.name } (${ s.host }:${ s.port })${ ready(s) ? '' : ' — 未就绪' }`" />
      </el-select>
      <el-button type="primary" :disabled="!hostId" :loading="detecting" @click="detect">{{ detection ? '重新检测' : '开始检测' }}</el-button>
    </div>

    <template v-if="detection">
      <el-table :data="detection.items" size="small" style="max-width: 900px">
        <el-table-column prop="label" label="检测项" width="200" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }"><el-tag size="small" :type="{ ok: 'success', missing: 'info', abnormal: 'warning' }[row.status]">{{ { ok: '正常', missing: '未安装', abnormal: '异常' }[row.status] }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="value" label="详情" />
      </el-table>

      <el-card shadow="never" style="margin-top: 12px; max-width: 900px">
        <template #header>选择初始化项目（已满足的会自动跳过，按依赖顺序逐项执行，失败即停止）</template>
        <el-form label-width="150px">
          <el-form-item label="设置时区">
            <el-select v-model="choices.timezone" clearable placeholder="不修改" style="width: 220px">
              <el-option v-for="z in zones" :key="z" :value="z" :label="z" />
            </el-select>
          </el-form-item>
          <el-form-item label="添加管理公钥">
            <el-input v-model="choices.pubkey" type="textarea" :rows="2" placeholder="ssh-ed25519 AAAA... （留空则不添加）" />
            <div class="muted">只追加，不覆盖已有公钥，不会关闭密码登录。</div>
          </el-form-item>
          <el-form-item label="Docker 引擎"><el-checkbox v-model="choices.docker">安装（官方仓库，GPG 校验）</el-checkbox></el-form-item>
          <el-form-item label="Docker Compose"><el-checkbox v-model="choices.compose">安装 compose 插件（会先确保 Docker）</el-checkbox></el-form-item>
          <el-form-item label="宝塔面板">
            <el-checkbox v-model="choices.baota">安装</el-checkbox>
            <div class="muted">宝塔安装完成后的面板地址、账号和初始密码请登录服务器执行 <code>bt default</code> 查看；本系统不读取、不保存。</div>
          </el-form-item>
          <el-form-item label="Komari Agent">
            <el-checkbox v-model="choices.agent">安装 1.1.93 并纳管（固定版本、禁用自动更新与远程控制）</el-checkbox>
            <div v-if="choices.agent" style="display: flex; gap: 8px; margin-top: 6px">
              <el-input v-model="choices.agentName" placeholder="节点名称（默认服务器名称）" />
              <el-input v-model="choices.agentGroup" placeholder="分组（可选）" />
            </div>
          </el-form-item>
        </el-form>
        <el-alert type="info" :closable="false" title="修改 SSH 端口与 root 密码不在向导中执行，请在「快捷操作」中单独完成。" />
        <el-button type="primary" style="margin-top: 12px" :disabled="!anyChoice" :loading="creating" @click="createAndStart">生成计划并执行</el-button>
      </el-card>
    </template>

    <el-card v-if="runData" shadow="never" style="margin-top: 12px; max-width: 900px">
      <template #header>
        执行进度 · <el-tag size="small" :type="statusType(runData.status)">{{ statusText(runData.status) }}</el-tag>
        <el-button v-if="runData.status === 'failed'" size="small" type="warning" style="margin-left: 10px" @click="resume">从失败步骤继续</el-button>
      </template>
      <el-timeline>
        <el-timeline-item v-for="s in runData.plan" :key="s.key" :type="statusType(s.status)">
          <b>{{ s.label }}</b>
          <el-tag size="small" style="margin-left: 6px" :type="statusType(s.status)">{{ s.status === 'planned_skip' ? '将跳过' : statusText(s.status) }}</el-tag>
          <span v-if="s.plannedSkip" class="muted" style="margin-left: 6px">{{ s.plannedSkip }}</span>
          <span v-if="s.message" class="muted" style="margin-left: 6px">{{ s.message }}</span>
          <el-link v-if="s.taskId" type="primary" style="margin-left: 6px" @click="$router.push({ path: '/tasks', query: { id: s.taskId } })">查看输出</el-link>
        </el-timeline-item>
      </el-timeline>
      <template v-if="runData.summary">
        <el-divider />
        <div v-if="runData.summary.done?.length">✅ 已完成：{{ runData.summary.done.join('、') }}</div>
        <div v-if="runData.summary.skipped?.length">⏭️ 已跳过：{{ runData.summary.skipped.join('、') }}</div>
        <div v-if="runData.summary.failed?.length" style="color: var(--el-color-danger)">❌ 失败：{{ runData.summary.failed.join('、') }}</div>
        <div v-if="runData.summary.pending?.length">⏸️ 未执行：{{ runData.summary.pending.join('、') }}</div>
        <div v-for="m in runData.summary.manual || []" :key="m" class="muted">• {{ m }}</div>
      </template>
    </el-card>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onActivated, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import $api from '@/api'
import PageHeader from './components/page-header.vue'
import { statusText, statusType } from './common.js'

const route = useRoute()
const zones = ['Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Tokyo', 'Asia/Singapore', 'UTC', 'America/Los_Angeles', 'America/New_York', 'Europe/London', 'Europe/Berlin']
const servers = ref([])
const hostId = ref('')
const detection = ref(null)
const detecting = ref(false)
const creating = ref(false)
const runData = ref(null)
const choices = reactive({ timezone: '', pubkey: '', docker: false, compose: false, baota: false, agent: false, agentName: '', agentGroup: '' })
let timer = null
const ready = s => s.sshConfigured && s.hostKey?.status === 'trusted'
const anyChoice = computed(() => choices.timezone || choices.pubkey.trim() || choices.docker || choices.compose || choices.baota || choices.agent)
const step = computed(() => (runData.value ? 3 : detection.value ? 2 : hostId.value ? 1 : 0))

async function load() {
  servers.value = (await $api.opsGet('/servers')).data
  if (route.query.hostId && !hostId.value) { hostId.value = route.query.hostId; loadLastRun() }
}
async function loadLastRun() {
  const runs = (await $api.opsGet(`/init/host/${ hostId.value }`)).data
  if (runs[0] && ['running', 'failed'].includes(runs[0].status)) { runData.value = runs[0]; if (runs[0].status === 'running') poll() }
}
function reset() { detection.value = null; runData.value = null; stop(); loadLastRun() }
async function detect() {
  detecting.value = true
  try { detection.value = (await $api.opsPost('/init/detect', { hostId: hostId.value }, { timeout: 120000 })).data } finally { detecting.value = false }
}
async function createAndStart() {
  creating.value = true
  try {
    const { data } = await $api.opsPost('/init/runs', { hostId: hostId.value, detection: detection.value, choices: { ...choices, pubkey: choices.pubkey.trim() } })
    const todo = data.plan.filter(s => s.status === 'planned').map(s => s.label)
    await ElMessageBox.confirm(todo.length ? `将依次执行：${ todo.join(' → ') }` : '所有项目均已满足，将只做确认检测。', '确认执行计划', { type: 'warning' })
    runData.value = data
    await $api.opsPost(`/init/runs/${ data.id }/start`)
    poll()
  } finally { creating.value = false }
}
async function resume() {
  await $api.opsPost(`/init/runs/${ runData.value.id }/start`)
  poll()
}
function poll() {
  stop()
  timer = setInterval(async () => {
    runData.value = (await $api.opsGet(`/init/runs/${ runData.value.id }`, {}, { skipErrorMessage: true })).data
    if (runData.value.status !== 'running') stop()
  }, 3000)
}
function stop() { if (timer) clearInterval(timer); timer = null }
onMounted(load)
onActivated(load)
onBeforeUnmount(stop)
</script>

<style lang="scss" src="./ops.scss"></style>
