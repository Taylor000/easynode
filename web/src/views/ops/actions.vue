<template>
  <div class="ops_page actions_page">
    <div class="ops_head">
      <h3>快捷操作</h3>
      <el-input v-model="kw" placeholder="搜索操作" clearable style="width: 220px" />
    </div>
    <div class="layout">
      <div class="tpl_list">
        <div v-for="(items, cat) in grouped" :key="cat" class="cat">
          <div class="cat_title">{{ cat }}</div>
          <div v-for="t in items" :key="t.id" class="tpl" :class="{ active: cur?.id === t.id }" @click="select(t)">
            <span>{{ t.name }}</span>
            <el-tag size="small" :type="RISK[t.risk].type">{{ RISK[t.risk].text }}</el-tag>
          </div>
        </div>
      </div>
      <div class="tpl_form">
        <el-empty v-if="!cur" description="从左侧选择一个操作" />
        <template v-else>
          <h4>{{ cur.name }} <el-tag size="small" :type="RISK[cur.risk].type">{{ RISK[cur.risk].text }}</el-tag></h4>
          <p class="muted">{{ cur.description }}</p>
          <p class="muted">支持：{{ cur.os.join(' / ') }} · {{ cur.arch.join(' / ') }} · 超时 {{ cur.timeoutSec }} 秒 · {{ cur.allowBatch ? `可批量（并发 ≤ ${ cur.maxConcurrency }）` : '仅单台执行' }} · 版本 v{{ cur.version }}</p>
          <el-form label-position="top">
            <el-form-item :label="cur.allowBatch ? '目标服务器（可多选）' : '目标服务器'">
              <el-select v-model="hostIds" :multiple="cur.allowBatch" filterable style="width: 100%" placeholder="选择服务器">
                <el-option v-for="s in servers" :key="s.id" :value="s.id" :disabled="!ready(s)"
                  :label="`${ s.name } (${ s.host }:${ s.port })${ ready(s) ? '' : ' — ' + notReady(s) }`" />
              </el-select>
            </el-form-item>
            <el-form-item v-for="p in cur.params" :key="p.name" :label="p.label + (p.required ? ' *' : '')">
              <el-input-number v-if="p.type === 'int'" v-model="params[p.name]" :min="p.min" :max="p.max" controls-position="right" />
              <el-switch v-else-if="p.type === 'bool'" v-model="params[p.name]" />
              <el-select v-else-if="p.type === 'select'" v-model="params[p.name]" style="width: 100%">
                <el-option v-for="o in p.options" :key="o" :label="o" :value="o" />
              </el-select>
              <div v-else-if="p.type === 'secret'" class="secret_row">
                <el-input v-model="secrets[p.name]" :type="showSecret[p.name] ? 'text' : 'password'" autocomplete="new-password" />
                <el-button @click="showSecret[p.name] = !showSecret[p.name]">{{ showSecret[p.name] ? '隐藏' : '显示' }}</el-button>
                <el-button @click="gen(p.name)">生成</el-button>
              </div>
              <el-input v-else v-model="params[p.name]" :type="p.multiline ? 'textarea' : 'text'" :rows="3" />
              <div v-if="p.type === 'secret'" class="muted">秘密参数只在本次执行中使用：不会写入日志、任务记录或命令行，服务端也不会回传。生成的密码请立即妥善保存。</div>
            </el-form-item>
            <el-collapse v-if="cur.kind === 'script'">
              <el-collapse-item title="查看将要执行的脚本">
                <div class="muted">前置检测</div><pre class="output">{{ cur.precheck || '（无）' }}</pre>
                <div class="muted">执行</div><pre class="output">{{ cur.script }}</pre>
                <div class="muted">后置验证</div><pre class="output">{{ cur.postcheck || '（无）' }}</pre>
              </el-collapse-item>
            </el-collapse>
            <div v-else class="muted">该操作由受控处理器执行（包含前置检测、自动回滚与结果验证），不可编辑脚本。</div>
            <div v-if="cur.risk === 'high'" class="high_risk">
              <el-alert type="error" :closable="false" show-icon title="高风险操作：执行前会再次验证登录密码。" />
              <div class="muted" style="margin-top: 6px">请输入目标服务器名称「{{ targetName }}」以确认：</div>
              <el-input v-model="confirmText" :placeholder="targetName" />
            </div>
            <el-button type="primary" style="margin-top: 14px" :loading="submitting" :disabled="!canSubmit" @click="submit">执行</el-button>
          </el-form>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onActivated } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import $api from '@/api'
import { RISK, randomPassword } from './common.js'

const route = useRoute()
const router = useRouter()
const templates = ref([])
const servers = ref([])
const kw = ref('')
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
  for (const t of templates.value.filter(t => t.enabled && (!k || t.name.includes(k) || t.category.includes(k)))) (g[t.category] ||= []).push(t)
  return g
})
const ready = s => s.sshConfigured && s.hostKey?.status === 'trusted'
const notReady = s => (!s.sshConfigured ? '未配置 SSH 凭据' : s.hostKey?.status === 'mismatch' ? '指纹已变化' : '指纹未确认')
const selectedIds = computed(() => (Array.isArray(hostIds.value) ? hostIds.value : hostIds.value ? [hostIds.value] : []))
const targetName = computed(() => servers.value.find(s => s.id === selectedIds.value[0])?.name || '')
const canSubmit = computed(() => cur.value && selectedIds.value.length && (cur.value.risk !== 'high' || (selectedIds.value.length === 1 && confirmText.value === targetName.value)))

async function load() {
  const [t, s] = await Promise.all([$api.opsGet('/templates'), $api.opsGet('/servers')])
  templates.value = t.data
  servers.value = s.data
  if (route.query.template) {
    const found = templates.value.find(x => x.id === route.query.template)
    if (found) select(found)
  }
}
onMounted(load)
onActivated(load)

function select(t) {
  cur.value = t
  const preset = route.query.hostId ? [route.query.hostId] : []
  hostIds.value = t.allowBatch ? preset : (preset[0] || '')
  for (const k of Object.keys(params)) delete params[k]
  for (const k of Object.keys(secrets)) delete secrets[k]
  for (const p of t.params) if (p.type !== 'secret') params[p.name] = p.default ?? (p.type === 'bool' ? false : p.type === 'int' ? undefined : '')
  confirmText.value = ''
}
function gen(name) {
  secrets[name] = randomPassword(16)
  showSecret[name] = true
}

async function submit() {
  const n = selectedIds.value.length
  if (cur.value.risk !== 'high') {
    await ElMessageBox.confirm(`将在 ${ n } 台服务器上执行「${ cur.value.name }」。`, '确认执行', { type: cur.value.risk === 'medium' ? 'warning' : 'info' })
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
.layout { display: flex; gap: 16px; align-items: flex-start; }
.tpl_list { width: 260px; flex-shrink: 0; border-right: 1px solid var(--el-border-color-lighter); padding-right: 12px; }
.tpl_form { flex: 1; min-width: 0; max-width: 760px; }
.cat_title { font-size: 12px; color: var(--el-text-color-secondary); margin: 10px 0 4px; }
.tpl { display: flex; justify-content: space-between; align-items: center; padding: 6px 8px; border-radius: 6px; cursor: pointer; font-size: 14px; }
.tpl:hover { background: var(--el-fill-color-light); }
.tpl.active { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.secret_row { display: flex; gap: 6px; width: 100%; }
.high_risk { margin-top: 12px; }
h4 { margin: 0 0 6px; }
@media (max-width: 968px) { .layout { flex-direction: column; } .tpl_list { width: 100%; border: none; } }
</style>
