<template>
  <div class="ops_page">
    <PageHeader :title="`${ greeting }，${ $store.user || '管理员' }`" desc="服务器、任务与监控的整体状态。">
      <el-button :loading="loading" @click="load">刷新</el-button>
    </PageHeader>

    <div class="stats">
      <div v-for="c in cards" :key="c.label" class="stat" :class="[c.tone, { link: c.to }]" @click="c.to && $router.push(c.to)">
        <div class="stat_label">{{ c.label }}</div>
        <div class="stat_value">{{ c.value ?? '--' }}</div>
        <div class="stat_sub">{{ c.sub }}</div>
      </div>
    </div>

    <el-row :gutter="16" class="section">
      <el-col :lg="15">
        <el-card shadow="never">
          <template #header><div class="card_title"><span>需要处理</span><el-tag v-if="todos.length" type="danger" round size="small">{{ todos.length }}</el-tag></div></template>
          <div v-if="!todos.length" class="all_good">✅ 一切正常，没有待处理事项</div>
          <div v-for="(t, i) in todos" :key="i" class="todo" :class="t.level">
            <span class="dot" :class="t.level === 'error' ? 'bad' : 'warn'" />
            <span class="todo_text">{{ t.text }}</span>
            <el-button v-if="t.action" link type="primary" @click="t.action.go()">{{ t.action.label }} →</el-button>
            <el-button v-if="t.action2" link @click="t.action2.go()">{{ t.action2.label }}</el-button>
          </div>
        </el-card>

        <el-card shadow="never" class="section">
          <template #header><div class="card_title"><span>最近任务</span><el-button link type="primary" @click="$router.push('/tasks')">全部任务 →</el-button></div></template>
          <el-empty v-if="!d.recentTasks?.length" :image-size="60" description="还没有执行过任务" />
          <el-table v-else :data="d.recentTasks" size="small" class="clickable" @row-click="r => $router.push({ path: '/tasks', query: { id: r.id } })">
            <el-table-column label="时间" width="150"><template #default="{ row }">{{ fmtTime(row.created_at) }}</template></el-table-column>
            <el-table-column prop="template_name" label="操作" min-width="140" />
            <el-table-column label="目标" width="80"><template #default="{ row }">{{ row.stats.total }} 台</template></el-table-column>
            <el-table-column label="状态" width="130"><template #default="{ row }"><el-tag :type="statusType(row.status)" size="small">{{ statusText(row.status) }}</el-tag></template></el-table-column>
          </el-table>
        </el-card>
      </el-col>

      <el-col :lg="9">
        <el-card shadow="never" class="col_card">
          <template #header>快速开始</template>
          <div class="entries">
            <div v-for="e in entries" :key="e.label" class="entry" @click="$router.push(e.to)">
              <div class="entry_icon">{{ e.icon }}</div>
              <div><div class="entry_label">{{ e.label }}</div><div class="muted small">{{ e.desc }}</div></div>
            </div>
          </div>
        </el-card>
        <el-card v-if="d.favoriteTemplates?.length" shadow="never" class="section">
          <template #header>常用操作（近 30 天）</template>
          <div v-for="t in d.favoriteTemplates" :key="t.id" class="fav" @click="$router.push({ path: '/actions', query: { template: t.id } })">
            <span>{{ t.name }}</span><span class="muted small">{{ t.uses }} 次</span>
          </div>
        </el-card>
      </el-col>
    </el-row>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onActivated } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRouter } from 'vue-router'
import $api from '@/api'
import PageHeader from './components/page-header.vue'
import { fmtTime, fmtAgo, statusText, statusType } from './common.js'

const router = useRouter()
const d = ref({})
const servers = ref([])
const loading = ref(false)
const h = new Date().getHours()
const greeting = h < 6 ? '夜深了' : h < 12 ? '早上好' : h < 18 ? '下午好' : '晚上好'

const cards = computed(() => {
  const k = d.value.komari || {}
  const notReady = servers.value.filter(s => !(s.sshConfigured && s.hostKey?.status === 'trusted')).length
  return [
    { label: '纳管服务器', value: d.value.servers, sub: notReady ? `${ notReady } 台待配置` : '全部就绪', to: '/ops-servers', tone: notReady ? 'warn' : '' },
    { label: 'Komari 在线', value: k.configured ? `${ k.online } / ${ k.total }` : '未配置', sub: k.lastSyncAt ? `同步于 ${ fmtAgo(k.lastSyncAt) }` : '', to: '/komari', tone: k.stale ? 'bad' : '' },
    { label: '执行中 / 排队', value: d.value.tasks ? `${ d.value.tasks.running } / ${ d.value.tasks.pending }` : null, sub: '任务', to: '/tasks', tone: d.value.tasks?.running ? 'info' : '' },
    { label: '24 小时失败 / 未知', value: d.value.tasks?.failed24h, sub: '需要核对', to: '/tasks', tone: d.value.tasks?.failed24h ? 'bad' : '' }
  ]
})
const todos = computed(() => {
  const out = (d.value.alerts || []).map(a => ({
    level: a.level, text: a.text,
    action: /两步验证/.test(a.text) ? { label: '去启用', go: () => router.push('/setting?tabKey=user') }
      : /Komari/.test(a.text) ? { label: '查看', go: () => router.push('/komari') }
        : /备份/.test(a.text) ? { label: '去备份', go: () => router.push('/setting?tabKey=ops') }
          : /未知|超时/.test(a.text) ? { label: '查看任务', go: () => router.push('/tasks') } : null
  }))
  const un = d.value.komari?.unimported || []
  if (un.length) {
    const names = un.slice(0, 3).map(n => n.name).join('、') + (un.length > 3 ? ' 等' : '')
    out.push({
      level: 'warning',
      text: `Komari 有 ${ un.length } 台服务器尚未导入：${ names }`,
      action: { label: '去导入', go: () => router.push({ path: '/komari', query: { view: 'unimported' } }) },
      action2: { label: '忽略', go: () => ignoreUnimported(un) }
    })
  }
  // 指纹变化：逐台列出（每台都需单独核对）；其余同类问题合并为一行
  const names = (list) => list.slice(0, 3).map(x => x.name).join('、') + (list.length > 3 ? ' 等' : '')
  const noCred = [], untrusted = [], lostNode = []
  for (const s of servers.value) {
    if (s.hostKey?.status === 'mismatch') out.unshift({ level: 'error', text: `${ s.name }：SSH 主机指纹已变化，所有操作已阻断`, action: { label: '核对', go: () => router.push('/ops-servers') } })
    else if (!s.sshConfigured) noCred.push(s)
    else if (s.hostKey?.status !== 'trusted') untrusted.push(s)
    else if (s.komari?.removed) lostNode.push(s)
  }
  if (noCred.length) out.push({ level: 'warning', text: `${ noCred.length } 台服务器尚未配置 SSH 凭据：${ names(noCred) }`, action: { label: '批量配置', go: () => router.push('/ops-servers?open=batch') } })
  if (untrusted.length) out.push({ level: 'warning', text: `${ untrusted.length } 台服务器的主机指纹待确认：${ names(untrusted) }`, action: { label: '去确认', go: () => router.push('/ops-servers?open=trust') } })
  if (lostNode.length) out.push({ level: 'warning', text: `${ lostNode.length } 台服务器绑定的 Komari 节点已被删除：${ names(lostNode) }`, action: { label: '查看', go: () => router.push('/ops-servers') } })
  return out.slice(0, 12)
})
const entries = [
  { icon: '＋', label: '添加服务器', desc: '填写 SSH 地址与凭据', to: '/ops-servers?tab=config' },
  { icon: '⇩', label: '从 Komari 导入', desc: '按监控节点批量建档', to: '/komari' },
  { icon: '✦', label: '初始化新服务器', desc: 'Docker / 宝塔 / Agent', to: '/init' },
  { icon: '⚡', label: '快捷操作', desc: '执行模板化运维动作', to: '/actions' }
]

async function ignoreUnimported(list) {
  await ElMessageBox.confirm(`忽略这 ${ list.length } 台未导入的服务器？之后不再提醒它们；Komari 中新出现的服务器仍会提醒。可在「Komari 监控」页面取消忽略。`, '忽略提醒', { type: 'info', confirmButtonText: '忽略' })
  await $api.opsPost('/komari/ignore', { uuids: list.map(n => n.uuid), ignored: true })
  ElMessage.success('已忽略')
  load()
}

async function load() {
  loading.value = true
  try {
    const [a, b] = await Promise.all([$api.opsGet('/dashboard'), $api.opsGet('/servers')])
    d.value = a.data
    servers.value = b.data
  } finally { loading.value = false }
}
onMounted(load)
onActivated(load)
</script>

<style lang="scss" src="./ops.scss"></style>
<style scoped>
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; }
.stat {
  position: relative;
  padding: 18px 20px;
  border-radius: var(--ops-radius-md);
  background: var(--ops-surface-subtle);
  border: 1px solid var(--ops-border);
  box-shadow: var(--ops-shadow-sm);
  transition: transform 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}
.stat.link { cursor: pointer; }
.stat.link:hover {
  transform: translateY(-2px);
  border-color: var(--el-color-primary-light-5);
  box-shadow: var(--ops-shadow-md);
}
.stat_label { font-size: 12.5px; font-weight: 500; color: var(--el-text-color-secondary); }
.stat_value {
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  margin: 8px 0 4px;
  color: var(--el-text-color-primary);
}
.stat_sub { font-size: 12px; color: var(--el-text-color-secondary); min-height: 16px; }
.stat.warn { border-left: 3px solid var(--el-color-warning); }
.stat.warn .stat_value { color: var(--el-color-warning); }
.stat.bad { border-left: 3px solid var(--el-color-danger); }
.stat.bad .stat_value { color: var(--el-color-danger); }
.stat.info { border-left: 3px solid var(--el-color-primary); }
.stat.info .stat_value { color: var(--el-color-primary); }

.todo {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 8px;
  margin: 0 -8px;
  border-radius: var(--ops-radius-sm);
  border-bottom: 1px dashed var(--ops-border-subtle);
  font-size: 13.5px;
  transition: background-color 0.15s ease;
}
.todo:hover { background: var(--ops-surface-hover); }
.todo:last-child { border-bottom: none; }
.todo_text { flex: 1; line-height: 1.45; }
.all_good {
  padding: 22px 0;
  text-align: center;
  font-weight: 500;
  color: var(--el-color-success);
}

.entries { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.entry {
  display: flex;
  gap: 11px;
  align-items: center;
  padding: 13px 14px;
  border-radius: var(--ops-radius-md);
  background: var(--ops-surface-subtle);
  border: 1px solid var(--ops-border);
  cursor: pointer;
  transition: transform 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
}
.entry:hover {
  transform: translateY(-1px);
  border-color: var(--el-color-primary-light-5);
  background: var(--el-color-primary-light-9);
}
.entry_icon {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  font-weight: 600;
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
  border: 1px solid var(--el-color-primary-light-8);
}
.entry_label { font-weight: 600; font-size: 13.5px; line-height: 1.4; margin-bottom: 2px; color: var(--el-text-color-primary); }

.fav {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 10px;
  margin: 0 -10px;
  border-radius: var(--ops-radius-sm);
  font-size: 13.5px;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.fav:hover { background: var(--ops-surface-hover); color: var(--el-color-primary); }

@media (max-width: 1200px) { .col_card { margin-top: 16px; } }
@media (max-width: 600px) {
  .stats { grid-template-columns: 1fr 1fr; gap: 10px; }
  .stat { padding: 14px 14px; }
  .stat_value { font-size: 23px; }
  .entries { grid-template-columns: 1fr; }
}
</style>
