<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import type { UploadRequestOptions } from 'element-plus'
import { ArrowDown, ArrowRight } from '@element-plus/icons-vue'
import JSZip from 'jszip'
import StatusTag from '@/components/StatusTag.vue'
import {
  fetchTaskDetail,
  saveAplusReferenceImage,
  startAplusGeneration,
  uploadReferenceImage,
  resolveTaskResultUrls,
  type TaskResultRow
} from '@/api/tasks'
import { formatMarketplaceLabel } from '@/constants/marketplace'
import { IMAGE_MODEL_PRICES, formatDoubaoModelLabel, formatMoney } from '@/constants/pricing'
import { formatDateTime } from '@/utils/datetime'
import { aplusProjectStatus, productOverallStatus, productProgress } from '@/utils/projectStatus'
import { avgText, firstGenerationText, firstQueueText } from '@/utils/taskRow'
import { stitchImagesVertically } from '@/utils/imageStitch'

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
const aplusFullUrls = ref<Record<string, string>>({})
const masterUrl = ref('')
const masterThumbUrl = ref('')
const productPanelOpen = ref(false)
let pollTimer: ReturnType<typeof setTimeout> | null = null

const geminiModels = IMAGE_MODEL_PRICES.filter((item) => item.provider === 'gemini').map(
  (item) => ({ value: item.modelId, label: item.label })
)

const aplusStatus = computed(() => (task.value ? aplusProjectStatus(task.value) : 'pending_dev'))
const overallStatus = computed(() => (task.value ? productOverallStatus(task.value) : 'waiting'))
const overallProgress = computed(() => {
  if (!task.value) return { done: 0, total: 0 }
  return productProgress(task.value)
})
const aplusModelLabel = computed(() =>
  task.value?.aplus_model ? formatDoubaoModelLabel(task.value.aplus_model) : '跟随系统默认'
)

const aplusResults = computed<TaskResultRow[]>(() =>
  (task.value?.results ?? [])
    .filter((item) => item.asset_type === 'aplus')
    .sort((a, b) => (a.asset_index ?? 0) - (b.asset_index ?? 0))
)

const previewList = computed(() =>
  aplusResults.value.map((item) => aplusUrls.value[item.id] ?? '').filter(Boolean)
)
const taskDetailRows = computed(() => {
  if (!task.value) return []
  const totalRow = {
    key: 'master',
    name: '总图（未分割）',
    thumb: masterThumbUrl.value,
    fullUrl: masterUrl.value,
    note: task.value.aplus_note || '',
    reference: task.value.aplus_reference_image || '',
    status: aplusStatus.value,
    error: task.value.aplus_error_message || '',
    isMaster: true
  }
  const sliceRows = aplusResults.value.map((item, index) => ({
    key: item.id,
    name: `第 ${index + 1} 段`,
    thumb: aplusUrls.value[item.id] || '',
    fullUrl: aplusFullUrls.value[item.id] || '',
    note: '',
    reference: '',
    status: item.status,
    error: item.error_message || '',
    isMaster: false
  }))
  return [totalRow, ...sliceRows]
})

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
    const fullPaths = items.map((item) => item.image_path || '')
    const fullUrls = await resolveTaskResultUrls(fullPaths)
    aplusFullUrls.value = Object.fromEntries(
      items.map((item, index) => [item.id, fullUrls[index] ?? fullPaths[index] ?? ''])
    )

    const masterPaths = [
      detail.aplus_master_thumbnail_path || '',
      detail.aplus_master_path || ''
    ]
    const masterResolved = await resolveTaskResultUrls(masterPaths)
    masterThumbUrl.value = masterResolved[0] ?? ''
    masterUrl.value = masterResolved[1] ?? ''

    // 历史任务未保存母图时，用 6 张切片在浏览器里拼回完整长图。
    if ((!masterThumbUrl.value || !masterUrl.value) && fullUrls.some(Boolean)) {
      try {
        const stitched = await stitchImagesVertically(fullUrls)
        if (!masterThumbUrl.value) masterThumbUrl.value = stitched
        if (!masterUrl.value) masterUrl.value = stitched
      } catch (error) {
        console.error('[A+] 历史切片拼接完整长图失败:', error)
      }
    }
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

async function downloadOne(url: string, filename: string) {
  if (!url) return
  const resp = await fetch(url)
  const blob = await resp.blob()
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  URL.revokeObjectURL(link.href)
}

async function downloadAllSlices() {
  try {
    const zip = new JSZip()
    for (const [index, item] of aplusResults.value.entries()) {
      const url = aplusFullUrls.value[item.id]
      if (!url) continue
      const resp = await fetch(url)
      zip.file(`aplus-${String(index + 1).padStart(2, '0')}.jpg`, await resp.blob())
    }
    const blob = await zip.generateAsync({ type: 'blob' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `A+切片-${task.value?.msku || task.value?.id || 'task'}.zip`
    link.click()
    URL.revokeObjectURL(link.href)
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '下载失败')
  }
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
      <template #header><span class="section-title">基础信息</span></template>
      <div class="base-info-groups">
        <section class="base-info-group">
          <div class="base-info-group-title">三项共用</div>
          <div class="base-info-grid base-info-grid--common">
            <div class="base-info-cell"><span class="bi-label">MSKU</span><span class="bi-value">{{ task.msku || '—' }}</span></div>
            <div class="base-info-cell"><span class="bi-label">竞品ASIN</span><span class="bi-value">{{ task.asin }}</span></div>
            <div class="base-info-cell"><span class="bi-label">竞品站点</span><span class="bi-value">{{ formatMarketplaceLabel(task.marketplace) }}</span></div>
            <div class="base-info-cell"><span class="bi-label">递交人</span><span class="bi-value">{{ task.submitter_name || task.creator_name || '—' }}</span></div>
            <div class="base-info-cell"><span class="bi-label">项目总状态</span><span class="bi-value"><StatusTag :status="overallStatus" /></span></div>
            <div class="base-info-cell"><span class="bi-label">项目总进度</span><span class="bi-value">{{ overallProgress.done }} / {{ overallProgress.total }}</span></div>
          </div>
        </section>

        <section class="base-info-group">
          <div class="base-info-group-title">A+专用</div>
          <div class="base-info-grid base-info-grid--aplus">
            <div class="base-info-cell"><span class="bi-label">A+状态</span><span class="bi-value"><StatusTag :status="aplusStatus" /></span></div>
            <div class="base-info-cell"><span class="bi-label">A+进度</span><span class="bi-value">{{ Math.min(Number(task.aplus_count ?? 0), 6) }} / 6</span></div>
            <div class="base-info-cell"><span class="bi-label">A+模型</span><span class="bi-value">{{ aplusModelLabel }}</span></div>
            <div class="base-info-cell"><span class="bi-label">A+实际成本</span><span class="bi-value">{{ formatMoney(Number(task.actual_cost ?? 0)) }}</span></div>
            <div class="base-info-cell"><span class="bi-label">首次创建时间</span><span class="bi-value">{{ formatDateTime(task.created_at) }}</span></div>
            <div class="base-info-cell"><span class="bi-label">首次结束时间</span><span class="bi-value">{{ formatDateTime(task.first_completed_at) }}</span></div>
            <div class="base-info-cell"><span class="bi-label">首次生成耗时</span><span class="bi-value">{{ firstGenerationText(task) }}</span></div>
            <div class="base-info-cell"><span class="bi-label">首次排队耗时</span><span class="bi-value">{{ firstQueueText(task) }}</span></div>
            <div class="base-info-cell"><span class="bi-label">平均生成时间</span><span class="bi-value">{{ avgText(task) }}</span></div>
          </div>
        </section>
      </div>
    </el-card>

    <el-card v-if="task" shadow="never" class="section-card competitor-card">
      <template #header>
        <div class="collapsible-head" @click="productPanelOpen = !productPanelOpen">
          <el-icon class="collapse-icon">
            <ArrowDown v-if="productPanelOpen" />
            <ArrowRight v-else />
          </el-icon>
          <span class="section-title">竞品资料</span>
          <span class="collapse-hint">&gt; 点击展开 / 收起</span>
        </div>
      </template>
      <div v-show="productPanelOpen" class="competitor-grid">
        <div class="competitor-block">
          <span class="field-label">竞品品牌名</span>
          <div class="field-value">{{ task.brand_name || '—' }}</div>
        </div>
        <div class="competitor-block">
          <span class="field-label">竞品标题</span>
          <div class="field-value">{{ task.product_title || '—' }}</div>
        </div>
        <div class="competitor-block wide">
          <span class="field-label">竞品卖点补充</span>
          <div class="field-value multiline">{{ task.selling_points || '—' }}</div>
        </div>
        <div class="competitor-block wide">
          <span class="field-label">竞品五点描述</span>
          <ol v-if="task.product_bullets?.length" class="bullet-list">
            <li v-for="(item, index) in task.product_bullets" :key="index">{{ item }}</li>
          </ol>
          <div v-else class="field-value">—</div>
        </div>
        <div class="competitor-block wide">
          <span class="field-label">竞品图片</span>
          <div v-if="task.product_images?.length" class="competitor-images">
            <el-image
              v-for="(image, index) in task.product_images"
              :key="`${image}-${index}`"
              :src="image"
              :preview-src-list="task.product_images"
              :initial-index="index"
              fit="cover"
              preview-teleported
            />
          </div>
          <div v-else class="field-value">—</div>
        </div>
      </div>
    </el-card>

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
      <template #header><span class="section-title">A+生成结果明细</span></template>
      <div class="result-overview-grid">
        <div class="result-overview-item">
          <el-image
            v-if="masterThumbUrl"
            :src="masterThumbUrl"
            :preview-src-list="masterUrl ? [masterUrl] : []"
            preview-teleported
            fit="contain"
            class="result-overview-thumb"
          />
          <div v-else class="result-overview-thumb result-overview-empty">无图</div>
          <div class="result-overview-name">总图</div>
        </div>
      </div>
    </el-card>

    <el-card shadow="never" class="section-card">
      <template #header>
        <div class="detail-head">
          <span class="section-title">A+任务明细</span>
          <el-button size="small" type="primary" :disabled="!aplusResults.length" @click="downloadAllSlices">
            批量下载
          </el-button>
        </div>
      </template>
      <el-table :data="taskDetailRows" size="small" border>
        <el-table-column type="index" label="#" width="48" align="center" />
        <el-table-column prop="name" label="图片名称" width="130" />
        <el-table-column label="生成结果" width="130" align="center">
          <template #default="{ row }">
            <el-image
              v-if="row.thumb"
              :src="row.thumb"
              :preview-src-list="row.fullUrl ? [row.fullUrl] : []"
              preview-teleported
              fit="contain"
              class="detail-thumb"
            />
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="自定义要求" min-width="200">
          <template #default="{ row }">{{ row.note || '—' }}</template>
        </el-table-column>
        <el-table-column label="纠正参考图" width="110" align="center">
          <template #default="{ row }">
            <el-image
              v-if="row.reference"
              :src="row.reference"
              :preview-src-list="[row.reference]"
              preview-teleported
              fit="contain"
              class="detail-thumb"
            />
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="当前状态" width="100" align="center">
          <template #default="{ row }">
            <StatusTag v-if="row.status" :status="row.status" />
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column prop="error" label="失败原因" min-width="160">
          <template #default="{ row }">{{ row.error || '—' }}</template>
        </el-table-column>
        <el-table-column label="AI模型" width="170">
          <template #default>{{ aplusModelLabel }}</template>
        </el-table-column>
        <el-table-column label="操作" width="80" align="center">
          <template #default="{ row }">
            <el-button v-if="row.isMaster" link type="warning" @click="generate">重做</el-button>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="下载" width="72" align="center">
          <template #default="{ row, $index }">
            <el-button
              link
              type="primary"
              :disabled="!row.fullUrl"
              @click="downloadOne(row.fullUrl, row.isMaster ? 'A+总图.jpg' : `A+第${$index}段.jpg`)"
            >
              下载
            </el-button>
          </template>
        </el-table-column>
      </el-table>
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

.base-info-groups {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.base-info-group-title {
  margin-bottom: 6px;
  color: #303133;
  font-size: 12px;
  font-weight: 600;
}

.base-info-grid {
  display: grid;
  overflow: hidden;
  border: 1px solid #e6e8eb;
  border-radius: 6px;
  background: #fff;
}

.base-info-grid--common {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.base-info-grid--aplus {
  grid-template-columns: repeat(5, minmax(0, 1fr));
}

.base-info-cell {
  min-width: 0;
  min-height: 60px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-right: 1px solid #e6e8eb;
  border-bottom: 1px solid #e6e8eb;
  background: #fff;
}

.bi-label {
  color: #909399;
  font-size: 11px;
}

.bi-value {
  overflow: hidden;
  color: #303133;
  font-size: 12px;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.collapsible-head {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
}

.collapse-icon,
.collapse-hint {
  color: #909399;
  font-size: 11px;
}

.competitor-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.competitor-block {
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid #ebeef5;
  border-radius: 4px;
  background: #fafbfc;
}

.competitor-block.wide {
  grid-column: 1 / -1;
}

.field-label {
  display: block;
  margin-bottom: 6px;
  color: #909399;
  font-size: 11px;
}

.field-value {
  color: #303133;
  font-size: 12px;
  line-height: 1.7;
  word-break: break-word;
}

.field-value.multiline {
  white-space: pre-wrap;
}

.bullet-list {
  margin: 0;
  padding-left: 20px;
  color: #303133;
  font-size: 12px;
  line-height: 1.65;
}

.bullet-list li + li {
  margin-top: 5px;
}

.competitor-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.competitor-images :deep(.el-image) {
  width: 72px;
  height: 72px;
  border: 1px solid #ebeef5;
  border-radius: 4px;
  background: #fff;
}

.detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.result-overview-grid {
  display: flex;
  gap: 14px;
}

.result-overview-item {
  width: 160px;
}

.result-overview-thumb {
  width: 160px;
  height: 160px;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  background: #f5f7fa;
}

.result-overview-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #b1b3b8;
}

.result-overview-name {
  margin-top: 6px;
  color: #606266;
  font-size: 11px;
  text-align: center;
}

.detail-thumb {
  width: 96px;
  height: 72px;
  border: 1px solid #e4e7ed;
  border-radius: 4px;
  background: #f5f7fa;
}
</style>
