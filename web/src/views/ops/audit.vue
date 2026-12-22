<template>
  <div class="ops_page">
    <PageHeader title="审计日志" desc="所有登录与敏感操作记录（已脱敏），保留 30 天。">
    </PageHeader>
    <el-tabs v-model="tab">
      <el-tab-pane label="操作审计" name="audit">
        <div class="toolbar">
          <el-select v-model="q.action" placeholder="全部动作" clearable filterable style="width: 220px" @change="load">
            <el-option-group v-for="g in ACTION_GROUPS" :key="g.label" :label="g.label">
              <el-option v-for="a in g.items" :key="a" :label="actionLabel(a)" :value="a" />
            </el-option-group>
          </el-select>
          <el-button @click="load">查询</el-button>
          <el-button @click="exportCsv">导出 CSV</el-button>
        </div>
        <el-table :data="rows" size="small">
          <el-table-column label="时间" width="160"><template #default="{ row }">{{ fmtTime(row.ts) }}</template></el-table-column>
          <el-table-column prop="actor" label="操作人" width="90" />
          <el-table-column prop="ip" label="IP" width="130" />
          <el-table-column label="动作" width="190">
            <template #default="{ row }">{{ actionLabel(row.action) }}<div class="code_line">{{ row.action }}</div></template>
          </el-table-column>
          <el-table-column label="目标" width="170" show-overflow-tooltip>
            <template #default="{ row }">{{ row.targetLabel || row.target || '—' }}<div v-if="row.targetLabel" class="code_line">{{ row.target }}</div></template>
          </el-table-column>
          <el-table-column label="结果" width="90"><template #default="{ row }"><el-tag size="small" :type="row.result === 'ok' ? 'success' : 'danger'">{{ RESULT[row.result] || row.result }}</el-tag></template></el-table-column>
          <el-table-column prop="meta" label="详情（已脱敏）" min-width="200" show-overflow-tooltip />
        </el-table>
        <el-pagination v-model:current-page="q.page" :page-size="q.pageSize" :total="total" layout="total, prev, pager, next" style="margin-top: 10px" @current-change="load" />
      </el-tab-pane>
      <el-tab-pane label="登录日志" name="login">
        <el-table :data="logins" size="small">
          <el-table-column label="时间" width="160"><template #default="{ row }">{{ fmtTime(row.ts) }}</template></el-table-column>
          <el-table-column prop="username" label="用户" width="120" />
          <el-table-column prop="ip" label="IP" width="140" />
          <el-table-column label="结果" width="80"><template #default="{ row }"><el-tag size="small" :type="row.ok ? 'success' : 'danger'">{{ row.ok ? '成功' : '失败' }}</el-tag></template></el-table-column>
          <el-table-column prop="reason" label="原因" width="160" />
          <el-table-column prop="ua" label="User-Agent" min-width="200" show-overflow-tooltip />
        </el-table>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onActivated, watch } from 'vue'
import axios from '@/utils/axios'
import $api from '@/api'
import PageHeader from './components/page-header.vue'
import { fmtTime } from './common.js'

// 动作代码 → 中文说明（未收录的直接显示代码）
const ACTIONS = {
  'auth.login': '登录', 'auth.reauth': '再次验证身份', 'auth.update_account': '修改账号 / 密码', 'auth.reset_admin_password': '重置管理员密码', 'mfa.enable': '启用两步验证',
  'security.ip_allowlist': '修改访问白名单', 'settings.update': '修改运维参数', 'audit.export': '导出审计日志', 'backup.create': '创建备份',
  'credential.add': '添加凭据', 'credential.update': '修改凭据', 'credential.remove': '删除凭据',
  'host.remove': '删除服务器', 'host.batch_update': '批量修改服务器', 'host.batch_update_auth': '批量修改 SSH 认证',
  'proxy.add': '添加代理', 'proxy.update': '修改代理', 'proxy.remove': '删除代理', 'notify.config_update': '修改通知渠道',
  'server.ssh_test': 'SSH 连通测试', 'server.ssh_test_batch': '批量 SSH 测试',
  'hostkey.confirm': '信任主机指纹', 'hostkey.confirm_batch': '批量信任主机指纹', 'hostkey.mismatch': '主机指纹变化', 'hostkey.remove': '移除主机指纹',
  'task.create': '创建任务', 'task.finish': '任务结束', 'task.cancel': '取消任务', 'task.retry': '重试任务',
  'template.create': '新建模板', 'template.update': '修改模板', 'template.update_builtin': '启停内置模板', 'template.delete': '删除模板',
  'ssh_port.completed': 'SSH 端口变更完成', 'ssh_port.dual_active': 'SSH 新旧端口并存', 'ssh_port.rollback': 'SSH 端口回滚', 'ssh_port.abandon': '放弃端口变更', 'ssh.root_password': '修改 root 密码',
  'init.detect': '初始化：环境检测', 'init.plan': '初始化：生成计划', 'init.start': '初始化：开始', 'init.resume': '初始化：继续', 'init.completed': '初始化完成', 'init.failed': '初始化失败',
  'komari.config.save': '修改 Komari 配置', 'komari.import': '从 Komari 导入', 'komari.bind': '绑定 Komari 节点', 'komari.unbind': '解除 Komari 绑定',
  'komari.ignore': '忽略未导入节点', 'komari.unignore': '取消忽略节点', 'komari.agent_install': '安装 Komari Agent',
  'komari.route_probe': '三网线路探测'
}
const ACTION_GROUPS = [
  { label: '账户与安全', items: ['auth.login', 'auth.reauth', 'auth.update_account', 'auth.reset_admin_password', 'mfa.enable', 'security.ip_allowlist', 'settings.update', 'audit.export', 'backup.create'] },
  { label: '服务器与凭据', items: ['host.remove', 'host.batch_update', 'host.batch_update_auth', 'credential.add', 'credential.update', 'credential.remove', 'proxy.add', 'proxy.update', 'proxy.remove', 'server.ssh_test', 'server.ssh_test_batch', 'hostkey.confirm', 'hostkey.confirm_batch', 'hostkey.mismatch'] },
  { label: '任务与模板', items: ['task.create', 'task.finish', 'task.cancel', 'task.retry', 'template.create', 'template.update', 'template.update_builtin', 'template.delete', 'ssh_port.completed', 'ssh_port.rollback', 'ssh.root_password', 'init.start', 'init.completed', 'init.failed'] },
  { label: 'Komari 与通知', items: ['komari.config.save', 'komari.import', 'komari.bind', 'komari.unbind', 'komari.ignore', 'komari.agent_install', 'komari.route_probe', 'notify.config_update'] }
]
const RESULT = { ok: '成功', failed: '失败', success: '成功', partial: '部分失败', cancelled: '已取消', unknown: '未知', verify_failed: '验证失败' }
const actionLabel = (a) => ACTIONS[a] || a

const tab = ref('audit')
const rows = ref([])
const total = ref(0)
const logins = ref([])
const q = reactive({ page: 1, pageSize: 50, action: '' })
async function load() {
  const { data } = await $api.opsGet('/audit', q)
  rows.value = data.rows
  total.value = data.total
}
async function loadLogins() { logins.value = (await $api.opsGet('/login-logs')).data }
async function exportCsv() {
  const blob = await axios({ url: '/ops/audit/export', method: 'get', params: { action: q.action }, responseType: 'blob' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `audit-${ new Date().toISOString().slice(0, 10) }.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}
watch(tab, t => (t === 'login' ? loadLogins() : load()))
onMounted(load)
onActivated(load)
</script>

<style lang="scss" src="./ops.scss"></style>
<style scoped>
.code_line { font-size: 11px; color: var(--el-text-color-placeholder); font-family: var(--ops-mono-font); }
</style>
