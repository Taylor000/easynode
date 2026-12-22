<template>
  <el-dropdown
    class="account_dropdown"
    trigger="click"
    :placement="placement"
    popper-class="account_menu_popper"
  >
    <el-badge is-dot :hidden="!isNew" class="account_badge">
      <div class="account_trigger" :class="{ 'is_collapsed': collapsed }">
        <el-tooltip v-if="collapsed" :content="user || '用户'" placement="right">
          <el-icon class="user_icon"><User /></el-icon>
        </el-tooltip>
        <span v-else class="username" :title="user">{{ user || '用户' }}</span>
      </div>
    </el-badge>

    <template #dropdown>
      <el-dropdown-menu>
        <el-dropdown-item @click="$router.push('/change-password')">
          <div class="account_menu_item">
            <span>账户与密码</span>
            <el-icon><User /></el-icon>
          </div>
        </el-dropdown-item>
        <el-dropdown-item @click="toggleTheme">
          <div class="account_menu_item">
            <span>主题切换</span>
            <el-icon><Sunny v-if="isDark" /><Moon v-else /></el-icon>
          </div>
        </el-dropdown-item>
        <el-dropdown-item v-if="showCollapse" @click="$store.setMenuCollapse()">
          <div class="account_menu_item">
            <span>{{ collapsed ? '展开侧栏' : '收起侧栏' }}</span>
            <el-icon><Expand v-if="collapsed" /><Fold v-else /></el-icon>
          </div>
        </el-dropdown-item>
        <el-dropdown-item divided @click="handleLogout">
          <div class="account_menu_item danger_item">
            <span>退出登录</span>
            <el-icon><SwitchButton /></el-icon>
          </div>
        </el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>

<script setup>
import { computed, getCurrentInstance } from 'vue'
import { Expand, Fold, Moon, Sunny, SwitchButton, User } from '@element-plus/icons-vue'

defineProps({
  collapsed: { type: Boolean, default: false },
  discount: { type: [Boolean, Number, String,], default: false },
  isNew: { type: Boolean, default: false },
  placement: { type: String, default: 'right-end' },
  showCollapse: { type: Boolean, default: true }
})

const emit = defineEmits(['open-version',])
const { proxy: { $router, $store, $message } } = getCurrentInstance()

const user = computed(() => $store.user)
const isDark = computed(() => $store.isDark)
function toggleTheme() {
  $store.setTheme(!isDark.value)
}

async function handleLogout() {
  try {
    await $store.removeLoginInfo(true)
  } finally {
    $message({ type: 'success', message: '已安全退出', center: true })
    $router.push('/login')
  }
}
</script>

<style lang="scss" scoped>
.account_dropdown {
  width: 100%;
  display: block;
}

.account_badge {
  display: block;
  width: 100%;

  :deep(.el-badge__content.is-dot) {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    box-shadow: 0 0 0 1px var(--el-bg-color), 0 0 6px rgba(245, 108, 108, 0.4);
    animation: update-dot-pulse 1.8s ease-in-out infinite;
    transition: opacity 0.2s ease, transform 0.2s ease, box-shadow 0.2s ease;
  }
}

@keyframes update-dot-pulse {
  0%, 100% { transform: translateY(-50%) translateX(100%) scale(1); }
  50% { transform: translateY(-50%) translateX(100%) scale(1.16); }
}

@media (prefers-reduced-motion: reduce) {
  .account_badge :deep(.el-badge__content.is-dot) {
    animation: none;
  }
}

.account_trigger {
  min-height: 40px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: var(--ops-radius-sm);
  border: 1px solid transparent;
  cursor: pointer;
  color: var(--el-text-color-primary);
  transition: background-color 0.15s ease, border-color 0.15s ease;

  &:hover {
    background-color: var(--ops-surface-hover);
    border-color: var(--ops-border-subtle);
  }

  &.is_collapsed {
    width: 40px;
    margin: 0 auto;
    justify-content: center;
    padding: 8px;
  }

  .username {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13.5px;
    font-weight: 500;
  }

  .user_icon {
    font-size: 17px;
  }
}
</style>

<style lang="scss">
.account_menu_popper {
  min-width: 196px;
  border-radius: var(--ops-radius-md) !important;
  border-color: var(--ops-border) !important;
  box-shadow: var(--ops-shadow-md) !important;

  .account_menu_item {
    width: 156px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    font-size: 13px;
  }

  .danger_item {
    color: var(--el-color-danger);
  }
}
</style>
