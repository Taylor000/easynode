<template>
  <el-dialog
    v-model="visible"
    title="版本信息"
    top="16vh"
    :width="isMobileScreen ? '94%' : '520px'"
    append-to-body
    :close-on-click-modal="false"
  >
    <div class="version_content">
      <p>当前版本：{{ currentVersion }}</p>
      <p>Server Ops Center 基于 EasyNode（BSL 1.1）修改，后续由自有仓库维护，不自动检查原项目更新。</p>
      <p>维护仓库：<a class="link" href="https://github.com/Taylor000/easynode" target="_blank" rel="noopener noreferrer">GitHub</a></p>
    </div>

    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { Document } from '@element-plus/icons-vue'
import useMobileWidth from '@/composables/useMobileWidth'

defineProps({
  currentVersion: { type: String, required: true },
  latestVersion: { type: String, default: '' },
  features: { type: Array, default: () => [] },
  isNew: { type: Boolean, default: false },
  checkVersionErr: { type: Boolean, default: false }
})

const visible = defineModel({ type: Boolean, default: false })
const { isMobileScreen } = useMobileWidth()
</script>

<style lang="scss" scoped>
.version_content {
  p {
    margin: 10px 0;
    line-height: 1.7;
  }

  .link,
  a {
    color: var(--el-color-primary);
    text-decoration: none;
  }

  .update_text {
    color: var(--el-color-success);
    font-weight: 500;
  }

  .error_text {
    color: var(--el-color-danger);
  }

  .features_title {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 16px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--el-border-color);
    color: var(--el-color-success);
    font-weight: 500;
  }

  .feature_list {
    margin: 10px 0 16px;
    padding-left: 24px;

    li {
      padding: 4px 0;
      line-height: 1.5;
    }
  }
}
</style>
