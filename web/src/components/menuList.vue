<template>
  <el-menu
    :default-active="defaultActiveMenu"
    :default-openeds="openeds"
    :collapse="menuCollapse"
    :mode="mode"
    class="menu"
    :class="{ 'horizontal_menu': mode === 'horizontal' }"
    :collapse-transition="true"
    @select="handleSelect"
  >
    <template v-for="g in groups" :key="g.key">
      <el-menu-item v-if="g.single" :index="g.single.index">
        <el-icon><component :is="g.single.icon" /></el-icon>
        <template #title><span>{{ g.single.name }}</span></template>
      </el-menu-item>
      <el-sub-menu v-else :index="g.key">
        <template #title>
          <el-icon><component :is="g.icon" /></el-icon>
          <span>{{ g.name }}</span>
        </template>
        <el-menu-item v-for="item in g.items" :key="item.index" :index="item.index">
          <span>{{ item.name }}</span>
        </el-menu-item>
      </el-sub-menu>
    </template>
  </el-menu>
</template>

<script setup>
import { markRaw, getCurrentInstance, computed } from 'vue'
import { useRoute } from 'vue-router'
import {
  Setting,
  Odometer,
  Platform,
  Lightning,
  DataLine
  // FolderOpened
} from '@element-plus/icons-vue'

const props = defineProps({
  mode: {
    type: String,
    default: 'vertical'
  },
  forceExpanded: {
    type: Boolean,
    default: false
  }
})

const { proxy: { $router, $store } } = getCurrentInstance()

const emit = defineEmits(['select',])

const route = useRoute()

// 菜单层级：概览 → 服务器 → 运维 → 监控 → 系统
const groups = [
  { key: 'g-dashboard', single: { name: '仪表盘', icon: markRaw(Odometer), index: '/dashboard' } },
  { key: 'g-server', name: '服务器', icon: markRaw(Platform), items: [
    { name: '服务器总览', index: '/ops-servers' },
    { name: 'SSH 连接配置', index: '/server' },
    { name: '凭据管理', index: '/credentials' },
    { name: '远程终端', index: '/terminal' },
    { name: '文件传输', index: '/file' }
  ] },
  { key: 'g-ops', name: '运维操作', icon: markRaw(Lightning), items: [
    { name: '快捷操作', index: '/actions' },
    { name: '初始化向导', index: '/init' },
    { name: '任务中心', index: '/tasks' },
    { name: '脚本库', index: '/scripts' }
  ] },
  { key: 'g-monitor', single: { name: 'Komari 监控', icon: markRaw(DataLine), index: '/komari' } },
  { key: 'g-system', name: '系统', icon: markRaw(Setting), items: [
    { name: '操作模板', index: '/templates' },
    { name: '审计日志', index: '/audit' },
    { name: '运维设置', index: '/ops-settings' },
    { name: '账户与安全', index: '/setting' }
  ] }
]
const openeds = groups.filter(g => !g.single).map(g => g.key)

const menuCollapse = computed(() => props.mode === 'horizontal' || props.forceExpanded ? false : $store.menuCollapse)

const regex = /^\/([^\/]+)/
const defaultActiveMenu = computed(() => {
  const match = route.path.match(regex)
  return match ? match[0] : '/dashboard'
})

const handleSelect = (path) => {
  // console.log(path)
  $router.push(path)
  emit('select', path)
}
</script>

<style lang="scss" scoped>
.horizontal_menu {
  :deep(.el-menu-item) {
    .el-icon {
      margin-right: 8px;
    }
  }
}
</style>
