<template>
  <TabShell :tabs="tabs" />
</template>

<script setup>
import { markRaw } from 'vue'
import TabShell from './components/tab-shell.vue'
import OpsTemplates from './templates.vue'
import TerminalScripts from '@views/scripts/index.vue'

// 脚本与模板：操作模板（快捷操作 / 任务中心使用）+ 终端脚本（在终端中一键发送的命令）
const tabs = [
  { name: 'templates', label: '操作模板', component: markRaw(OpsTemplates) },
  { name: 'scripts', label: '终端脚本', component: markRaw(TerminalScripts), fill: true }
]
</script>
