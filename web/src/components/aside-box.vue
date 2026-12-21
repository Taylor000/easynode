<template>
  <aside class="aside_container" :class="{ collapsed: menuCollapse }">
    <div class="brand" @click="$router.push('/dashboard')">
      <div class="brand_logo">SO</div>
      <div v-if="!menuCollapse" class="brand_text">
        <div class="brand_name">Server Ops Center</div>
        <div class="brand_sub">运维工作台</div>
      </div>
    </div>
    <MenuList />

    <div class="aside_footer">
      <AccountMenu
        :collapsed="menuCollapse"
        :discount="discount"
        :is-new="isNew"
        @open-version="emit('open-version')"
      />
      <div v-if="!menuCollapse" class="based_on" title="Server Ops Center 基于 EasyNode（BSL 1.1）修改，仅供内部使用">基于 EasyNode · BSL 1.1</div>
    </div>
  </aside>
</template>

<script setup>
import { computed, getCurrentInstance } from 'vue'
import MenuList from './menuList.vue'
import AccountMenu from './account-menu.vue'

defineProps({
  discount: { type: [Boolean, Number, String,], default: false },
  isNew: { type: Boolean, default: false }
})

const emit = defineEmits(['open-version',])
const { proxy: { $store } } = getCurrentInstance()
const menuCollapse = computed(() => $store.menuCollapse)

</script>

<style lang="scss" scoped>
.aside_container {
  min-width: 64px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--el-bg-color);

  width: 216px;
  transition: width 0.2s;
  border-right: 1px solid var(--el-border-color-lighter);

  &.collapsed { width: 64px; }

  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 16px 14px 12px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .brand_logo {
    width: 34px;
    height: 34px;
    flex-shrink: 0;
    border-radius: 9px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    font-size: 14px;
    color: #fff;
    background: linear-gradient(135deg, var(--el-color-primary), #7b61ff);
  }
  .brand_text { line-height: 1.35; }
  .brand_name { font-weight: 600; font-size: 14px; color: var(--el-text-color-primary); white-space: nowrap; }
  .brand_sub { font-size: 11px; color: var(--el-text-color-secondary); }

  :deep(.el-menu) {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 8px;
    border-right: none;
    background: transparent;
  }
  :deep(.el-menu:not(.el-menu--collapse)) { width: 100%; box-sizing: border-box; }
  :deep(.el-menu-item), :deep(.el-sub-menu__title) {
    height: 40px;
    line-height: 40px;
    border-radius: 8px;
    margin: 2px 0;
  }
  :deep(.el-sub-menu .el-menu-item) { height: 36px; line-height: 36px; padding-left: 48px !important; min-width: 0; }
  :deep(.el-menu-item.is-active) {
    background: var(--el-color-primary-light-9);
    font-weight: 600;
  }

  .based_on { margin-top: 6px; text-align: center; font-size: 11px; color: var(--el-text-color-placeholder); }

  .aside_footer {
    margin-top: auto;
    padding: 8px 10px 16px;
    border-top: 1px solid var(--el-border-color-lighter);
  }
}
</style>
