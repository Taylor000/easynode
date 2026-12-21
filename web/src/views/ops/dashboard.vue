<template>
  <div class="ops_page">
    <div class="ops_head">
      <h3>仪表盘</h3>
      <el-button :loading="loading" @click="load">刷新</el-button>
    </div>
    <div v-if="d.alerts?.length" class="alerts">
      <el-alert v-for="(a, i) in d.alerts" :key="i" :title="a.text" :type="a.level" show-icon :closable="false" />
    </div>
    <el-row :gutter="12">
      <el-col v-for="c in cards" :key="c.label" :xs="12" :sm="8" :md="4">
        <el-card shadow="never" class="stat" :class="{ link: c.to }" @click="c.to && $router.push(c.to)">
          <div class="stat_value" :style="{ color: c.color }">{{ c.value ?? '--' }}</div>
          <div class="stat_label">{{ c.label }}</div>
        </el-card>
      </el-col>
    </el-row>
    <el-row :gutter="12" style="margin-top: 12px">
      <el-col :md="16">
        <el-card shadow="never">
          <template #header>最近任务</template>
          <el-table :data="d.recentTasks || []" size="small" @row-click="r => $router.push({ path: '/tasks', query: { id: r.id } })">
            <el-table-column label="时间" width="160"><template #default="{ row }">{{ fmtTime(row.created_at) }}</template></el-table-column>
            <el-table-column prop="template_name" label="操作" min-width="140" />
            <el-table-column label="目标" width="120"><template #default="{ row }">{{ row.stats.total }} 台</template></el-table-column>
            <el-table-column label="状态" width="130"><template #default="{ row }"><el-tag :type="statusType(row.status)" size="small">{{ statusText(row.status) }}</el-tag></template></el-table-column>
            <el-table-column prop="operator" label="操作人" width="90" />
          </el-table>
        </el-card>
      </el-col>
      <el-col :md="8">
        <el-card shadow="never">
          <template #header>常用操作（近 30 天）</template>
          <div v-if="!d.favoriteTemplates?.length" class="muted">暂无</div>
          <div v-for="t in d.favoriteTemplates" :key="t.id" class="fav" @click="$router.push({ path: '/actions', query: { template: t.id } })">
            <span>{{ t.name }}</span><span class="muted">{{ t.uses }} 次</span>
          </div>
          <el-divider />
          <el-button type="primary" plain @click="$router.push('/actions')">快捷操作</el-button>
          <el-button plain @click="$router.push('/init')">初始化向导</el-button>
        </el-card>
        <el-card shadow="never" style="margin-top: 12px">
          <template #header>Komari</template>
          <div class="muted">最近同步：{{ d.komari?.lastSyncAt ? fmtAgo(d.komari.lastSyncAt) : '从未' }}</div>
          <div class="muted">在线 {{ d.komari?.online ?? '--' }} / 节点 {{ d.komari?.total ?? '--' }}</div>
        </el-card>
      </el-col>
    </el-row>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onActivated } from 'vue'
import $api from '@/api'
import { fmtTime, fmtAgo, statusText, statusType } from './common.js'

const d = ref({})
const loading = ref(false)
const cards = computed(() => [
  { label: '纳管服务器', value: d.value.servers, to: '/ops-servers' },
  { label: 'Komari 在线 / 总数', value: d.value.komari ? `${ d.value.komari.online } / ${ d.value.komari.total }` : null, to: '/komari', color: d.value.komari?.stale ? 'var(--el-color-danger)' : '' },
  { label: '24h 内 SSH 测试通过', value: d.value.sshRecentOk },
  { label: '排队中任务', value: d.value.tasks?.pending, to: '/tasks' },
  { label: '执行中任务', value: d.value.tasks?.running, to: '/tasks', color: 'var(--el-color-primary)' },
  { label: '24h 失败 / 未知', value: d.value.tasks?.failed24h, to: '/tasks', color: d.value.tasks?.failed24h ? 'var(--el-color-danger)' : '' }
])
async function load() {
  loading.value = true
  try { d.value = (await $api.opsGet('/dashboard')).data } finally { loading.value = false }
}
onMounted(load)
onActivated(load)
</script>

<style lang="scss" src="./ops.scss"></style>
<style scoped>
.alerts { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
.stat { text-align: center; margin-bottom: 12px; }
.stat.link { cursor: pointer; }
.stat_value { font-size: 24px; font-weight: 600; }
.stat_label { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 4px; }
.fav { display: flex; justify-content: space-between; padding: 6px 0; cursor: pointer; }
.fav:hover { color: var(--el-color-primary); }
</style>
