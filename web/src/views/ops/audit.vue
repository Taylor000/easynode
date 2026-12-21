<template>
  <div class="ops_page">
    <PageHeader crumb="系统" title="审计日志" desc="所有登录与敏感操作记录（已脱敏），保留 30 天。">
    </PageHeader>
    <el-tabs v-model="tab">
      <el-tab-pane label="操作审计" name="audit">
        <div class="toolbar">
          <el-input v-model="q.action" placeholder="动作（如 task / ssh_port / login）" clearable style="width: 240px" @change="load" />
          <el-button @click="load">查询</el-button>
          <el-button @click="exportCsv">导出 CSV</el-button>
        </div>
        <el-table :data="rows" size="small">
          <el-table-column label="时间" width="160"><template #default="{ row }">{{ fmtTime(row.ts) }}</template></el-table-column>
          <el-table-column prop="actor" label="操作人" width="90" />
          <el-table-column prop="ip" label="IP" width="130" />
          <el-table-column prop="action" label="动作" width="180" />
          <el-table-column prop="target" label="目标" width="150" show-overflow-tooltip />
          <el-table-column label="结果" width="80"><template #default="{ row }"><el-tag size="small" :type="row.result === 'ok' ? 'success' : 'danger'">{{ row.result }}</el-tag></template></el-table-column>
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
