<template>
  <el-menu
    :default-active="defaultActiveMenu"
    :collapse="menuCollapse"
    :mode="mode"
    class="menu"
    :class="{ 'horizontal_menu': mode === 'horizontal' }"
    :collapse-transition="true"
    @select="handleSelect"
  >
    <el-menu-item v-for="(item, index) in list" :key="index" :index="item.index">
      <el-icon>
        <component :is="item.icon" />
      </el-icon>
      <template #title>
        <span>{{ item.name }}</span>
      </template>
    </el-menu-item>
  </el-menu>
</template>

<script setup>
import { reactive, markRaw, getCurrentInstance, computed } from 'vue'
import { useRoute } from 'vue-router'
import {
  Menu as IconMenu,
  Key,
  Setting,
  ScaleToOriginal,
  ArrowRight,
  FolderOpened,
  Odometer,
  Platform,
  Lightning,
  List,
  MagicStick,
  DataLine,
  Document,
  Tickets,
  Tools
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

const list = reactive([
  { name: '仪表盘', icon: markRaw(Odometer), index: '/dashboard' },
  { name: '服务器', icon: markRaw(Platform), index: '/ops-servers' },
  { name: '快捷操作', icon: markRaw(Lightning), index: '/actions' },
  { name: '任务中心', icon: markRaw(List), index: '/tasks' },
  { name: '初始化向导', icon: markRaw(MagicStick), index: '/init' },
  {
    name: 'SSH 实例',
    icon: markRaw(IconMenu),
    index: '/server'
  },
  {
    name: '远程终端',
    icon: markRaw(ScaleToOriginal),
    index: '/terminal'
  },
  {
    name: '文件对传',
    icon: markRaw(FolderOpened),
    index: '/file'
  },
  {
    name: '凭据管理',
    icon: markRaw(Key),
    index: '/credentials'
  },
  {
    name: '脚本库',
    icon: markRaw(ArrowRight),
    index: '/scripts'
  },
  { name: 'Komari', icon: markRaw(DataLine), index: '/komari' },
  { name: '操作模板', icon: markRaw(Document), index: '/templates' },
  { name: '审计日志', icon: markRaw(Tickets), index: '/audit' },
  { name: '运维设置', icon: markRaw(Tools), index: '/ops-settings' },
  {
    name: '系统设置',
    icon: markRaw(Setting),
    index: '/setting'
  },
])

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
