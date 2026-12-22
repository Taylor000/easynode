<template>
  <div class="cp_wrap">
    <el-card class="cp_card">
      <template #header>
        <div class="cp_title">{{ forced ? '首次登录：请修改密码' : '账户与密码' }}</div>
        <div class="cp_sub">密码至少 8 位，不限制字符类型。修改后所有设备需要重新登录。</div>
      </template>
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top">
        <el-form-item label="用户名" prop="username">
          <el-input v-model.trim="form.username" autocomplete="username" />
        </el-form-item>
        <el-form-item label="邮箱（可用于登录）" prop="email">
          <el-input v-model.trim="form.email" autocomplete="email" />
        </el-form-item>
        <el-form-item label="当前密码" prop="oldPwd">
          <el-input v-model="form.oldPwd" type="password" show-password autocomplete="current-password" />
        </el-form-item>
        <el-form-item label="新密码" prop="newPwd">
          <el-input v-model="form.newPwd" type="password" show-password autocomplete="new-password" />
        </el-form-item>
        <el-form-item label="确认新密码" prop="confirm">
          <el-input v-model="form.confirm" type="password" show-password autocomplete="new-password" @keyup.enter="submit" />
        </el-form-item>
        <el-button type="primary" :loading="loading" style="width: 100%" @click="submit">保存并重新登录</el-button>
        <div v-if="!forced" class="cp_back"><el-link @click="$router.back()">返回</el-link></div>
      </el-form>
    </el-card>
    <div class="cp_notice">Server Ops Center · 基于 EasyNode</div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, computed } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import $api from '@/api'
import useStore from '@/store'
import { RSAEncrypt } from '@utils/index.js'

const router = useRouter()
const store = useStore()
const formRef = ref(null)
const loading = ref(false)
const forced = computed(() => localStorage.getItem('mustChangePassword') === '1')
const form = reactive({ username: '', email: '', oldPwd: '', newPwd: '', confirm: '' })
let original = { username: '' }
const rules = {
  username: [{ required: true, message: '请输入用户名' }, { pattern: /^[A-Za-z0-9_.@-]{2,64}$/, message: '2-64 位字母、数字或 _ . @ -' }],
  email: [{ type: 'email', message: '邮箱格式不正确' }],
  oldPwd: [{ required: true, message: '请输入当前密码' }],
  newPwd: [{ required: true, message: '请输入新密码' }, { min: 8, message: '新密码至少 8 位' }],
  confirm: [{ validator: (r, v, cb) => (v === form.newPwd ? cb() : cb(new Error('两次输入不一致'))) }]
}

onMounted(async () => {
  if (!localStorage.getItem('publicKey')) {
    const { data } = await $api.getPubPem()
    localStorage.setItem('publicKey', data)
  }
  const { data } = await $api.getProfile()
  original = data
  form.username = data.username
  form.email = data.email || ''
})

async function submit() {
  await formRef.value.validate()
  loading.value = true
  try {
    await $api.updatePwd({
      oldLoginName: original.username,
      oldPwd: RSAEncrypt(form.oldPwd),
      newLoginName: form.username,
      newPwd: RSAEncrypt(form.newPwd),
      newEmail: form.email
    })
    localStorage.removeItem('mustChangePassword')
    ElMessage.success('修改成功，请使用新密码重新登录')
    store.clearLoginInfo?.()
    router.replace('/login')
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.cp_wrap {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  background-color: var(--ops-canvas-bg);
  background-image:
    radial-gradient(at 20% 15%, rgba(37, 99, 235, 0.1) 0px, transparent 50%),
    radial-gradient(at 85% 85%, rgba(79, 70, 229, 0.08) 0px, transparent 50%);
}
.cp_card {
  width: min(440px, 100%);
  border-radius: var(--ops-radius-lg);
  border: 1px solid var(--ops-border);
  background: var(--ops-surface);
  box-shadow: var(--ops-shadow-md);
}
.cp_title { font-size: 19px; font-weight: 650; color: var(--el-text-color-primary); }
.cp_sub { margin-top: 6px; font-size: 13px; color: var(--el-text-color-secondary); line-height: 1.5; }
.cp_back { margin-top: 14px; text-align: center; }
.cp_notice { margin-top: 18px; font-size: 12px; color: var(--el-text-color-placeholder); }
</style>
