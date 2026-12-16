<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import type { UploadRequestOptions } from 'element-plus'
import StatusTag from '@/components/StatusTag.vue'
import {
  fetchTaskDetail,
  saveAplusReferenceImage,
  startAplusGeneration,
  uploadReferenceImage,
  resolveTaskResultUrls,
  type TaskResultRow
} from '@/api/tasks'
import { IMAGE_MODEL_PRICES } from '@/constants/pricing'
import { aplusProjectStatus } from '@/utils/projectStatus'

type TaskDetail = Awaited<ReturnType<typeof fetchTaskDetail>>

const route = useRoute()
const router = useRouter()
const task = ref<TaskDetail | null>(null)
const loading = ref(false)
const generating = ref(false)
const model = ref('')
const note = ref('')
const referenceImage = ref('')
const referenceImageUrl = ref('')
const aplusUrls = ref<Record<string, string>>({})
const masterUrl = ref('')
const masterThumbUrl = ref('')
let pollTimer: ReturnType<typeof setTimeout> | null = null

const geminiModels = IMAGE_MODEL_PRICES.filter((item) => item.provider === 'gemini').map(
  (item) => ({ value: item.modelId, label: item.label })
)

const aplusStatus = computed(() => (task.value ? aplusProjectStatus(task.value) : 'pending_dev'))

const aplusResults = computed<TaskResultRow[]>(() =>
  (task.value?.results ?? [])
    .filter((item) => item.asset_type === 'aplus')
    .sort((a, b) => (a.asset_index ?? 0) - (b.asset_index ?? 0))
)

const previewList = computed(() =>
  aplusResults.value.map((item) => aplusUrls.value[item.id] ?? '').filter(Boolean)
)

async function loadTask() {
  loading.value = true
  try {
    const detail = await fetchTaskDetail(String(route.params.id ?? ''))
    task.value = detail
    if (detail.aplus_model) model.value = detail.aplus_model
    note.value = detail.aplus_note ?? ''
    referenceImage.value = detail.aplus_reference_image ?? ''

    const items = (detail.results ?? []).filter((item) => item.asset_type === 'aplus')
    const paths = items.map((item) => item.thumbnail_path || item.image_path || '')
    const urls = await resolveTaskResultUrls(paths)
    aplusUrls.value = Object.fromEntries(
      items.map((item, index) => [item.id, urls[index] ?? paths[index] ?? ''])
    )

    const masterPaths = [
      detail.aplus_master_thumbnail_path || '',
      detail.aplus_master_path || ''
    ]
    const masterResolved = await resolveTaskResultUrls(masterPaths)
    masterThumbUrl.value = masterResolved[0] ?? ''
    masterUrl.value = masterResolved[1] ?? ''
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '详情加载失败')
  } finally {
    loading.value = false
  }
}

async function uploadCorrection(options: UploadRequestOptions) {
  try {
    const url = await uploadReferenceImage(options.file as File)
    await saveAplusReferenceImage(String(route.params.id ?? ''), url)
    referenceImage.value = url
    ElMessage.success('纠正参考图已保存')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '上传失败')
  }
}

async function applyReferenceUrl() {
  try {
    await saveAplusReferenceImage(String(route.params.id ?? ''), referenceImageUrl.value)
    referenceImage.value = referenceImageUrl.value.trim()
    ElMessage.success('纠正参考图已保存')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败')
  }
}

async function removeReference() {
  try {
    await saveAplusReferenceImage(String(route.params.id ?? ''), '')
    referenceImage.value = ''
    referenceImageUrl.value = ''
    ElMessage.success('已移除纠正参考图')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '移除失败')
  }
}

async function generate() {
  if (!task.value) return
  if (model.value && !geminiModels.some((item) => item.value === model.value)) {
    ElMessage.error('A+ 长图目前只支持 Gemini 模型')
    return
  }
  generating.value = true
  try {
    await startAplusGeneration(task.value.id, model.value, note.value)
    ElMessage.success('已提交 A+ 生成，约 1-2 分钟后完成')
    schedulePoll()
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '提交失败')
  } finally {
    generating.value = false
  }
}

function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = setTimeout(async () => {
    await loadTask()
    const status = task.value?.aplus_status
    if (status === 'queued' || status === 'generating') schedulePoll()
  }, 6000)
}

onMounted(loadTask)

onBeforeUnmount(() => {
  if (pollTimer) clearTimeout(pollTimer)
})
</script>

<template>
  <div v-loading="loading" class="asset-detail-page">
    <div class="detail-toolbar">
      <el-button size="small" @click="router.push(`/products/${route.params.id}`)">
        返回产品详情
      </el-button>
      <span class="detail-title">A+任务</span>
    </div>

    <el-card v-if="task" shadow="never" class="section-card">
      <template #header><span class="section-title">A+ 长图配置</span></template>
      <div class="aplus-config">
        <div class="config-row">
          <span class="config-label">Ai 模型</span>
          <el-select v-model="model" size="small" style="width: 260px">
            <el-option value="" label="跟随系统默认（推荐）" />
            <el-option
              v-for="item in geminiModels"
              :key="item.value"
              :value="item.value"
              :label="item.label"
            />
          </el-select>
        </div>
        <div class="config-row">
          <span class="config-label">自定义要求</span>
          <el-input v-model="note" type="textarea" :rows="3" placeholder="例如：突出防水、轻量，按 6 段无缝衔接排版" />
        </div>
        <div class="config-row">
          <span class="config-label">纠正参考图</span>
          <div class="reference-box">
            <div v-if="referenceImage" class="reference-preview">
              <el-image :src="referenceImage" fit="contain" class="reference-thumb" />
              <el-button link type="danger" @click="removeReference">移除</el-button>
            </div>
            <div v-else class="reference-actions">
              <el-upload
                :show-file-list="false"
                :auto-upload="true"
                accept="image/*"
                :http-request="uploadCorrection"
              >
                <el-button size="small">本地上传</el-button>
              </el-upload>
              <el-input v-model="referenceImageUrl" placeholder="或粘贴图片 URL" size="small" style="width: 280px" />
              <el-button size="small" @click="applyReferenceUrl">保存 URL</el-button>
            </div>
          </div>
        </div>
        <div class="config-row config-row--actions">
          <span class="config-label">当前状态</span>
          <StatusTag :status="aplusStatus" />
          <el-button type="primary" size="small" :loading="generating" @click="generate">
            生成 / 重做
          </el-button>
        </div>
        <div v-if="task.aplus_error_message" class="aplus-error">
          失败原因：{{ task.aplus_error_message }}
        </div>
      </div>
    </el-card>

    <el-card shadow="never" class="section-card">
      <template #header><span class="section-title">生成结果明细</span></template>
      <div class="master-section">
        <span class="section-subtitle">未分割完整长图</span>
        <el-image
          v-if="masterThumbUrl"
          :src="masterThumbUrl"
          :preview-src-list="masterUrl ? [masterUrl] : []"
          preview-teleported
          fit="contain"
          class="master-thumb"
        />
        <div v-else class="master-thumb master-empty">暂无完整长图</div>
      </div>

      <div v-if="aplusResults.length" class="aplus-slices">
        <div v-for="(item, index) in aplusResults" :key="item.id" class="aplus-slice">
          <span class="slice-label">第 {{ index + 1 }} 段 · 1464×600</span>
          <el-image
            v-if="aplusUrls[item.id]"
            :src="aplusUrls[item.id]"
            :preview-src-list="previewList"
            :initial-index="index"
            fit="contain"
            preview-teleported
            class="slice-image"
          />
          <div v-else class="slice-image slice-empty">无图</div>
        </div>
      </div>
      <el-empty v-else description="暂无 A+ 生成结果" :image-size="80" />
    </el-card>
  </div>
</template>

<style lang="scss" scoped>
.asset-detail-page {
  min-height: 100%;
  padding: 0 0 16px;
  background: #f4f6f9;
}

.detail-toolbar {
  height: 48px;
  margin: 0 0 10px;
  padding: 7px 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  border-bottom: 1px solid #e4e7ed;
  background: #fff;
}

.detail-title {
  color: #303133;
  font-size: 14px;
  font-weight: 600;
}

.section-card {
  margin-bottom: 10px;
  border-radius: 4px;
}

.section-title {
  color: #303133;
  font-size: 13px;
  font-weight: 600;
}

.section-subtitle {
  display: block;
  margin-bottom: 8px;
  color: #606266;
  font-size: 12px;
}

.aplus-config {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.config-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.config-label {
  width: 110px;
  flex: 0 0 110px;
  padding-top: 4px;
  color: #606266;
  font-size: 12px;
}

.config-row--actions {
  align-items: center;
}

.reference-box,
.reference-preview,
.reference-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.reference-thumb {
  width: 72px;
  height: 72px;
  border: 1px solid #e4e7ed;
  border-radius: 4px;
  background: #fff;
}

.aplus-error {
  color: #f56c6c;
  font-size: 12px;
}

.master-section {
  margin-bottom: 16px;
}

.master-thumb {
  width: 100%;
  max-width: 760px;
  min-height: 120px;
  border: 1px solid #e4e7ed;
  border-radius: 4px;
  background: #fff;
}

.master-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #b1b3b8;
}

.aplus-slices {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.aplus-slice {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.slice-label {
  color: #909399;
  font-size: 11px;
}

.slice-image {
  width: 100%;
  max-width: 900px;
  min-height: 120px;
  border: 1px solid #e4e7ed;
  border-radius: 4px;
  background: #fff;
}

.slice-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #b1b3b8;
}
</style>
