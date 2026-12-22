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
  background-color: var(--ops-surface);
  width: 224px;
  transition: width 0.2s cubic-bezier(0.4, 0, 0.2, 1);
  border-right: 1px solid var(--ops-border);

  &.collapsed {
    width: 64px;

    .brand {
      justify-content: center;
      padding: 16px 0 14px;
    }
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 11px;
    padding: 16px 16px 14px;
    margin-bottom: 4px;
    border-bottom: 1px solid var(--ops-border-subtle);
    cursor: pointer;
    flex-shrink: 0;
    transition: opacity 0.15s ease;

    &:hover {
      opacity: 0.9;
    }
  }

  .brand_logo {
    width: 34px;
    height: 34px;
    flex-shrink: 0;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.04em;
    color: #fff;
    background: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%);
    box-shadow: 0 2px 8px rgba(37, 99, 235, 0.28);
  }

  .brand_text {
    min-width: 0;
    line-height: 1.3;
  }

  .brand_name {
    font-weight: 650;
    font-size: 14px;
    letter-spacing: -0.01em;
    color: var(--el-text-color-primary);
    white-space: nowrap;
  }

  .brand_sub {
    margin-top: 1px;
    font-size: 11px;
    color: var(--el-text-color-secondary);
  }

  :deep(.el-menu) {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px 10px;
    border-right: none;
    background: transparent;
  }

  :deep(.el-menu:not(.el-menu--collapse)) {
    width: 100%;
    box-sizing: border-box;
  }

  :deep(.el-menu-item),
  :deep(.el-sub-menu__title) {
    height: 38px;
    line-height: 38px;
    border-radius: var(--ops-radius-sm);
    margin: 2px 0;
    color: var(--el-text-color-regular);
    font-size: 13.5px;
    transition: background-color 0.15s ease, color 0.15s ease;

    &:hover {
      background-color: var(--ops-surface-hover);
      color: var(--el-text-color-primary);
    }
  }

  :deep(.el-sub-menu__title) {
    font-weight: 500;
  }

  :deep(.el-sub-menu .el-menu-item) {
    height: 34px;
    line-height: 34px;
    padding-left: 46px !important;
    min-width: 0;
    font-size: 13px;
  }

  :deep(.el-menu-item.is-active) {
    background: var(--el-color-primary-light-9);
    color: var(--el-color-primary);
    font-weight: 600;
  }

  .based_on {
    margin-top: 8px;
    text-align: center;
    font-size: 11px;
    color: var(--el-text-color-placeholder);
  }

  .aside_footer {
    margin-top: auto;
    padding: 10px 10px 14px;
    border-top: 1px solid var(--ops-border-subtle);
  }
}
</style>
