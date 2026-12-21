<template>
  <el-dialog
    v-model="visible"
    title="安全使用须知"
    width="550px"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    @closed="handleClosed"
  >
    <div class="warn-content">
      <ol>
        <li>1. 本后台可直接操作生产服务器，请仅在<span class="highlight">可信设备</span>上登录，用完及时退出。</li>
        <li>2. 建议在「账户与安全」中启用<span class="highlight">两步验证</span>，必要时开启<span class="highlight">访问白名单</span>。</li>
        <li>3. <span class="highlight">不要安装来源不明的浏览器插件或油猴脚本</span>，以防登录凭证泄露。</li>
        <li>4. 修改 SSH 端口、root 密码、重启等<span class="highlight">高风险操作</span>需再次验证密码，并全部记录在审计日志中。</li>
      </ol>
    </div>
    <template #footer>
      <el-button type="primary" @click="handleConfirm">
        我已知晓
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, onMounted } from 'vue'

const WARN_STORAGE_KEY = 'easynode_warn_shown'

const visible = ref(false)

const handleConfirm = () => {
  localStorage.setItem(WARN_STORAGE_KEY, 'true')
  visible.value = false
}

const subTg = () => {
  window.open('https://t.me/easynode_notify', '_blank')
}

const handleClosed = () => {
  // 弹窗关闭后的回调
}

onMounted(() => {
  const hasShown = localStorage.getItem(WARN_STORAGE_KEY)
  if (!hasShown) {
    visible.value = true
  }
})
</script>

<style lang="scss" scoped>
.warn-content {
  ol {
    padding-left: 20px;
    margin: 0;

    li {
      line-height: 2;
      margin-bottom: 8px;
      color: #606266;

      .highlight {
        color: #e6a23c;
        font-weight: 600;
      }
      .point {
        color: #409eff;
        cursor: pointer;
        text-decoration: underline;
      }
    }
  }
}

:deep(.el-dialog__header) {
  .el-dialog__title {
    color: #e6a23c;
    font-weight: 600;
  }
}
</style>
