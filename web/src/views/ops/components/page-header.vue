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
.page_header {
  line-height: 1.4;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 12px 16px;
  flex-wrap: wrap;
  padding-bottom: 14px;
  margin-bottom: 18px;
  border-bottom: 1px solid var(--ops-border-subtle);
}
.ph_crumb {
  font-size: 12px;
  font-weight: 500;
  color: var(--el-color-primary);
  margin-bottom: 3px;
  letter-spacing: 0.02em;
}
h2 {
  margin: 0;
  font-size: 21px;
  font-weight: 650;
  letter-spacing: -0.015em;
  color: var(--el-text-color-primary);
}
p {
  margin: 5px 0 0;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.ph_actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
</style>
