<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import StatusTag from '@/components/StatusTag.vue'
import { fetchTaskDetail, resolveTaskResultUrls, type AssetType } from '@/api/tasks'
import { formatMarketplaceLabel } from '@/constants/marketplace'
import { formatDoubaoModelLabel, formatMoney } from '@/constants/pricing'
import { formatDateTime, formatDurationMs } from '@/utils/datetime'

type ProductDetail = Awaited<ReturnType<typeof fetchTaskDetail>>

const route = useRoute()
const router = useRouter()
const detail = ref<ProductDetail | null>(null)
const loading = ref(false)
const imageUrls = ref<Record<string, string>>({})

const taskId = computed(() => String(route.params.id ?? ''))
const requestedAssetTypes = computed<AssetType[]>(() => {
  const types = detail.value?.requested_asset_types
  return types?.length ? types : ['image']
})
const successfulImageResults = computed(() =>
  (detail.value?.results ?? []).filter((item) => item.status === 'succeeded' && item.image_path)
)
const failedImageCount = computed(
  () => (detail.value?.results ?? []).filter((item) => item.status === 'failed').length
)
const imageResultCards = computed(() =>
  successfulImageResults.value.map((item, index) => ({
    id: item.id,
    index,
    image: imageUrls.value[item.image_path ?? ''] ?? item.image_path ?? '',
    model: formatDoubaoModelLabel(item.model ?? detail.value?.model),
    referenceCount: item.reference_count
  }))
)
const assetCards = computed(() => [
  {
    type: 'image' as const,
    title: '图片区域',
    count: successfulImageResults.value.length,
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
    const result = await fetchTaskDetail(taskId.value)
    detail.value = result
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
        </div>
      </el-card>

      <el-card shadow="never" class="section-card">
        <template #header><span class="section-title">竞品资料</span></template>
        <div class="competitor-grid">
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

        <template v-if="section.type === 'image' && imageResultCards.length">
          <div class="result-grid">
            <article v-for="item in imageResultCards" :key="item.id" class="result-card">
              <el-image
                :src="item.image"
                :preview-src-list="imageResultCards.map((result) => result.image)"
                :initial-index="item.index"
                fit="cover"
                preview-teleported
              />
              <div class="result-meta">
                <span>结果 {{ item.index + 1 }}</span>
                <span>{{ item.model }}</span>
                <span>参考图 {{ item.referenceCount }} 张</span>
              </div>
            </article>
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

.base-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  border-top: 1px solid #ebeef5;
  border-left: 1px solid #ebeef5;
}

.base-cell {
  min-height: 62px;
  padding: 9px 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  border-right: 1px solid #ebeef5;
  border-bottom: 1px solid #ebeef5;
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
  gap: 12px;
}

.competitor-block {
  min-width: 0;
  padding: 10px 12px;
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

.result-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 12px;
}

.result-card {
  overflow: hidden;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  background: #fff;

  :deep(.el-image) {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    background: #f5f7fa;
  }
}

.result-meta {
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: #606266;
  font-size: 11px;
  line-height: 16px;
}

.failed-summary {
  margin-top: 10px;
  color: #e6a23c;
  font-size: 12px;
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
