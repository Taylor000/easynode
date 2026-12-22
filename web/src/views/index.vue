<template>
  <div class="view_container">
    <AsideBox
      :discount="discount"
      :is-new="versionUpdate.isNew.value"
      @open-version="versionUpdate.visible.value = true"
    />

    <button
      class="mobile_nav_button"
      type="button"
      aria-label="打开主菜单"
      @click="mobileMenuVisible = true"
    >
      <el-icon><Menu /></el-icon>
    </button>

    <el-drawer
      v-model="mobileMenuVisible"
      :with-header="false"
      direction="ltr"
      class="mobile_menu_drawer global_mobile_menu"
    >
      <div class="mobile_menu_content">
        <MenuList force-expanded @select="mobileMenuVisible = false" />
        <div class="mobile_account">
          <AccountMenu
            :discount="discount"
            :is-new="versionUpdate.isNew.value"
            placement="top-start"
            :show-collapse="false"
            @open-version="openMobileVersionDialog"
          />
        </div>
      </div>
    </el-drawer>

    <main class="main_container">
      <router-view
        v-slot="{ Component }"
        :key="$route.fullPath"
        v-loading="loading"
        class="router_box"
      >
        <keep-alive>
          <component :is="Component" />
        </keep-alive>
      </router-view>
    </main>

    <VersionUpdateDialog
      v-model="versionUpdate.visible.value"
      :current-version="versionUpdate.currentVersion.value"
      :latest-version="versionUpdate.latestVersion.value"
      :features="versionUpdate.features.value"
      :is-new="versionUpdate.isNew.value"
      :check-version-err="versionUpdate.checkVersionErr.value"
    />
  </div>
</template>

<script setup>
import { getCurrentInstance, onBeforeMount, onMounted, ref } from 'vue'
import { Menu } from '@element-plus/icons-vue'
import AsideBox from '@/components/aside-box.vue'
import MenuList from '@/components/menuList.vue'
import AccountMenu from '@/components/account-menu.vue'
import VersionUpdateDialog from '@/components/version-update-dialog.vue'
import useVersionUpdate from '@/composables/useVersionUpdate'

const { proxy: { $store, $route, $api } } = getCurrentInstance()
const loading = ref(true)
const mobileMenuVisible = ref(false)
const discount = ref(false)
const versionUpdate = useVersionUpdate()

async function getMainData() {
  try {
    loading.value = true
    await $store.getMainData()
  } finally {
    loading.value = false
  }
}


function openMobileVersionDialog() {
  mobileMenuVisible.value = false
  versionUpdate.visible.value = true
}

onBeforeMount(getMainData)

onMounted(() => {
  localStorage.removeItem('menuPosition')
})
</script>

<style lang="scss" scoped>
.ops_notice {
  position: fixed;
  right: 14px;
  bottom: 6px;
  z-index: 10;
  font-size: 11px;
  color: var(--el-text-color-placeholder);
  pointer-events: none;
}

.view_container {
  height: 100vh;
  display: flex;
  overflow: hidden;
  background-color: var(--ops-canvas-bg);

  .main_container {
    min-width: 0;
    min-height: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .router_box {
    min-height: 0;
    flex: 1;
    margin: 12px;
    overflow-y: auto;
    border: 1px solid var(--ops-border);
    border-radius: var(--ops-radius-md);
    background-color: var(--ops-surface);
    box-shadow: var(--ops-shadow-sm);
  }
}

.mobile_nav_button {
  display: none;
}

.mobile_menu_content {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--ops-surface);

  :deep(.el-menu) {
    width: 100%;
    min-height: 0;
    flex: 1;
    padding: 8px;
    overflow-y: auto;
    border-right: none;
    background: transparent;
  }

  :deep(.el-menu-item),
  :deep(.el-sub-menu__title) {
    height: 40px;
    line-height: 40px;
    border-radius: var(--ops-radius-sm);
    margin: 2px 0;
  }

  :deep(.el-menu-item.is-active) {
    background: var(--el-color-primary-light-9);
    font-weight: 600;
  }

  .mobile_account {
    width: 100%;
    flex-shrink: 0;
    padding: 10px 10px calc(10px + env(safe-area-inset-bottom));
    border-top: 1px solid var(--ops-border-subtle);
  }
}

@media screen and (max-width: 968px) {
  .view_container {
    .router_box {
      margin: 0;
      border: none;
      border-radius: 0;
      box-shadow: none;
    }
  }

  .mobile_nav_button {
    position: fixed;
    z-index: 1800;
    top: 12px;
    left: 12px;
    width: 40px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 1px solid var(--ops-border);
    border-radius: 10px;
    background-color: var(--ops-surface);
    box-shadow: var(--ops-shadow-md);
    color: var(--el-text-color-primary);
    font-size: 19px;
    cursor: pointer;
    transition: transform 0.15s ease, border-color 0.15s ease;

    &:active {
      transform: scale(0.95);
    }
  }
}
</style>

<style lang="scss">
@media screen and (max-width: 968px) {
  .mobile_menu_drawer.global_mobile_menu {
    width: min(220px, 82vw) !important;

    .el-drawer__body {
      height: 100%;
      display: flex;
      flex-direction: column;
      padding: 0;
      overflow: hidden;
    }
  }
}
</style>
