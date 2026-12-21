<template>
  <div class="ops_page">
    <PageHeader crumb="系统" title="操作模板" desc="快捷操作的定义。内置模板随版本更新，只能启停；自定义模板每次保存生成新版本。">
      
      <el-button type="primary" @click="edit(null)">新建自定义模板</el-button>
    </PageHeader>
    <el-table :data="list" size="small">
      <el-table-column prop="category" label="分类" width="100" />
      <el-table-column prop="name" label="名称" min-width="150" />
      <el-table-column label="风险" width="80"><template #default="{ row }"><el-tag size="small" :type="RISK[row.risk].type">{{ RISK[row.risk].text }}</el-tag></template></el-table-column>
      <el-table-column label="类型" width="90"><template #default="{ row }">{{ row.builtin ? '内置' : '自定义' }}{{ row.kind === 'handler' ? '·处理器' : '' }}</template></el-table-column>
      <el-table-column label="批量" width="60"><template #default="{ row }">{{ row.allowBatch ? '是' : '否' }}</template></el-table-column>
      <el-table-column label="版本" width="70"><template #default="{ row }">v{{ row.version }}</template></el-table-column>
      <el-table-column label="启用" width="70">
        <template #default="{ row }"><el-switch :model-value="row.enabled" size="small" @change="v => toggle(row, v)" /></template>
      </el-table-column>
      <el-table-column label="操作" width="160">
        <template #default="{ row }">
          <el-button link type="primary" @click="edit(row)">{{ row.builtin ? '查看' : '编辑' }}</el-button>
          <el-button link type="primary" @click="versions(row)">版本</el-button>
          <el-button v-if="!row.builtin" link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-drawer v-model="dlg.visible" :title="dlg.readonly ? '查看模板' : dlg.form.id ? '编辑模板' : '新建模板'" size="60%">
      <el-form label-width="110px">
        <el-form-item label="名称"><el-input v-model="dlg.form.name" :disabled="dlg.readonly" /></el-form-item>
        <el-form-item label="分类"><el-input v-model="dlg.form.category" :disabled="dlg.readonly" /></el-form-item>
        <el-form-item label="说明"><el-input v-model="dlg.form.description" type="textarea" :disabled="dlg.readonly" /></el-form-item>
        <el-form-item label="风险等级">
          <el-radio-group v-model="dlg.form.risk" :disabled="dlg.readonly">
            <el-radio value="low">低</el-radio><el-radio value="medium">中</el-radio><el-radio value="high">高（禁止批量）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="允许批量"><el-switch v-model="dlg.form.allowBatch" :disabled="dlg.readonly || dlg.form.risk === 'high'" /></el-form-item>
        <el-form-item label="超时（秒）"><el-input-number v-model="dlg.form.timeoutSec" :min="10" :max="7200" :disabled="dlg.readonly" /></el-form-item>
        <el-form-item label="最大并发"><el-input-number v-model="dlg.form.maxConcurrency" :min="1" :max="10" :disabled="dlg.readonly" /></el-form-item>
        <el-form-item label="参数（JSON）">
          <el-input v-model="dlg.paramsText" type="textarea" :rows="5" class="mono" :disabled="dlg.readonly" />
          <div class="muted">例：[{"name":"DIR","label":"目录","type":"text","required":true}]；类型 text/int/bool/select/secret。脚本中以环境变量 $P_DIR 读取，秘密参数用 $(secret NAME) 读取；参数绝不会拼接进命令。</div>
        </el-form-item>
        <template v-if="dlg.form.kind !== 'handler'">
          <el-form-item label="前置检测"><el-input v-model="dlg.form.precheck" type="textarea" :rows="4" class="mono" :disabled="dlg.readonly" />
            <div class="muted">退出码 0 = 继续执行，10 = 已满足、跳过，其他 = 失败（不执行）</div></el-form-item>
          <el-form-item label="执行脚本"><el-input v-model="dlg.form.script" type="textarea" :rows="10" class="mono" :disabled="dlg.readonly" /></el-form-item>
          <el-form-item label="后置验证"><el-input v-model="dlg.form.postcheck" type="textarea" :rows="3" class="mono" :disabled="dlg.readonly" /></el-form-item>
        </template>
        <el-alert v-else type="info" :closable="false" title="受控处理器模板：执行逻辑内置于程序，不可编辑。" />
      </el-form>
      <template #footer>
        <el-button v-if="!dlg.readonly" type="primary" @click="save">保存（生成新版本）</el-button>
      </template>
    </el-drawer>

    <el-dialog v-model="ver.visible" title="版本历史" width="420px">
      <div v-for="v in ver.rows" :key="v.version" class="muted">v{{ v.version }} · {{ fmtTime(v.created_at) }}</div>
      <div class="muted" style="margin-top: 8px">任务执行时记录模板版本快照，重试使用原版本。</div>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onActivated } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import $api from '@/api'
import PageHeader from './components/page-header.vue'
import { RISK, fmtTime } from './common.js'

const list = ref([])
const dlg = reactive({ visible: false, readonly: false, form: {}, paramsText: '[]' })
const ver = reactive({ visible: false, rows: [] })
const blank = () => ({ name: '', category: '自定义', description: '', risk: 'low', allowBatch: true, timeoutSec: 600, maxConcurrency: 3, kind: 'script', precheck: '', script: '', postcheck: '', os: ['debian', 'ubuntu'], arch: ['amd64', 'arm64'] })

async function load() { list.value = (await $api.opsGet('/templates')).data }
function edit(row) {
  dlg.form = row ? { ...row } : blank()
  dlg.paramsText = JSON.stringify(row?.params || [], null, 1)
  dlg.readonly = Boolean(row?.builtin)
  dlg.visible = true
}
async function save() {
  let params
  try { params = JSON.parse(dlg.paramsText || '[]') } catch { return ElMessage.error('参数 JSON 格式错误') }
  const body = { ...dlg.form, params }
  if (body.id) await $api.opsPut(`/templates/${ body.id }`, body)
  else await $api.opsPost('/templates', body)
  ElMessage.success('已保存')
  dlg.visible = false
  load()
}
async function toggle(row, enabled) {
  await $api.opsPut(`/templates/${ row.id }`, { ...row, enabled })
  load()
}
async function versions(row) {
  ver.rows = (await $api.opsGet(`/templates/${ row.id }/versions`)).data
  ver.visible = true
}
async function remove(row) {
  await ElMessageBox.confirm(`删除模板「${ row.name }」？历史任务仍保留其版本快照。`, '删除', { type: 'warning' })
  await $api.opsDelete(`/templates/${ row.id }`)
  load()
}
onMounted(load)
onActivated(load)
</script>

<style lang="scss" src="./ops.scss"></style>
