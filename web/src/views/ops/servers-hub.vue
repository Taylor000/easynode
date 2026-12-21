<template>
  <TabShell :tabs="tabs" />
</template>

<script setup>
import { markRaw } from 'vue'
import TabShell from './components/tab-shell.vue'
import OpsServers from './servers.vue'
import ServerConfig from '@views/server/index.vue'

// 服务器：总览（状态 / 指纹 / 批量 SSH / Komari）+ 连接配置（增删改、分组、导入）
const tabs = [
  { name: 'overview', label: '总览', component: markRaw(OpsServers) },
  { name: 'config', label: '连接配置', component: markRaw(ServerConfig), fill: true }
]
</script>
