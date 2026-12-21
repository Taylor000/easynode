<template>
  <TabShell :tabs="tabs" />
</template>

<script setup>
import { markRaw } from 'vue'
import TabShell from './components/tab-shell.vue'
import OpsServers from './servers.vue'
import ServerConfig from '@views/server/index.vue'
import Credentials from '@views/credentials/index.vue'

// 服务器：总览（状态 / 指纹 / 批量 SSH / Komari）+ 连接配置（增删改、分组、导入）+ 凭据（可复用的密码 / 密钥）
const tabs = [
  { name: 'overview', label: '总览', component: markRaw(OpsServers) },
  { name: 'config', label: '连接配置', component: markRaw(ServerConfig), fill: true },
  { name: 'credentials', label: '凭据', component: markRaw(Credentials), fill: true }
]
</script>
