<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import {
  DEFAULT_APLUS_SETTINGS,
  fetchAplusSettings,
  saveAplusSettings,
  type AplusSettings
} from '@/api/settings'
import { APLUS_IMAGE_SIZES, IMAGE_MODEL_PRICES } from '@/constants/pricing'

const loading = ref(false)
const saving = ref(false)
const form = reactive<AplusSettings>({ ...DEFAULT_APLUS_SETTINGS })

const modelOptions = computed(() =>
  IMAGE_MODEL_PRICES.filter((item) => item.provider === 'gemini').map((item) => ({
    value: item.modelId,
    label: item.label
  }))
)

const sizeOptions = APLUS_IMAGE_SIZES.map((size) => ({
  value: size,
  label:
    size === '1K'
      ? '1K（更快，细节少）'
      : size === '2K'
        ? '2K（均衡，默认）'
        : '4K（更清晰，生成更慢）'
}))

async function load() {
  loading.value = true
  try {
    Object.assign(form, await fetchAplusSettings())
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : 'A+ 配置加载失败')
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!form.default_model.trim()) {
    ElMessage.warning('请选择 A+ 默认模型')
    return
  }
  saving.value = true
  try {
    await saveAplusSettings(form)
    ElMessage.success('A+ 配置已保存')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败')
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="aplus-settings-page">
    <el-card v-loading="loading" shadow="never">
      <template #header>
        <div class="card-head">
          <span>A+ 配置（管理员专属）</span>
          <el-button type="primary" :loading="saving" @click="save">保存配置</el-button>
        </div>
      </template>

      <el-form :model="form" label-width="150px">
        <el-form-item label="A+ 默认模型">
          <el-select v-model="form.default_model" filterable style="width: 360px">
            <el-option
              v-for="item in modelOptions"
              :key="item.value"
              :value="item.value"
              :label="item.label"
            />
          </el-select>
          <div class="field-help">A+ 长图目前只支持 Gemini 模型；任务页仍可逐任务覆盖。</div>
        </el-form-item>

        <el-form-item label="长图输出档位">
          <el-select v-model="form.image_size" style="width: 240px">
            <el-option
              v-for="item in sizeOptions"
              :key="item.value"
              :value="item.value"
              :label="item.label"
            />
          </el-select>
          <div class="field-help">
            长图按所选档位生成后，再按 Gemini 实际输出高度等分为 6 段，每段精确缩放为 1464×600。
          </div>
        </el-form-item>
      </el-form>
    </el-card>
  </div>
</template>

<style lang="scss" scoped>
.aplus-settings-page {
  min-height: 100%;
  background: #f4f6f9;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.field-help {
  width: 100%;
  margin-top: 4px;
  color: #909399;
  font-size: 12px;
  line-height: 1.6;
}
</style>
