<template>
  <!-- 合并页面的外壳：顶部标签切换，当前标签写入 ?tab=，刷新与分享链接保持在同一标签 -->
  <div class="tab_shell">
    <el-tabs v-model="active" class="tab_shell_tabs">
      <el-tab-pane v-for="t in tabs" :key="t.name" :label="t.label" :name="t.name" />
    </el-tabs>
    <!-- 只渲染当前标签，切换时重新挂载以加载最新数据 -->
    <div class="tab_shell_body" :class="{ fill: current.fill }">
      <component :is="current.component" :key="current.name" />
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const props = defineProps({ tabs: { type: Array, required: true } })
const route = useRoute()
const router = useRouter()
const active = computed({
  get: () => (props.tabs.some(t => t.name === route.query.tab) ? route.query.tab : props.tabs[0].name),
  set: (tab) => router.replace({ query: { ...route.query, tab } })
})
const current = computed(() => props.tabs.find(t => t.name === active.value))
</script>

<style scoped>
.tab_shell { height: 100%; display: flex; flex-direction: column; }
.tab_shell_tabs { flex: none; }
.tab_shell_tabs :deep(.el-tabs__header) { margin: 0; padding: 10px 20px 0; background: var(--el-bg-color); }
.tab_shell_tabs :deep(.el-tabs__content) { display: none; }
.tab_shell_body { flex: 1; min-height: 0; overflow: auto; }
.tab_shell_body.fill { overflow: hidden; }
/* 窄屏：左上角有浮动菜单按钮，标签栏让出位置 */
@media (max-width: 968px) {
  .tab_shell_tabs :deep(.el-tabs__header) { padding: 14px 12px 0 68px; }
}
</style>
