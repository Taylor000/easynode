<template>
  <div class="login_container">
    <div class="login_box">
      <div class="login_brand">
        <div class="login_logo">SO</div>
        <h2>Server Ops Center</h2>
        <div class="ops_sub">多服务器集中运维工作台 · EasyNode {{ version }}</div>
      </div>
      <div v-if="notKey">
        <el-alert title="Error: 用于加密的公钥获取失败，请尝试重新启动或部署服务" type="error" show-icon />
      </div>
      <div v-else>
        <el-form
          ref="loginFormRefs"
          :model="loginForm"
          :rules="rules"
          :hide-required-asterisk="true"
          :show-message="false"
          label-suffix="："
          label-width="90px"
          label-position="top"
        >
          <el-form-item prop="loginName" label="用户名">
            <el-input
              v-model.trim="loginForm.loginName"
              type="text"
              placeholder=""
              autocomplete="off"
              :trigger-on-focus="false"
              clearable
              autofocus
            />
          </el-form-item>
          <el-form-item prop="pwd" label="密码">
            <el-input
              v-model.trim="loginForm.pwd"
              type="password"
              placeholder=""
              autocomplete="off"
              :trigger-on-focus="false"
              clearable
              show-password
              @keyup.enter="handleLogin"
            />
          </el-form-item>
          <el-form-item v-show="false" prop="pwd" label="密码">
            <el-input v-model.trim="loginForm.pwd" />
          </el-form-item>
          <el-form-item prop="mfa2Token" label="两步验证码">
            <el-input
              v-model="loginForm.mfa2Token"
              type="text"
              placeholder="TOTP 应用上的 6 位数字（未启用可留空）"
              autocomplete="off"
              :trigger-on-focus="false"
              clearable
              autofocus
              @keyup.enter="handleLogin"
            />
          </el-form-item>
        </el-form>
      </div>
      <div class="footer_btns">
        <el-button
          type="primary"
          class="login_btn"
          :loading="loading"
          @click="handleLogin"
        >
          登录
        </el-button>
      </div>
    </div>
    <Warn />
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, getCurrentInstance } from 'vue'
import { RSAEncrypt } from '@utils/index.js'
import Warn from './warn.vue'
import { version } from '../../../package.json'

const { proxy: { $store, $api, $message, $router, $messageBox } } = getCurrentInstance()

const expireEnum = reactive({
  THREE_DAY: 'three_day',
  SEVEN_DAY: 'seven_day',
  THIRTY_DAY: 'thirty_day'
})
const expireTime = ref(expireEnum.THREE_DAY)
const loginFormRefs = ref(null)
const notKey = ref(false)
const loading = ref(false)
const isHttps = location.protocol.includes('https')
const notHttpsTips = localStorage.getItem('notHttpsTips') === 'true'
const loginForm = reactive({
  loginName: '',
  pwd: '',
  mfa2Token: ''
})
const rules = reactive({
  loginName: { required: true, message: '需输入用户名', trigger: 'change' },
  pwd: { required: true, message: '需输入密码', trigger: 'change' },
  mfa2Token: { required: false, message: '需输入MFA2验证码', trigger: 'change' }
})

const handleLogin = () => {
  loginFormRefs.value.validate().then(async () => {
    const { loginName, pwd, mfa2Token } = loginForm
    let jwtExpires = '3d'
    switch (expireTime.value) {
      case expireEnum.THREE_DAY:
        jwtExpires = '3d'
        break
      case expireEnum.SEVEN_DAY:
        jwtExpires = '7d'
        break
      case expireEnum.THIRTY_DAY:
        jwtExpires = '30d'
        break
    }
    const ciphertext = RSAEncrypt(pwd)
    if (ciphertext === -1) return $message.error({ message: '公钥加载失败', center: true })
    loading.value = true
    try {
      let { data, msg } = await $api.login({ loginName, ciphertext, jwtExpires, mfa2Token })
      const { token, deviceId } = data
      $store.setJwtToken(token)
      $store.setUser(loginName, deviceId)
      $message.success({ message: msg || 'success', center: true })
      if (data.mustChangePassword) {
        localStorage.setItem('mustChangePassword', '1')
        return $router.push('/change-password')
      }
      localStorage.removeItem('mustChangePassword')
      if (isHttps) return $router.push('/')
      if (notHttpsTips) return $router.push('/')
      $messageBox.confirm(
        'http协议下存在数据劫持风险，外网使用请配置https协议',
        '安全提示',
        {
          confirmButtonText: '我知道了',
          cancelButtonText: '不再提示',
          type: 'warning',
          showCancelButton: true,
          cancelButtonClass: 'el-button--info',
          confirmButtonClass: 'el-button--warning'
        }
      )
        .catch(() => {
          localStorage.setItem('notHttpsTips', 'true')
        })
        .finally(async () => {
          $router.push('/')
        })
    } finally {
      loading.value = false
    }
  })
}

onMounted(async () => {
  const { data } = await $api.getPubPem()
  if (!data) {
    notKey.value = true
    return
  }
  localStorage.setItem('publicKey', data)
  $store.removeLoginInfo()
})
</script>

<style lang="scss" scoped>
.login_container {
  min-height: 100vh;
  width: 100vw;
  overflow-y: auto;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 24px 16px;
  background-color: var(--ops-canvas-bg);
  background-image:
    radial-gradient(at 20% 15%, rgba(37, 99, 235, 0.1) 0px, transparent 50%),
    radial-gradient(at 85% 85%, rgba(79, 70, 229, 0.08) 0px, transparent 50%);

  .login_box {
    width: min(420px, 100%);
    padding: 32px 30px 28px;
    border-radius: var(--ops-radius-lg);
    border: 1px solid var(--ops-border);
    background-color: var(--ops-surface);
    box-shadow: var(--ops-shadow-md);

    .login_brand {
      display: flex;
      flex-direction: column;
      align-items: center;
      margin-bottom: 24px;
      text-align: center;
    }

    .login_logo {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 16px;
      letter-spacing: 0.04em;
      color: #fff;
      background: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%);
      box-shadow: 0 4px 12px rgba(37, 99, 235, 0.3);
      margin-bottom: 14px;
    }

    h2 {
      margin: 0;
      font-size: 21px;
      font-weight: 650;
      letter-spacing: -0.015em;
      color: var(--el-text-color-primary);
    }

    .ops_sub {
      margin-top: 6px;
      font-size: 12.5px;
      color: var(--el-text-color-secondary);
    }

    :deep(.el-form-item__label) {
      font-weight: 500;
      font-size: 13px;
      color: var(--el-text-color-regular);
    }

    :deep(.el-input__wrapper) {
      min-height: 40px;
      border-radius: var(--ops-radius-sm);
    }

    .footer_btns {
      margin-top: 20px;
      display: flex;
      justify-content: center;
      align-items: center;

      .login_btn {
        width: 100%;
        height: 40px;
        font-size: 14px;
        font-weight: 600;
        border-radius: var(--ops-radius-sm);
      }
    }
  }
}

.login-indate {
  width: 100%;
  justify-content: flex-start;
  column-gap: 28px;
}
</style>
