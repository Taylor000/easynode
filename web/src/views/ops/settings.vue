<template>
  <div class="ops_page">
    <PageHeader crumb="系统" title="运维设置" desc="阈值与超时、会话安全、备份。修改需再次验证密码。">
        <el-button @click="$router.push('/setting?tabKey=ip-access')">访问白名单</el-button>
        <el-button @click="$router.push('/setting?tabKey=user')">两步验证</el-button>
        <el-button type="primary" @click="save">保存（需再次验证）</el-button>
    </PageHeader>
    <el-row :gutter="12">
      <el-col v-for="g in groups" :key="g.title" :md="12">
        <el-card shadow="never" style="margin-bottom: 12px">
          <template #header>{{ g.title }}</template>
          <el-form label-width="210px" size="small">
            <el-form-item v-for="it in g.items" :key="it.key" :label="it.label">
              <el-input-number v-model="form[it.key]" :min="it.min ?? 1" :max="it.max ?? 100000" :disabled="it.locked" controls-position="right" />
              <span class="muted" style="margin-left: 6px">{{ it.unit }}{{ it.locked ? '（项目约束，不可修改）' : '' }}</span>
            </el-form-item>
          </el-form>
        </el-card>
      </el-col>
    </el-row>
    <el-card shadow="never">
      <template #header>
        备份（每日 03:30 自动执行，加密保存）
        <el-button size="small" style="float: right" :loading="backing" @click="backupNow">立即备份</el-button>
      </template>
      <el-table :data="backups" size="small">
        <el-table-column prop="name" label="文件" />
        <el-table-column label="大小" width="100"><template #default="{ row }">{{ fmtBytes(row.size) }}</template></el-table-column>
        <el-table-column label="时间" width="170"><template #default="{ row }">{{ fmtTime(row.mtime) }}</template></el-table-column>
      </el-table>
      <div class="muted" style="margin-top: 6px">恢复方法见部署目录 README「备份与恢复」。备份密钥与主密钥单独保存在宿主机 secrets 目录，请另行离线备份。</div>
    </el-card>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, onActivated } from 'vue'
import { ElMessage } from 'element-plus'
import $api from '@/api'
import PageHeader from './components/page-header.vue'
import { fmtTime, fmtBytes } from './common.js'

const form = reactive({})
const backups = ref([])
const backing = ref(false)
const groups = [
  { title: '账户与会话', items: [
    { key: 'password.minLength', label: '密码最小长度', unit: '位', locked: true },
    { key: 'login.maxFailures', label: '连续登录失败锁定阈值', unit: '次', max: 20 },
    { key: 'login.lockMin', label: '锁定时长', unit: '分钟', max: 1440 },
    { key: 'session.idleMin', label: '会话空闲超时', unit: '分钟', min: 15, max: 480 },
    { key: 'session.absoluteHours', label: '会话最长有效期', unit: '小时', max: 168 },
    { key: 'reauth.validMin', label: '敏感操作再次验证有效期', unit: '分钟', max: 30 }
  ] },
  { title: '任务执行', items: [
    { key: 'task.defaultTimeoutSec', label: '默认超时', unit: '秒', min: 60, max: 7200 },
    { key: 'task.installTimeoutSec', label: '安装类超时', unit: '秒', min: 60, max: 7200 },
    { key: 'task.defaultConcurrency', label: '默认并发', unit: '台', max: 10 },
    { key: 'task.maxConcurrency', label: '全局最大并发', unit: '台', max: 10 },
    { key: 'task.unknownAlertMin', label: '结果未知告警', unit: '分钟', max: 1440 },
    { key: 'sshPort.rollbackSec', label: 'SSH 端口变更自动回滚', unit: '秒', min: 120, max: 1800 }
  ] },
  { title: 'SSH 与终端', items: [
    { key: 'ssh.connectTimeoutSec', label: '连接超时', unit: '秒', max: 120 },
    { key: 'ssh.keepaliveSec', label: '心跳间隔', unit: '秒', max: 300 },
    { key: 'terminal.maxSessions', label: '最大终端会话数', unit: '个', max: 50 },
    { key: 'sftp.maxUploadMiB', label: 'SFTP 单文件上传上限', unit: 'MiB', max: 1024 }
  ] },
  { title: 'Komari / 日志 / 备份', items: [
    { key: 'komari.syncIntervalMin', label: 'Komari 同步间隔', unit: '分钟', max: 60 },
    { key: 'komari.staleAfterFailures', label: '连续失败判定过期', unit: '次', max: 20 },
    { key: 'logs.retentionDays', label: '日志保留', unit: '天', locked: true },
    { key: 'backup.keep', label: '备份保留份数', unit: '份', max: 60 }
  ] }
]
let original = {}
async function load() {
  const [s, b] = await Promise.all([$api.opsGet('/settings'), $api.opsGet('/backups')])
  original = s.data
  Object.assign(form, s.data)
  backups.value = b.data
}
async function save() {
  const changed = {}
  for (const g of groups) for (const it of g.items) if (!it.locked && form[it.key] !== original[it.key]) changed[it.key] = form[it.key]
  if (!Object.keys(changed).length) return ElMessage.info('没有修改')
  await $api.opsPut('/settings', changed)
  ElMessage.success('已保存')
  load()
}
async function backupNow() {
  backing.value = true
  try { await $api.opsPost('/backups'); ElMessage.success('备份完成'); load() } finally { backing.value = false }
}
onMounted(load)
onActivated(load)
</script>

<style lang="scss" src="./ops.scss"></style>
