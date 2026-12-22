<template>
  <div class="ops_page">
    <PageHeader crumb="运维操作" title="快捷操作" desc="选择操作 → 选择服务器并填写参数 → 确认执行。所有操作经 SSH 执行，并记录在任务中心与审计日志中。" />
    <div class="layout">
      <!-- ① 操作列表 -->
      <div class="tpl_list">
        <el-input v-model="kw" placeholder="搜索操作" clearable size="default" style="margin-bottom: 8px" />
        <el-radio-group v-model="riskFilter" size="small" style="margin-bottom: 6px">
          <el-radio-button value="">全部</el-radio-button>
          <el-radio-button value="low">低</el-radio-button>
          <el-radio-button value="medium">中</el-radio-button>
          <el-radio-button value="high">高风险</el-radio-button>
        </el-radio-group>
        <div v-for="(items, cat) in grouped" :key="cat" class="cat">
          <div class="cat_title">{{ cat }}</div>
          <div v-for="t in items" :key="t.id" class="tpl" :class="{ active: cur?.id === t.id }" @click="select(t)">
            <span class="risk_bar" :class="t.risk" />
            <span class="tpl_name">{{ t.name }}</span>
            <el-icon v-if="!t.allowBatch" class="muted" title="仅单台"><User /></el-icon>
          </div>
        </div>
        <el-empty v-if="!Object.keys(grouped).length" :image-size="60" description="无匹配操作" />
      </div>

      <div class="tpl_form">
        <el-empty v-if="!cur" description="← 从左侧选择一个操作" />
        <template v-else>
          <el-card shadow="never">
            <div class="op_head">
              <div>
                <div class="op_title">{{ cur.name }} <el-tag size="small" :type="RISK[cur.risk].type" effect="dark">{{ RISK[cur.risk].text }}</el-tag></div>
                <div class="muted">{{ cur.description }}</div>
              </div>
            </div>
            <div class="op_meta">
              <span>系统 {{ cur.os.join(' / ') }}</span><span>架构 {{ cur.arch.join(' / ') }}</span>
              <span>超时 {{ cur.timeoutSec }} 秒</span><span>{{ cur.allowBatch ? `可批量 · 并发 ≤ ${ cur.maxConcurrency }` : '仅单台执行' }}</span><span>模板 v{{ cur.version }}</span>
            </div>
          </el-card>

          <el-card shadow="never" class="section">
            <template #header><span class="step_no">1</span>目标服务器 <span class="muted small">（SSH 未就绪或系统不受支持的服务器不可选）</span></template>
            <el-select v-model="hostIds" :multiple="cur.allowBatch" filterable collapse-tags :max-collapse-tags="6" style="width: 100%" placeholder="选择服务器">
              <el-option v-for="s in servers" :key="s.id" :value="s.id" :disabled="!ready(s)" :label="s.name">
                <span class="dot" :class="ready(s) ? 'ok' : 'warn'" />{{ s.name }}
                <span class="muted small" style="margin-left: 6px">{{ s.host }}:{{ s.port }}{{ ready(s) ? '' : ' · ' + notReady(s) }}</span>
              </el-option>
            </el-select>
            <div v-if="cur.allowBatch && readyServers.length > 1" style="margin-top: 6px">
              <el-button link size="small" @click="hostIds = readyServers.map(s => s.id)">全选已就绪（{{ readyServers.length }}）</el-button>
              <el-button link size="small" @click="hostIds = []">清空</el-button>
            </div>
          </el-card>

          <el-card v-if="cur.params.length" shadow="never" class="section">
            <template #header><span class="step_no">2</span>参数</template>
            <el-form label-position="top">
              <el-form-item v-for="p in cur.params" :key="p.name" :label="p.label" :required="p.required">
                <el-input-number v-if="p.type === 'int'" v-model="params[p.name]" :min="p.min" :max="p.max" controls-position="right" style="width: 220px" />
                <el-checkbox v-else-if="p.type === 'bool'" v-model="params[p.name]" :class="{ confirm_box: p.required }">{{ p.required ? '确认' : '启用' }}</el-checkbox>
                <el-select v-else-if="p.type === 'select'" v-model="params[p.name]" style="width: 100%">
                  <el-option v-for="o in p.options" :key="o" :label="o" :value="o" />
                </el-select>
                <template v-else-if="p.type === 'secret'">
                  <div class="secret_row">
                    <el-input v-model="secrets[p.name]" :type="showSecret[p.name] ? 'text' : 'password'" autocomplete="new-password" />
                    <el-button @click="showSecret[p.name] = !showSecret[p.name]">{{ showSecret[p.name] ? '隐藏' : '显示' }}</el-button>
                    <el-button type="primary" plain @click="gen(p.name)">随机生成</el-button>
                    <el-button v-if="secrets[p.name]" @click="copy(secrets[p.name])">复制</el-button>
                  </div>
                  <div class="muted small">秘密参数只用于本次执行：不写入日志、任务记录或命令行，服务端不会回传。生成后请立即复制保存。</div>
                </template>
                <el-input v-else v-model="params[p.name]" />
              </el-form-item>
            </el-form>
          </el-card>

          <el-card shadow="never" class="section">
            <template #header><span class="step_no">{{ cur.params.length ? 3 : 2 }}</span>确认执行</template>
            <el-descriptions :column="1" size="small" border>
              <el-descriptions-item label="操作">{{ cur.name }}</el-descriptions-item>
              <el-descriptions-item label="目标">{{ selectedNames || '未选择' }}</el-descriptions-item>
              <el-descriptions-item v-if="cur.params.length" label="参数">
                <span v-for="p in cur.params" :key="p.name" class="kv">{{ p.label.replace(/（.*）/, '') }}：{{ p.type === 'secret' ? (secrets[p.name] ? '••••••（已填写）' : '未填写') : fmtParam(p) }}</span>
              </el-descriptions-item>
            </el-descriptions>
            <el-collapse v-if="cur.kind === 'script'" style="margin-top: 10px">
              <el-collapse-item title="查看将执行的脚本（前置检测 / 执行 / 后置验证）">
                <div class="muted small">前置检测（退出码 0 继续，10 已满足跳过，其他失败）</div><pre class="output">{{ cur.precheck || '（无）' }}</pre>
                <div class="muted small">执行</div><pre class="output">{{ cur.script }}</pre>
                <div class="muted small">后置验证</div><pre class="output">{{ cur.postcheck || '（无）' }}</pre>
              </el-collapse-item>
            </el-collapse>
            <div v-else class="muted small" style="margin-top: 8px">该操作由受控处理器执行（前置检测、自动回滚与结果验证内置），不可编辑脚本。</div>
            <div v-if="cur.risk === 'high'" class="high_risk">
              <el-alert type="error" :closable="false" show-icon title="高风险操作，执行前需再次输入登录密码。" />
              <div class="muted small" style="margin: 8px 0 4px">请输入目标服务器名称「<b>{{ targetName }}</b>」以确认：</div>
              <el-input v-model="confirmText" :placeholder="targetName" />
            </div>
            <div class="submit_row">
              <span class="muted small">{{ blockReason }}</span>
              <el-button size="large" :type="cur.risk === 'high' ? 'danger' : 'primary'" :loading="submitting" :disabled="Boolean(blockReason)" @click="submit">
                {{ selectedIds.length > 1 ? `在 ${ selectedIds.length } 台服务器上执行` : '执行' }}
              </el-button>
            </div>
          </el-card>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onActivated } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { User } from '@element-plus/icons-vue'
import $api from '@/api'
import PageHeader from './components/page-header.vue'
import { RISK, randomPassword } from './common.js'

const route = useRoute()
const router = useRouter()
const templates = ref([])
const servers = ref([])
const kw = ref('')
const riskFilter = ref('')
const cur = ref(null)
const hostIds = ref([])
const params = reactive({})
const secrets = reactive({})
const showSecret = reactive({})
const confirmText = ref('')
const submitting = ref(false)

const grouped = computed(() => {
  const k = kw.value.trim()
  const g = {}
  for (const t of templates.value.filter(t => t.enabled && (!riskFilter.value || t.risk === riskFilter.value) && (!k || t.name.includes(k) || t.category.includes(k) || t.description.includes(k)))) (g[t.category] ||= []).push(t)
  return g
})
// 已探测到系统时，按模板声明的系统 / 架构提前判断（未探测过的放行，由执行时再校验）
const osSupported = s => !s.os?.id || !cur.value?.os?.length || (cur.value.os.includes(s.os.id) && (!s.os.arch || !cur.value.arch?.length || cur.value.arch.includes(s.os.arch)))
const ready = s => s.sshConfigured && s.hostKey?.status === 'trusted' && osSupported(s)
const readyServers = computed(() => servers.value.filter(ready))
const notReady = s => (!s.sshConfigured ? '未配置凭据' : s.hostKey?.status === 'mismatch' ? '指纹已变化' : s.hostKey?.status !== 'trusted' ? '指纹未确认' : `系统不支持（${ s.os?.name || s.os?.id }${ s.os?.arch ? ' / ' + s.os.arch : '' }）`)
const selectedIds = computed(() => (Array.isArray(hostIds.value) ? hostIds.value : hostIds.value ? [hostIds.value] : []))
const selectedNames = computed(() => selectedIds.value.map(id => servers.value.find(s => s.id === id)?.name).filter(Boolean).join('、'))
const targetName = computed(() => servers.value.find(s => s.id === selectedIds.value[0])?.name || '')
const fmtParam = p => { const v = params[p.name]; return p.type === 'bool' ? (v ? '是' : '否') : (v === '' || v === undefined ? '（空）' : v) }
const blockReason = computed(() => {
  if (!selectedIds.value.length) return '请选择目标服务器'
  for (const p of cur.value.params) {
    if (!p.required) continue
    if (p.type === 'secret' ? !secrets[p.name] : p.type === 'bool' ? !params[p.name] : params[p.name] === '' || params[p.name] === undefined) return `请填写「${ p.label.replace(/（.*）/, '') }」`
  }
  if (cur.value.risk === 'high' && confirmText.value !== targetName.value) return '请输入服务器名称确认'
  return ''
})

async function load() {
  const [t, s] = await Promise.all([$api.opsGet('/templates'), $api.opsGet('/servers')])
  templates.value = t.data
  servers.value = s.data
  if (route.query.template && cur.value?.id !== route.query.template) {
    const found = templates.value.find(x => x.id === route.query.template)
    if (found) select(found)
  }
}
onMounted(load)
onActivated(load)

function select(t) {
  cur.value = t
  const preset = route.query.hostId && servers.value.some(s => s.id === route.query.hostId && ready(s)) ? [route.query.hostId] : []
  hostIds.value = t.allowBatch ? preset : (preset[0] || '')
  for (const k of Object.keys(params)) delete params[k]
  for (const k of Object.keys(secrets)) delete secrets[k]
  for (const p of t.params) if (p.type !== 'secret') params[p.name] = p.default ?? (p.type === 'bool' ? false : p.type === 'int' ? undefined : '')
  confirmText.value = ''
}
function gen(name) { secrets[name] = randomPassword(16); showSecret[name] = true }
async function copy(v) {
  try { await navigator.clipboard.writeText(v); ElMessage.success('已复制') } catch { ElMessage.warning('复制失败，请手动选择复制') }
}

async function submit() {
  if (cur.value.risk !== 'high') {
    await ElMessageBox.confirm(`将在 ${ selectedIds.value.length } 台服务器上执行「${ cur.value.name }」。`, '确认执行', { type: cur.value.risk === 'medium' ? 'warning' : 'info', confirmButtonText: '执行' })
  }
  submitting.value = true
  try {
    const sec = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v))
    const { data } = await $api.opsPost('/tasks', { templateId: cur.value.id, hostIds: selectedIds.value, params: { ...params }, secrets: sec })
    for (const k of Object.keys(secrets)) secrets[k] = ''
    ElMessage.success('任务已提交')
    router.push({ path: '/tasks', query: { id: data.id } })
  } finally {
    submitting.value = false
  }
}
</script>

<style lang="scss" src="./ops.scss"></style>
<style scoped>
.layout { display: flex; gap: 20px; align-items: flex-start; }
.tpl_list {
  width: 272px;
  flex-shrink: 0;
  position: sticky;
  top: 0;
  max-height: calc(100vh - 150px);
  overflow-y: auto;
  padding: 12px;
  border-radius: var(--ops-radius-md);
  border: 1px solid var(--ops-border);
  background: var(--ops-surface-subtle);
}
.tpl_form { flex: 1; min-width: 0; max-width: 840px; }
.cat_title {
  font-size: 11.5px;
  letter-spacing: 0.03em;
  color: var(--el-text-color-secondary);
  margin: 14px 0 6px 4px;
  font-weight: 650;
}
.tpl {
  display: flex;
  gap: 9px;
  align-items: center;
  padding: 8px 10px;
  margin-bottom: 2px;
  border-radius: var(--ops-radius-sm);
  cursor: pointer;
  font-size: 13.5px;
  color: var(--el-text-color-regular);
  transition: background-color 0.15s ease, color 0.15s ease;
}
.tpl:hover { background: var(--ops-surface-hover); color: var(--el-text-color-primary); }
.tpl.active { background: var(--el-color-primary-light-9); color: var(--el-color-primary); font-weight: 600; }
.tpl_name { flex: 1; line-height: 1.4; }
.risk_bar { width: 3px; height: 16px; border-radius: 999px; flex-shrink: 0; }
.risk_bar.low { background: var(--el-color-success); }
.risk_bar.medium { background: var(--el-color-warning); }
.risk_bar.high { background: var(--el-color-danger); }
.op_title { font-size: 17px; font-weight: 650; margin-bottom: 5px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.op_meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.op_meta span {
  font-size: 12px;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--ops-surface-subtle);
  border: 1px solid var(--ops-border-subtle);
  color: var(--el-text-color-regular);
}
.step_no {
  display: inline-flex;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  color: #fff;
  background: var(--el-color-primary);
  margin-right: 8px;
}
.secret_row { display: flex; gap: 6px; width: 100%; }
.secret_row .el-button { margin-left: 0; }
.kv { margin-right: 14px; }
.high_risk { margin-top: 14px; }
.submit_row { display: flex; justify-content: flex-end; align-items: center; gap: 12px; margin-top: 16px; }
@media (max-width: 968px) { .layout { flex-direction: column; } .tpl_list { width: 100%; position: static; max-height: none; } }
</style>
