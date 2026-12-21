<template>
  <div class="page_header">
    <div class="ph_text">
      <div class="ph_crumb" v-if="crumb">{{ crumb }}</div>
      <h2>{{ title }}</h2>
      <p v-if="desc">{{ desc }}</p>
    </div>
    <div class="ph_actions"><slot /></div>
  </div>
</template>

<script setup>
defineProps({ title: { type: String, required: true }, desc: { type: String, default: '' }, crumb: { type: String, default: '' } })
</script>

<style scoped>
.page_header { line-height: 1.4; display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
.ph_crumb { font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: 2px; }
h2 { margin: 2px 0 0; font-size: 20px; font-weight: 600; color: var(--el-text-color-primary); }
p { margin: 6px 0 0; font-size: 13px; color: var(--el-text-color-secondary); }
.ph_actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
</style>
