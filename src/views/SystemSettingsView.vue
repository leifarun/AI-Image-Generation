<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import {
  DEFAULT_SYSTEM_SETTINGS,
  DEFAULT_APLUS_SETTINGS,
  fetchAplusSettings,
  fetchSystemSettings,
  saveAplusSettings,
  saveSystemSettings,
  type AplusSettings,
  type SystemSettings
} from '@/api/settings'
import { MARKETPLACE_OPTIONS, formatMarketplaceLabel } from '@/constants/marketplace'
import {
  APLUS_IMAGE_SIZES,
  DEFAULT_APLUS_TEMPLATE,
  IMAGE_MODEL_PRICES,
  getImageModelProviderLabel
} from '@/constants/pricing'

const loading = ref(false)
const saving = ref(false)
const form = reactive<SystemSettings>({ ...DEFAULT_SYSTEM_SETTINGS })
const aplusLoading = ref(false)
const aplusSaving = ref(false)
const aplusForm = reactive<AplusSettings>({ ...DEFAULT_APLUS_SETTINGS })
const route = useRoute()

const modelOptions = computed(() =>
  IMAGE_MODEL_PRICES.map((item) => ({
    value: item.modelId,
    label: `${item.label} · ${getImageModelProviderLabel(item)}`
  }))
)

const aplusModelOptions = computed(() =>
  IMAGE_MODEL_PRICES.filter((item) => item.provider === 'gemini').map((item) => ({
    value: item.modelId,
    label: item.label
  }))
)

const aplusImageSizeOptions = APLUS_IMAGE_SIZES.map((size) => ({
  value: size,
  label: `${size}${size === '1K' ? '（更快，细节少）' : size === '2K' ? '（均衡）' : '（更清晰，生成更慢）'}`
}))

const aplusPlaceholderHint =
  '占位符：{{图片数量}} {{竞品品牌名}} {{竞品标题}} {{竞品五点描述}} {{竞品卖点补充}} {{A+设计说明}}'

const pageHeading = computed(() => {
  if (route.name === 'aplus-template-settings') return 'A+ 长图模板（管理员专属）'
  if (route.name === 'system-settings-aplus') return 'A+ 配置（管理员专属）'
  return '图片配置（管理员专属）'
})

const outputFormatOptions = [
  { value: 'jpeg', label: 'JPEG（.jpg）' },
  { value: 'png', label: 'PNG（.png）' }
]

async function load() {
  loading.value = true
  try {
    Object.assign(form, await fetchSystemSettings())
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '系统设置加载失败')
  } finally {
    loading.value = false
  }
}

async function handleSave() {
  if (!form.default_image_model.trim()) {
    ElMessage.warning('请选择图片模型')
    return
  }

  saving.value = true
  try {
    await saveSystemSettings(form)
    ElMessage.success('系统设置已保存，新提交的任务会使用最新配置')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存失败')
  } finally {
    saving.value = false
  }
}

async function loadAplus() {
  aplusLoading.value = true
  try {
    Object.assign(aplusForm, await fetchAplusSettings())
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'A+ 配置加载失败')
  } finally {
    aplusLoading.value = false
  }
}

async function handleSaveAplus() {
  if (!aplusForm.default_model.trim()) {
    ElMessage.warning('请选择 A+ 默认模型')
    return
  }
  aplusSaving.value = true
  try {
    await saveAplusSettings(aplusForm)
    ElMessage.success('A+ 配置已保存')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存失败')
  } finally {
    aplusSaving.value = false
  }
}

function restoreAplusTemplate() {
  aplusForm.template = DEFAULT_APLUS_TEMPLATE
}

onMounted(() => {
  void load()
  void loadAplus()
  void nextTick(() => {
    if (route.name !== 'system-settings-aplus' && route.name !== 'aplus-template-settings') return
    const targetId =
      route.name === 'aplus-template-settings'
        ? 'aplus-template-item'
        : 'aplus-settings-card'
    document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
})
</script>

<template>
  <div class="settings-page" v-loading="loading">
    <el-card shadow="never">
      <template #header>
        <div class="card-head">
          <span>{{ pageHeading }}</span>
          <el-button type="primary" :loading="saving" @click="handleSave">保存设置</el-button>
        </div>
      </template>

      <el-form :model="form" label-width="190px" class="settings-form">
        <el-divider content-position="left">运行控制</el-divider>

        <el-form-item label="同时生成任务数上限">
          <el-input-number v-model="form.max_concurrent_tasks" :min="1" :max="10" />
          <span class="form-tip">建议先保持 2，确认模型供应商限流后再调高</span>
        </el-form-item>

        <el-form-item label="自动删除数据时间" class="form-span-2">
          <div class="inline-control">
            <span>提交时间超过</span>
            <el-input-number v-model="form.auto_delete_days" :min="1" :max="3650" />
            <span>天后，每天凌晨 00:00 自动从数据库删除</span>
          </div>
          <div class="field-help">
            按上海时间每天 00:00 执行。删除任务时会同步删除该任务的结果图数据库记录，实际存储桶文件暂不处理。
          </div>
        </el-form-item>

        <el-form-item label="默认图片模型" class="form-span-2">
          <el-select
            v-model="form.default_image_model"
            filterable
            default-first-option
            class="model-select"
            placeholder="选择图片生成模型"
          >
            <el-option
              v-for="item in modelOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
          <div class="field-help">
            支持豆包和 4SAPI 图片模型。任务提交时会保存模型快照，保存后无需重新部署云端函数。
          </div>
          <div class="model-pricing">
            <div class="model-pricing-title">站内可选模型收费标准（元/张）</div>
            <div class="price-row price-head">
              <span>模型名称</span>
              <span>供应商</span>
              <span>计费方式</span>
              <span>价格</span>
              <span>说明</span>
            </div>
            <div
              v-for="item in IMAGE_MODEL_PRICES"
              :key="item.modelId"
              class="price-row"
            >
              <span>{{ item.label }}</span>
              <span>{{ getImageModelProviderLabel(item) }}</span>
              <span>{{ item.billingMode === 'per_call' ? '按次' : '输入+输出' }}</span>
              <span>
                {{ item.billingMode === 'per_call'
                  ? `¥${item.outputPrice.toFixed(2)}/次`
                  : `输入 ¥${item.inputPrice.toFixed(2)} / 输出 ¥${item.outputPrice.toFixed(2)}` }}
              </span>
              <span>
                {{ item.billingMode === 'per_call'
                  ? '固定单次价格'
                  : item.inputFirstFree ? '首张输入图免费' : '' }}
              </span>
            </div>
            <div class="pricing-note">
              豆包按输入图和输出图计费；4SAPI 模型按次计费。Gemini C 系列按 4SAPI 当前实际人民币单次价格计费。
              Gemini 图片固定按 2K 生成，系统会先保存原图，再尝试缩放到设置的输出尺寸。
            </div>
          </div>
        </el-form-item>

        <el-form-item label="输出图片分辨率">
          <div class="inline-control">
            <el-input-number v-model="form.output_width" :min="512" :max="4096" :step="64" />
            <span>×</span>
            <el-input-number v-model="form.output_height" :min="512" :max="4096" :step="64" />
            <span>px</span>
          </div>
        </el-form-item>

        <el-form-item label="输出图片格式">
          <el-select v-model="form.output_format" class="compact-select">
            <el-option
              v-for="item in outputFormatOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>

        <el-form-item label="单张结果最大体积">
          <el-input-number v-model="form.output_max_mb" :min="1" :max="10" :step="0.5" />
          <span class="form-tip">MB。JPEG 会按质量自动压缩到该大小以内。</span>
        </el-form-item>

        <el-divider content-position="left">竞品参考图压缩</el-divider>

        <el-form-item label="参考图最长边">
          <el-input-number
            v-model="form.reference_max_edge"
            :min="256"
            :max="2048"
            :step="64"
          />
          <span class="form-tip">px。超过该尺寸的图片会等比缩小。</span>
        </el-form-item>

        <el-form-item label="参考图 JPEG 质量">
          <el-input-number
            v-model="form.reference_jpeg_quality"
            :min="50"
            :max="95"
            :step="1"
          />
          <span class="form-tip">建议 85～90。用于非 JPEG 转换；Amazon JPEG 使用对应尺寸的 CDN 缩略图。</span>
        </el-form-item>

        <el-form-item label="参考图总大小上限">
          <el-input-number
            v-model="form.reference_max_total_mb"
            :min="1"
            :max="32"
            :step="1"
          />
          <span class="form-tip">MB。压缩并转换 Base64 前的总大小。</span>
        </el-form-item>

        <el-form-item label="最大抓取竞品图片数量">
          <el-input-number
            v-model="form.max_competitor_images"
            :min="1"
            :max="10"
            :step="1"
          />
          <span class="form-tip">张。自动抓取最多保存前 N 张，手动维护竞品图片也使用该上限。</span>
        </el-form-item>

        <el-form-item label="发送给模型的参考图数量">
          <el-input-number
            v-model="form.reference_image_limit"
            :min="1"
            :max="10"
            :step="1"
          />
          <span class="form-tip">张。包含竞品图和纠正图；有纠正图时，竞品图最多占用剩余 N-1 张。</span>
        </el-form-item>

        <el-divider content-position="left">站点</el-divider>

        <el-form-item label="支持的亚马逊站点" class="form-span-2">
          <el-select
            v-model="form.marketplaces"
            multiple
            filterable
            default-first-option
            class="marketplace-select"
            placeholder="选择支持的站点"
          >
            <el-option
              v-for="item in MARKETPLACE_OPTIONS"
              :key="item.code"
              :label="formatMarketplaceLabel(item.code)"
              :value="item.code"
            />
          </el-select>
        </el-form-item>
      </el-form>

      <div class="sync-tip">
        保存后，任务处理器会在下一次任务时读取最新配置，无需重新部署云端函数。
      </div>
    </el-card>

    <el-card id="aplus-settings-card" v-loading="aplusLoading" shadow="never">
      <template #header>
        <div class="card-head">
          <span>A+ 全宽长图配置（管理员专属）</span>
          <el-button type="primary" :loading="aplusSaving" @click="handleSaveAplus">保存 A+ 配置</el-button>
        </div>
      </template>

      <el-form :model="aplusForm" label-width="150px" class="settings-form">
        <el-form-item label="A+ 默认模型">
          <el-select
            v-model="aplusForm.default_model"
            filterable
            default-first-option
            class="model-select"
            placeholder="选择 Gemini 模型"
          >
            <el-option
              v-for="item in aplusModelOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
          <div class="field-help">
            A+ 长图目前只支持 Gemini 模型；任务生成页仍可逐任务覆盖默认模型。
          </div>
        </el-form-item>

        <el-form-item label="长图输出档位">
          <el-select v-model="aplusForm.image_size" class="compact-select">
            <el-option
              v-for="item in aplusImageSizeOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
          <div class="field-help">
            长图先按所选档位生成，再在云端归一化到 1464×3600 并切成 6 段，每段 1464×600。
          </div>
        </el-form-item>

        <el-form-item id="aplus-template-item" label="A+ 长图模板" class="form-span-2">
          <div class="template-box">
            <el-input
              v-model="aplusForm.template"
              type="textarea"
              :rows="14"
              placeholder="输入 A+ 长图指令模板"
            />
            <el-button link type="primary" @click="restoreAplusTemplate">恢复默认模板</el-button>
          </div>
          <div class="field-help">
            {{ aplusPlaceholderHint }}
          </div>
        </el-form-item>
      </el-form>
    </el-card>

  </div>
</template>

<style lang="scss" scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: none;
}

.settings-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 28px;
  align-items: start;
}

.settings-form :deep(.el-divider) {
  grid-column: 1 / -1;
  margin: 8px 0 18px;
}

.form-span-2 {
  grid-column: 1 / -1;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.form-tip {
  margin-left: 10px;
  font-size: 12px;
  color: #909399;
}

.field-help {
  width: 100%;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
  color: #909399;
}

.model-pricing {
  width: 100%;
  margin-top: 10px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  overflow: hidden;
}

.model-pricing-title {
  padding: 8px 12px;
  font-size: 13px;
  font-weight: 600;
  color: #303133;
  background: #f5f7fa;
}

.price-row {
  display: grid;
  grid-template-columns: 1.25fr 0.7fr 0.8fr 1.2fr 1.1fr;
  gap: 8px;
  padding: 7px 12px;
  font-size: 13px;
  color: #606266;
  border-top: 1px solid #ebeef5;
}

.price-head {
  color: #909399;
  font-size: 12px;
  background: #fafafa;
}

.pricing-note {
  padding: 7px 12px;
  font-size: 12px;
  line-height: 1.5;
  color: #909399;
  border-top: 1px solid #ebeef5;
}

.model-select {
  width: min(520px, 100%);
}

.compact-select {
  width: 180px;
}

.inline-control {
  display: flex;
  align-items: center;
  gap: 8px;
}

.marketplace-select {
  width: min(650px, 100%);
}

.template-box {
  width: min(860px, 100%);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.sync-tip {
  margin-top: 8px;
  font-size: 12px;
  color: #67a23a;
}

@media (max-width: 1100px) {
  .settings-form {
    display: block;
  }

  :deep(.el-form-item__label) {
    width: 100% !important;
    text-align: left;
  }

  .price-row {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
