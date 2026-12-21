<template>
  <el-dialog
    :model-value="modelValue"
    :title="title"
    width="min(720px, 96vw)"
    append-to-body
    @update:model-value="v => emit('update:modelValue', v)"
  >
    <div class="br_summary">
      <span class="br_chip ok">成功 {{ okCount }}</span>
      <span v-if="failCount" class="br_chip bad">未成功 {{ failCount }}</span>
      <span class="br_text">{{ summary }}</span>
    </div>
    <el-radio-group v-if="failCount && okCount" v-model="filter" size="small" style="margin-bottom: 8px">
      <el-radio-button value="all">全部 {{ rows.length }}</el-radio-button>
      <el-radio-button value="ok">成功 {{ okCount }}</el-radio-button>
      <el-radio-button value="bad">未成功 {{ failCount }}</el-radio-button>
    </el-radio-group>
    <el-table :data="shown" size="small" max-height="420" empty-text="没有记录">
      <el-table-column label="服务器" min-width="150" show-overflow-tooltip>
        <template #default="{ row }">{{ row.name || '--' }}</template>
      </el-table-column>
      <el-table-column label="地址" min-width="150" show-overflow-tooltip>
        <template #default="{ row }"><span class="br_mono">{{ row.host ? `${ row.host }${ row.port ? ':' + row.port : '' }` : '--' }}</span></template>
      </el-table-column>
      <el-table-column label="结果" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="row.ok ? 'success' : row.status === 'duplicate' ? 'warning' : 'danger'">
            {{ row.ok ? '成功' : row.status === 'duplicate' ? '已跳过' : '失败' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="说明" min-width="200" show-overflow-tooltip>
        <template #default="{ row }">{{ row.msg }}</template>
      </el-table-column>
    </el-table>
    <template #footer>
      <slot name="footer" />
      <el-button type="primary" @click="emit('update:modelValue', false)">知道了</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
// 批量操作结果：逐台列出成功 / 跳过 / 失败及原因
import { ref, computed, watch } from 'vue'
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  title: { type: String, default: '批量操作结果' },
  summary: { type: String, default: '' },
  rows: { type: Array, default: () => [] }
})
const emit = defineEmits(['update:modelValue'])
const filter = ref('all')
const okCount = computed(() => props.rows.filter(r => r.ok).length)
const failCount = computed(() => props.rows.length - okCount.value)
const shown = computed(() => (filter.value === 'all' ? props.rows : props.rows.filter(r => (filter.value === 'ok' ? r.ok : !r.ok))))
watch(() => props.modelValue, (v) => { if (v) filter.value = failCount.value ? 'bad' : 'all' })
</script>

<style scoped>
.br_summary { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.br_chip { font-size: 12px; padding: 2px 10px; border-radius: 10px; }
.br_chip.ok { background: var(--el-color-success-light-8); color: var(--el-color-success); }
.br_chip.bad { background: var(--el-color-danger-light-8); color: var(--el-color-danger); }
.br_text { color: var(--el-text-color-secondary); font-size: 13px; }
.br_mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
</style>
