<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown, ArrowRight, Picture } from '@element-plus/icons-vue'
import StatusTag from '@/components/StatusTag.vue'
import { fetchTaskDetail, deleteTask, resolveTaskResultUrls, type AssetType } from '@/api/tasks'
import { fetchActiveTemplates, type SopTemplateRow } from '@/api/sop'
import { formatMarketplaceLabel } from '@/constants/marketplace'
import { formatDoubaoModelLabel, formatMoney } from '@/constants/pricing'
import { formatDateTime, formatDurationMs } from '@/utils/datetime'

type ProductDetail = Awaited<ReturnType<typeof fetchTaskDetail>>

const route = useRoute()
const router = useRouter()
const detail = ref<ProductDetail | null>(null)
const loading = ref(false)
const imageUrls = ref<Record<string, string>>({})
const templates = ref<SopTemplateRow[]>([])
const productPanelOpen = ref(false)

const taskId = computed(() => String(route.params.id ?? ''))
const requestedAssetTypes = computed<AssetType[]>(() => {
  const types = detail.value?.requested_asset_types
  return types?.length ? types : ['image']
})
const imageResults = computed(() => detail.value?.results ?? [])
const failedImageCount = computed(
  () => (detail.value?.results ?? []).filter((item) => item.status === 'failed').length
)
const imageOverviewItems = computed(() => {
  if (!detail.value || !requestedAssetTypes.value.includes('image')) return []
  const parentId = detail.value.template_id
  const children = parentId
    ? templates.value
        .filter((item) => item.parent_id === parentId)
        .sort((a, b) => a.sort_order - b.sort_order)
    : []
  const rows: Array<{ id: string | null; name: string }> = children.length
    ? children.map((child) => ({ id: child.id, name: child.name }))
    : Array.from({ length: Math.max(1, detail.value.image_count || 0) }, (_, index) => ({
        id: null,
        name: `图${index + 1}`
      }))
  const known = new Set(rows.map((row) => row.id).filter(Boolean))
  for (const id of detail.value.subtemplate_ids ?? []) {
    if (known.has(id)) continue
    rows.push({ id, name: templates.value.find((item) => item.id === id)?.name ?? '子模板' })
    known.add(id)
  }
  return rows.map((row, index) => {
    const result =
      imageResults.value.find((item) => row.id && item.subtemplate_id === row.id) ??
      (!row.id ? imageResults.value[index] : undefined) ??
      (imageResults.value[index] && !imageResults.value[index].subtemplate_id
        ? imageResults.value[index]
        : undefined)
    const path = result?.status === 'succeeded' ? result.image_path : null
    return {
      key: row.id ?? `__image_${index + 1}`,
      name: row.name,
      url: path ? imageUrls.value[path] ?? path : ''
    }
  })
})
const imageOverviewUrls = computed(() =>
  imageOverviewItems.value.map((item) => item.url).filter((url): url is string => Boolean(url))
)
const imageResultCount = computed(() => imageOverviewUrls.value.length)
const assetCards = computed(() => [
  {
    type: 'image' as const,
    title: '图片区域',
    count: imageResultCount.value,
    requested: requestedAssetTypes.value.includes('image'),
    emptyText: '暂无图片生成结果'
  },
  {
    type: 'aplus' as const,
    title: 'A+区域',
    count: 0,
    requested: requestedAssetTypes.value.includes('aplus'),
    emptyText: 'A+生成功能待开发'
  },
  {
    type: 'video' as const,
    title: '视频区域',
    count: 0,
    requested: requestedAssetTypes.value.includes('video'),
    emptyText: '视频生成功能待开发'
  }
])

function assetTypesLabel(): string {
  const labels: Record<AssetType, string> = { image: '图片', aplus: 'A+', video: '视频' }
  return requestedAssetTypes.value.map((type) => labels[type]).join('、') || '—'
}

function durationText(start: string | null, end: string | null): string {
  if (!start || !end) return '—'
  const duration = new Date(end).getTime() - new Date(start).getTime()
  return duration >= 0 ? formatDurationMs(duration) : '—'
}

const firstGenerationTime = computed(() =>
  durationText(detail.value?.first_started_at ?? null, detail.value?.first_completed_at ?? null)
)
const firstQueueTime = computed(() =>
  durationText(detail.value?.created_at ?? null, detail.value?.first_completed_at ?? null)
)
const averageGenerationTime = computed(() => {
  const imageCount = detail.value?.image_count ?? 0
  if (!imageCount || !detail.value?.first_started_at || !detail.value?.first_completed_at) return '—'
  const duration =
    new Date(detail.value.first_completed_at).getTime() -
    new Date(detail.value.first_started_at).getTime()
  return duration >= 0 ? formatDurationMs(duration / imageCount) : '—'
})

async function loadDetail() {
  loading.value = true
  try {
    const [result, activeTemplates] = await Promise.all([
      fetchTaskDetail(taskId.value),
      fetchActiveTemplates()
    ])
    detail.value = result
    templates.value = activeTemplates
    const paths = (result.results ?? [])
      .filter((item) => item.status === 'succeeded' && item.image_path)
      .map((item) => item.image_path as string)
    const urls = await resolveTaskResultUrls(paths)
    imageUrls.value = Object.fromEntries(paths.map((path, index) => [path, urls[index] ?? path]))
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '产品详情加载失败')
  } finally {
    loading.value = false
  }
}

async function deleteProduct() {
  if (!detail.value) return
  try {
    await ElMessageBox.confirm(
      `确定删除该产品（MSKU: ${detail.value.msku || detail.value.asin}）吗？删除后所有图片结果也将一并删除。`,
      '确认删除产品？',
      {
        type: 'warning',
        confirmButtonText: '确认删除',
        cancelButtonText: '取消',
        closeOnClickModal: false,
        closeOnPressEscape: false,
        showClose: false
      }
    )
  } catch {
    return
  }
  try {
    await deleteTask(detail.value.id)
    ElMessage.success('已删除')
    await router.replace('/products')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '删除失败')
  }
}

function previewIndex(item: (typeof imageOverviewItems.value)[number]): number {
  return item.url ? Math.max(0, imageOverviewUrls.value.indexOf(item.url)) : 0
}

function openGeneration(type: AssetType) {
  const suffix = type === 'image' ? '' : `/${type}`
  router.push({
    path: `/tasks/${taskId.value}${suffix}`,
    query: { from: 'product' }
  })
}

onMounted(loadDetail)
</script>

<template>
  <div v-loading="loading" class="product-detail-page">
    <div class="detail-toolbar">
      <el-button size="small" @click="router.push('/products')">返回产品管理</el-button>
      <span class="detail-title">产品详情</span>
    </div>

    <template v-if="detail">
      <el-card shadow="never" class="section-card">
        <template #header><span class="section-title">基础内容</span></template>
        <div class="base-grid">
          <div class="base-cell"><span>MSKU</span><strong>{{ detail.msku || '—' }}</strong></div>
          <div class="base-cell"><span>生成内容</span><strong>{{ assetTypesLabel() }}</strong></div>
          <div class="base-cell"><span>递交人</span><strong>{{ detail.submitter_name || detail.creator_name || '—' }}</strong></div>
          <div class="base-cell">
            <span>当前状态</span>
            <strong><StatusTag :status="detail.display_status || detail.status" /></strong>
          </div>
          <div class="base-cell"><span>进度</span><strong>{{ detail.succeeded_count }} / {{ detail.image_count || 0 }}</strong></div>
          <div class="base-cell"><span>竞品ASIN</span><strong>{{ detail.asin || '—' }}</strong></div>
          <div class="base-cell"><span>竞品站点</span><strong>{{ formatMarketplaceLabel(detail.marketplace) }}</strong></div>
          <div class="base-cell"><span>Ai模型</span><strong>{{ formatDoubaoModelLabel(detail.model) }}</strong></div>
          <div class="base-cell"><span>指令模板</span><strong>{{ detail.template_name || '—' }}</strong></div>
          <div class="base-cell"><span>实际成本</span><strong>{{ formatMoney(Number(detail.actual_cost ?? 0)) }}</strong></div>
          <div class="base-cell"><span>图片数量</span><strong>{{ detail.image_count || 0 }}</strong></div>
          <div class="base-cell"><span>首次创建时间</span><strong>{{ formatDateTime(detail.created_at) }}</strong></div>
          <div class="base-cell"><span>首次结束时间</span><strong>{{ formatDateTime(detail.first_completed_at) }}</strong></div>
          <div class="base-cell"><span>首次生成耗时</span><strong>{{ firstGenerationTime }}</strong></div>
          <div class="base-cell"><span>首次排队耗时</span><strong>{{ firstQueueTime }}</strong></div>
          <div class="base-cell"><span>平均生成时间</span><strong>{{ averageGenerationTime }}</strong></div>
          <div class="base-cell">
            <span>操作</span>
            <strong><el-button link type="danger" size="small" @click="deleteProduct">删除</el-button></strong>
          </div>
        </div>
      </el-card>

      <el-card shadow="never" class="section-card competitor-card">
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
            <span class="field-label">竞品品牌</span>
            <div class="field-value">{{ detail.brand_name || '—' }}</div>
          </div>
          <div class="competitor-block">
            <span class="field-label">竞品标题</span>
            <div class="field-value">{{ detail.product_title || '—' }}</div>
          </div>
          <div class="competitor-block wide">
            <span class="field-label">五点描述</span>
            <ol v-if="detail.product_bullets?.length" class="bullet-list">
              <li v-for="(item, index) in detail.product_bullets" :key="index">{{ item }}</li>
            </ol>
            <div v-else class="field-value">—</div>
          </div>
          <div class="competitor-block wide">
            <span class="field-label">竞品图片</span>
            <div v-if="detail.product_images?.length" class="competitor-images">
              <el-image
                v-for="(image, index) in detail.product_images"
                :key="`${image}-${index}`"
                :src="image"
                :preview-src-list="detail.product_images"
                :initial-index="index"
                fit="cover"
                preview-teleported
              />
            </div>
            <div v-else class="field-value">—</div>
          </div>
        </div>
      </el-card>

      <el-card
        v-for="section in assetCards"
        :key="section.type"
        shadow="never"
        class="section-card asset-section"
      >
        <template #header>
          <div class="section-head">
            <span class="section-title">{{ section.title }}</span>
            <div class="section-actions">
              <el-tag size="small" type="info" effect="plain">
                {{ section.requested ? `${section.count} 个结果` : '未选择' }}
              </el-tag>
              <el-button
                v-if="section.requested"
                type="primary"
                size="small"
                @click="openGeneration(section.type)"
              >
                编辑 / 重做
              </el-button>
            </div>
          </div>
        </template>

        <template v-if="section.type === 'image' && imageOverviewItems.length">
          <div class="image-overview-grid">
            <div v-for="item in imageOverviewItems" :key="item.key" class="image-overview-item">
              <el-image
                v-if="item.url"
                :src="item.url"
                :preview-src-list="imageOverviewUrls"
                :initial-index="previewIndex(item)"
                :z-index="4000"
                preview-teleported
                fit="cover"
                class="image-overview-thumb"
              />
              <div v-else class="image-overview-thumb image-overview-empty">
                <el-icon><Picture /></el-icon>
                <span>无图</span>
              </div>
              <div class="image-overview-meta">
                <span class="image-overview-name" :title="item.name">{{ item.name }}</span>
              </div>
            </div>
          </div>
          <div v-if="failedImageCount" class="failed-summary">
            另有 {{ failedImageCount }} 个失败结果，可进入图片生成页重做。
          </div>
        </template>
        <el-empty
          v-else
          :description="section.requested ? section.emptyText : '当前产品未选择此生成内容'"
          :image-size="64"
        />
      </el-card>
    </template>
  </div>
</template>

<style lang="scss" scoped>
.product-detail-page {
  min-height: 100%;
  padding: 0 12px 16px;
  background: #f4f6f9;
}

.detail-toolbar {
  position: sticky;
  top: 0;
  z-index: 20;
  height: 48px;
  margin: 0 -12px 10px;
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

  :deep(> .el-card__header) {
    padding: 12px 16px;
  }
}

.section-card + .section-card {
  margin-top: 0;
}

.section-title {
  color: #303133;
  font-size: 13px;
  font-weight: 600;
}

.section-head,
.section-actions {
  display: flex;
  align-items: center;
}

.section-head {
  justify-content: space-between;
  gap: 12px;
}

.section-actions {
  gap: 8px;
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

.base-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 1px;
  overflow: hidden;
  border: 1px solid #e6e8eb;
  border-radius: 6px;
  background: #e6e8eb;
}

.base-cell {
  min-width: 0;
  min-height: 60px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: #fff;

  span {
    color: #909399;
    font-size: 11px;
  }

  strong {
    overflow: hidden;
    color: #303133;
    font-size: 12px;
    font-weight: 400;
    line-height: 18px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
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

  :deep(.el-image) {
    width: 72px;
    height: 72px;
    border: 1px solid #ebeef5;
    border-radius: 4px;
    background: #fff;
  }
}

.image-overview-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}

.image-overview-item {
  width: 160px;
}

.image-overview-thumb {
  display: flex;
  width: 160px;
  height: 160px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  background: #f5f7fa;
}

.image-overview-empty {
  flex-direction: column;
  gap: 8px;
  color: #b1b3b8;
  font-size: 13px;

  .el-icon {
    font-size: 28px;
  }
}

.image-overview-meta {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 6px;
}

.image-overview-name {
  width: 100%;
  overflow: hidden;
  color: #606266;
  font-size: 11px;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.failed-summary {
  margin-top: 10px;
  color: #e6a23c;
  font-size: 12px;
}

.asset-section :deep(.el-empty) {
  padding: 18px 0;
}

@media (max-width: 1100px) {
  .base-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 700px) {
  .base-grid,
  .competitor-grid {
    grid-template-columns: 1fr;
  }

  .competitor-block.wide {
    grid-column: auto;
  }
}
</style>
