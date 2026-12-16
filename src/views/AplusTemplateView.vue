<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import {
  DEFAULT_APLUS_SETTINGS,
  fetchAplusSettings,
  saveAplusSettings,
  type AplusSettings
} from '@/api/settings'
import { DEFAULT_APLUS_TEMPLATE } from '@/constants/pricing'

const loading = ref(false)
const saving = ref(false)
const form = reactive<AplusSettings>({ ...DEFAULT_APLUS_SETTINGS })

const placeholderHint =
  '占位符：{{图片数量}} {{竞品品牌名}} {{竞品标题}} {{竞品五点描述}} {{竞品卖点补充}} {{A+设计说明}}'

async function load() {
  loading.value = true
  try {
    Object.assign(form, await fetchAplusSettings())
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : 'A+ 模板加载失败')
  } finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  try {
    await saveAplusSettings(form)
    ElMessage.success('A+ 指令模板已保存')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败')
  } finally {
    saving.value = false
  }
}

function restore() {
  form.template = DEFAULT_APLUS_TEMPLATE
}

onMounted(load)
</script>

<template>
  <div class="aplus-template-page">
    <el-card v-loading="loading" shadow="never">
      <template #header>
        <div class="card-head">
          <span>A+ 指令模板（管理员专属）</span>
          <div class="actions">
            <el-button link type="primary" @click="restore">恢复默认模板</el-button>
            <el-button type="primary" :loading="saving" @click="save">保存模板</el-button>
          </div>
        </div>
      </template>

      <el-input
        v-model="form.template"
        type="textarea"
        :rows="20"
        placeholder="输入 A+ 长图指令模板"
      />
      <div class="field-help">{{ placeholderHint }}</div>
    </el-card>
  </div>
</template>

<style lang="scss" scoped>
.aplus-template-page {
  min-height: 100%;
  background: #f4f6f9;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.field-help {
  margin-top: 8px;
  color: #909399;
  font-size: 12px;
}
</style>
