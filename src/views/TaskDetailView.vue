<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useWindowSize } from '@vueuse/core'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown, ArrowRight, Download, Picture, Plus, Upload } from '@element-plus/icons-vue'
import JSZip from 'jszip'
import {
  createTask,
  fetchTaskDetail,
  retryTaskImage,
  retryTaskImages,
  updateTaskProductData,
  updateTaskSubtemplateModels,
  updateTaskSubtemplateNotes,
  updateTaskSubtemplateReferenceImages,
  updateTaskSubtemplateIds,
  uploadReferenceImage,
  resolveTaskResultUrls,
  triggerTaskProcessor,
  checkMskuExists,
  type AssetType
} from '@/api/tasks'
import {
  fetchActiveTemplates,
  fetchAllTemplates,
  type SopTemplateRow
} from '@/api/sop'
import {
  fetchDefaultImageModel,
  fetchMaxCompetitorImages,
  fetchOutputResolution,
  fetchReferenceImageLimit,
  fetchSupportedMarketplaces
} from '@/api/settings'
import { fetchAccountCenter } from '@/api/account'
import { useUserStore } from '@/stores/user'
import {
  diffMs,
  formatDateTime,
  formatDurationMs,
  avgGenerationMs
} from '@/utils/datetime'
import { formatMarketplaceLabel } from '@/constants/marketplace'
import { assemblePrompt } from '@/utils/prompt'
import { productOverallStatus, productProgress, projectStatus } from '@/utils/projectStatus'
import { getResultOriginalPath, getResultThumbnailPath } from '@/utils/taskImage'
import AssembledPromptDialog from '@/views/tasks/AssembledPromptDialog.vue'
import {
  IMAGE_MODEL_PRICES,
  calcImageCost,
  estimateTaskCost,
  formatCostRange,
  formatDoubaoModelLabel,
  formatMoney,
  getDoubaoImagePrice,
  getImageModelProviderLabel,
  MAX_REFERENCE_IMAGES
} from '@/constants/pricing'

interface DetailResult {
  id: string
  image_path: string | null
  thumbnail_path?: string | null
  model: string | null
  reference_count: number
  subtemplate_id: string | null
  status: string
  error_message: string | null
}

interface SubtemplateRow {
  key: string
  id: string | null
  name: string
}

interface OverviewItem {
  row: SubtemplateRow
  index: number
  result?: DetailResult
  url?: string
}

interface PreviewEntry {
  id: string
  name: string
  index: number
  url?: string
  originalPath: string
}

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const { height: viewportHeight } = useWindowSize()
// 让表格在可视区域内内部滚动，横向滚动条固定在表格最下方，不随页面滚出屏幕。
const tableMaxHeight = computed(() => Math.max(360, viewportHeight.value - 240))

const isAdmin = computed(() => userStore.role === 'admin')
const isProductCreate = computed(
  () => route.name === 'product-create' || route.path === '/products/new'
)
const isFromProductOverview = computed(() => route.query.from === 'product')
const isCreate = computed(
  () => isProductCreate.value
)
const taskId = computed(() => (isCreate.value ? 'new' : String(route.params.id ?? '')))

const loading = ref(false)
const submitting = ref(false)
const savingTask = ref(false)
const downloadingZip = ref(false)
const uploading = ref(false)
const productPanelOpen = ref(false)
const activeProductSection = ref('basic')
const productCreateSections = [
  { key: 'basic', title: '基础信息' },
  { key: 'image', title: '图片' },
  { key: 'aplus', title: 'A+' },
  { key: 'video', title: '视频' }
] as const
let productSectionObserver: IntersectionObserver | null = null
const showPrompt = ref(false)
const activePromptText = ref('')
const activePromptTitle = ref('AI指令')
const resizeHint = reactive({ visible: false, x: 0, y: 0, width: 0 })
const fileInput = ref<HTMLInputElement>()
const referenceFileInput = ref<HTMLInputElement>()
const pendingReferenceRowId = ref<string | null>(null)
let resizeHintTimer: ReturnType<typeof setTimeout> | null = null
let removeResizeListeners: (() => void) | null = null
let taskPollTimer: ReturnType<typeof setTimeout> | null = null
let detailRefreshInFlight = false
const workspaceRef = ref<HTMLElement>()
let stickyResizeObserver: ResizeObserver | null = null

/** 动态测量工具栏与卡片标题的真实高度，让吸顶区域首尾相接且不重叠。 */
function updateStickyOffsets() {
  const root = workspaceRef.value
  if (!root) return
  const toolbar = root.querySelector('.detail-toolbar') as HTMLElement | null
  const cardHeader = root.querySelector('.subtemplate-card .el-card__header') as HTMLElement | null
  const toolbarHeight = toolbar?.getBoundingClientRect().height ?? 44
  const cardHeaderHeight = cardHeader?.getBoundingClientRect().height ?? 48
  root.style.setProperty('--sticky-card-top', `${Math.round(toolbarHeight)}px`)
  root.style.setProperty('--sticky-table-top', `${Math.round(toolbarHeight + cardHeaderHeight)}px`)
}

const templates = ref<SopTemplateRow[]>([])
const detail = ref<Awaited<ReturnType<typeof fetchTaskDetail>> | null>(null)
const resultUrls = ref<Record<string, string>>({})
const previewViewerVisible = ref(false)
const previewViewerUrls = ref<string[]>([])
const previewViewerIndex = ref(0)
const previewOpening = ref(false)
const referenceImageLimit = ref(MAX_REFERENCE_IMAGES)
const maxCompetitorImages = ref(9)
const outputWidth = ref(1600)
const outputHeight = ref(1600)
const supportedMarketplaces = ref<string[]>([])
const remainingQuota = ref<number | null>(null)

const createForm = reactive({
  msku: '',
  asin: '',
  marketplace: 'US',
  selling_points: '',
  asset_types: ['image'] as AssetType[],
  template_id: null as string | null,
  model: ''
})
const imageRequested = computed(() => createForm.asset_types.includes('image'))

const productForm = reactive({
  asin: '',
  marketplace: 'US',
  selling_points: '',
  product_title: '',
  brand_name: '',
  product_bullets_text: '',
  product_images_text: ''
})

const notes = reactive<Record<string, string>>({})
const selected = reactive<Record<string, boolean>>({})
const retrySelected = reactive<Record<string, boolean>>({})
const rowModels = reactive<Record<string, string>>({})
const referenceImages = reactive<Record<string, string>>({})

const parentTemplates = computed(() => templates.value.filter((t) => !t.parent_id))
const selectedTemplate = computed(
  () => parentTemplates.value.find((t) => t.id === createForm.template_id) ?? null
)
const selectedChildren = computed(() =>
  templates.value
    .filter((t) => t.parent_id === createForm.template_id)
    .sort((a, b) => a.sort_order - b.sort_order)
)

const subtemplateRows = computed<SubtemplateRow[]>(() => {
  if (isCreate.value) {
    if (!imageRequested.value) return []
    if (selectedChildren.value.length) {
      return selectedChildren.value.map((child) => ({
        key: child.id,
        id: child.id,
        name: child.name
      }))
    }
    const count = Math.max(1, selectedTemplate.value?.image_count ?? 0)
    return Array.from({ length: count }, (_, index) => ({
      key: `__image_${index + 1}`,
      id: null,
      name: `图${index + 1}`
    }))
  }
  if (!detail.value) return []
  const requestedTypes = detail.value.requested_asset_types?.length
    ? detail.value.requested_asset_types
    : (['image'] as AssetType[])
  if (!requestedTypes.includes('image')) return []
  // 详情页展示母模板下的全部子模板，未参与本任务的子模板也保留为空行
  const parentId = detail.value.template_id
  const children = parentId
    ? templates.value
        .filter((item) => item.parent_id === parentId)
        .sort((a, b) => a.sort_order - b.sort_order)
    : []
  if (children.length) {
    const rows: SubtemplateRow[] = children.map((child) => ({
      key: child.id,
      id: child.id,
      name: child.name
    }))
    // 兼容历史任务：若选中了不属于当前母模板的子模板，也补成行
    const known = new Set(rows.map((row) => row.id))
    for (const id of detail.value.subtemplate_ids ?? []) {
      if (known.has(id)) continue
      const tpl = templates.value.find((item) => item.id === id)
      rows.push({ key: id, id, name: tpl?.name ?? '子模板' })
      known.add(id)
    }
    return rows
  }
  const count = Math.max(1, detail.value.image_count ?? 0)
  return Array.from({ length: count }, (_, index) => ({
    key: `__image_${index + 1}`,
    id: null,
    name: `图${index + 1}`
  }))
})

const selectedSubtemplateIds = computed(() =>
  subtemplateRows.value
    .map((row) => row.id)
    .filter((id): id is string => Boolean(id && selected[id]))
)

const activeSubtemplateIdSet = computed(
  () => new Set(detail.value?.subtemplate_ids ?? [])
)

/** 本任务未选中的子模板：仅展示空行，不展示状态/结果/操作。详情页以当前勾选态判断。 */
function isInactiveRow(row: unknown): boolean {
  const current = row as SubtemplateRow
  if (isCreate.value) return false
  if (!current.id) return false
  return selected[current.id] !== true
}

/** 详情页刚勾选、尚未保存进任务的子模板行视为草稿，不套用整单状态。 */
function isDraftAddedRow(row: unknown): boolean {
  const current = row as SubtemplateRow
  if (isCreate.value || !detail.value || !current.id) return false
  return selected[current.id] === true && !activeSubtemplateIdSet.value.has(current.id)
}

function isInitialSubtemplateRow(row: unknown): boolean {
  const current = row as SubtemplateRow
  if (!detail.value || !current.id) return false
  return (detail.value.initial_subtemplate_ids ?? []).includes(current.id)
}

function subtemplateRowClassName({ row }: { row: unknown }): string {
  const current = row as SubtemplateRow
  const classes: string[] = []
  if (isInactiveRow(current)) classes.push('row-inactive')
  return classes.join(' ')
}

const selectableRows = computed(() => subtemplateRows.value.filter((row) => Boolean(row.id)))
const allSelected = computed(
  () =>
    selectableRows.value.length > 0 &&
    selectableRows.value.every((row) => Boolean(row.id && selected[row.id]))
)
const partiallySelected = computed(
  () => !allSelected.value && selectedSubtemplateIds.value.length > 0
)

const imageCount = computed(() =>
  isCreate.value
    ? imageRequested.value
      ? selectedChildren.value.length
        ? selectedSubtemplateIds.value.length
        : subtemplateRows.value.length
      : 0
    : subtemplateRows.value.length
)

const marketplaceOptions = computed(() =>
  supportedMarketplaces.value.map((code) => ({
    value: code,
    label: formatMarketplaceLabel(code)
  }))
)

const modelOptions = computed(() =>
  IMAGE_MODEL_PRICES.map((item) => ({
    value: item.modelId,
    label: `${item.label} · ${getImageModelProviderLabel(item)}`
  }))
)

const manualImageCount = computed(
  () => productForm.product_images_text.split('\n').map((item) => item.trim()).filter(Boolean).length
)

const costEstimate = computed(() => {
  const rows = subtemplateRows.value.filter(
    (row) => !selectedChildren.value.length || Boolean(row.id && selected[row.id])
  )
  return rows.reduce(
    (total, row) => {
      const estimate = estimateTaskCost(
        row.id ? rowModels[row.id] || createForm.model : createForm.model,
        1,
        referenceImageLimit.value,
        outputWidth.value,
        outputHeight.value
      )
      return {
        perImageMin: total.perImageMin + estimate.perImageMin,
        perImageMax: total.perImageMax + estimate.perImageMax,
        totalMin: total.totalMin + estimate.totalMin,
        totalMax: total.totalMax + estimate.totalMax
      }
    },
    { perImageMin: 0, perImageMax: 0, totalMin: 0, totalMax: 0 }
  )
})

const hasCostEstimate = computed(
  () =>
    imageRequested.value &&
    Boolean(createForm.template_id) &&
    Boolean(createForm.model) &&
    imageCount.value > 0 &&
    (selectedChildren.value.length === 0 || selectedSubtemplateIds.value.length > 0)
)

const costText = computed(() =>
  hasCostEstimate.value ? formatCostRange(costEstimate.value) : '—'
)

const costModelLabel = computed(() => {
  const models = subtemplateRows.value
    .filter((row) => !selectedChildren.value.length || Boolean(row.id && selected[row.id]))
    .map((row) => (row.id ? rowModels[row.id] || createForm.model : createForm.model))
    .filter(Boolean)
  const unique = [...new Set(models)]
  if (unique.length > 1) return '按各行模型'
  return getDoubaoImagePrice(unique[0] || createForm.model).label
})
const previewEntries = computed<PreviewEntry[]>(() => {
  const entries: PreviewEntry[] = []
  subtemplateRows.value.forEach((row, index) => {
    const result = resultFor(row, index)
    if (!result || result.status === 'failed') return
    const originalPath = getResultOriginalPath(result)
    if (!originalPath) return
    entries.push({
      id: result.id,
      name: row.name,
      index,
      url: resultUrls.value[result.id],
      originalPath
    })
  })
  return entries
})
const overallProjectStatus = computed(() =>
  detail.value ? productOverallStatus(detail.value) : ''
)
const overallProjectProgress = computed(() =>
  detail.value ? productProgress(detail.value) : { done: 0, total: 0 }
)

const isOwner = computed(
  () => Boolean(detail.value && userStore.user && detail.value.created_by === userStore.user.id)
)
const hasPendingSubtemplate = computed(() => {
  if (isCreate.value) return false
  if (!detail.value) return true
  return subtemplateRows.value.some((row, index) => {
    // 只统计“已保存到任务的子模板”，用户在详情页新勾选但尚未保存的行不参与判定。
    if (row.id && !activeSubtemplateIdSet.value.has(row.id)) return false
    const status = rowStatus(row, index)
    return ['pending_fetch', 'queued', 'generating', 'fetching', 'waiting'].includes(status)
  })
})
const productEditable = computed(() => {
  if (isCreate.value) return true
  if (!detail.value) return false
  return (isAdmin.value || isOwner.value) && !hasPendingSubtemplate.value
})
const canSaveTask = computed(() => {
  if (isCreate.value) return true
  if (!detail.value) return false
  return (isAdmin.value || isOwner.value) && !hasPendingSubtemplate.value
})

const retrySelectableRows = computed(() =>
  subtemplateRows.value.filter(
    (row) => Boolean(row.id && activeSubtemplateIdSet.value.has(row.id))
  )
)
const retrySelectedIds = computed(() =>
  retrySelectableRows.value
    .map((row) => row.id)
    .filter((id): id is string => Boolean(id && retrySelected[id]))
)
const allRetrySelected = computed(
  () =>
    retrySelectableRows.value.length > 0 &&
    retrySelectableRows.value.every((row) => Boolean(row.id && retrySelected[row.id]))
)
const partiallyRetrySelected = computed(
  () => !allRetrySelected.value && retrySelectedIds.value.length > 0
)
const taskProcessing = computed(() =>
  ['fetching', 'generating'].includes(detail.value?.status ?? '')
)

const productDirty = computed(() => {
  if (isCreate.value) return true
  if (!detail.value) return false
  const bullets = productForm.product_bullets_text
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
  const images = productForm.product_images_text
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
  return (
    productForm.asin.trim() !== (detail.value.asin ?? '').trim() ||
    productForm.marketplace !== (detail.value.marketplace ?? '') ||
    productForm.selling_points.trim() !== (detail.value.selling_points ?? '').trim() ||
    productForm.product_title.trim() !== (detail.value.product_title ?? '').trim() ||
    productForm.brand_name.trim() !== (detail.value.brand_name ?? '').trim() ||
    bullets.join('\n') !== (detail.value.product_bullets ?? []).join('\n') ||
    images.join('\n') !== (detail.value.product_images ?? []).join('\n')
  )
})

function resetCreateSelections() {
  for (const key of Object.keys(notes)) delete notes[key]
  for (const key of Object.keys(selected)) delete selected[key]
  for (const key of Object.keys(retrySelected)) delete retrySelected[key]
  for (const key of Object.keys(rowModels)) delete rowModels[key]
  for (const key of Object.keys(referenceImages)) delete referenceImages[key]
  for (const row of subtemplateRows.value) {
    if (row.id) {
      notes[row.id] = ''
      selected[row.id] = false
      rowModels[row.id] = createForm.model
      referenceImages[row.id] = ''
    }
  }
}

function handleTemplateChange() {
  resetCreateSelections()
}

function syncRowModelsToDefault() {
  for (const row of subtemplateRows.value) {
    if (row.id) rowModels[row.id] = createForm.model
  }
}

function toggleAllSubtemplates(checked: unknown) {
  const value = Boolean(checked)
  for (const row of selectableRows.value) {
    if (row.id) selected[row.id] = value
  }
}

function handleColumnResizeStart(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  const headerCell = target?.closest('th') as HTMLElement | null
  if (!headerCell) return
  const rect = headerCell.getBoundingClientRect()
  if (event.clientX < rect.right - 8) return

  if (resizeHintTimer) clearTimeout(resizeHintTimer)
  removeResizeListeners?.()
  const startX = event.clientX
  const startWidth = rect.width
  resizeHint.visible = true
  resizeHint.width = Math.round(startWidth)
  resizeHint.x = Math.min(window.innerWidth - 70, event.clientX + 8)
  resizeHint.y = Math.max(8, rect.top - 30)

  const handleMove = (moveEvent: MouseEvent) => {
    resizeHint.width = Math.max(40, Math.round(startWidth + moveEvent.clientX - startX))
    resizeHint.x = Math.min(window.innerWidth - 70, Math.max(8, moveEvent.clientX + 8))
  }
  const handleUp = () => {
    removeResizeListeners?.()
    removeResizeListeners = null
    resizeHintTimer = setTimeout(() => {
      resizeHint.visible = false
    }, 500)
  }
  removeResizeListeners = () => {
    document.removeEventListener('mousemove', handleMove)
    document.removeEventListener('mouseup', handleUp)
  }
  document.addEventListener('mousemove', handleMove, { passive: true })
  document.addEventListener('mouseup', handleUp)
}

async function initializeCreate() {
  detail.value = null
  resultUrls.value = {}
  createForm.asset_types = isProductCreate.value ? ['image', 'aplus', 'video'] : ['image']
  templates.value = await fetchActiveTemplates()

  const results = await Promise.allSettled([
    fetchDefaultImageModel(),
    fetchSupportedMarketplaces(),
    fetchMaxCompetitorImages(),
    fetchReferenceImageLimit(),
    fetchOutputResolution(),
    fetchAccountCenter()
  ])
  const [model, marketplaces, competitorLimit, refLimit, resolution, accountInfo] = results
  if (model.status === 'fulfilled') createForm.model = model.value
  if (marketplaces.status === 'fulfilled') {
    supportedMarketplaces.value = marketplaces.value
    if (supportedMarketplaces.value.length && !supportedMarketplaces.value.includes(createForm.marketplace)) {
      createForm.marketplace = supportedMarketplaces.value[0]
    }
  }
  if (competitorLimit.status === 'fulfilled') {
    maxCompetitorImages.value = competitorLimit.value
  }
  if (refLimit.status === 'fulfilled') referenceImageLimit.value = refLimit.value
  if (resolution.status === 'fulfilled') {
    outputWidth.value = resolution.value.width
    outputHeight.value = resolution.value.height
  }
  if (accountInfo.status === 'fulfilled') {
    remainingQuota.value = Number(accountInfo.value.remaining_quota)
  }

  if (!createForm.template_id && parentTemplates.value.length) {
    const def = parentTemplates.value.find((item) => item.is_default) ?? parentTemplates.value[0]
    createForm.template_id = def.id
  }
  resetCreateSelections()
}

function populateDetailFields(taskDetail: NonNullable<typeof detail.value>) {
  for (const key of Object.keys(notes)) delete notes[key]
  for (const key of Object.keys(selected)) delete selected[key]
  for (const key of Object.keys(retrySelected)) delete retrySelected[key]
  for (const key of Object.keys(rowModels)) delete rowModels[key]
  for (const key of Object.keys(referenceImages)) delete referenceImages[key]
  const sourceNotes = taskDetail.subtemplate_notes ?? {}
  const sourceModels = taskDetail.subtemplate_models ?? {}
  const sourceReferenceImages = taskDetail.subtemplate_reference_images ?? {}
  const sourceSelectedIds = new Set(taskDetail.subtemplate_ids ?? [])
  for (const [key, value] of Object.entries(sourceNotes)) notes[key] = value
  for (const row of subtemplateRows.value) {
    if (row.id) {
      if (notes[row.id] === undefined) notes[row.id] = ''
      selected[row.id] = sourceSelectedIds.has(row.id)
      rowModels[row.id] =
        sourceModels[row.id] || taskDetail.model || createForm.model
      referenceImages[row.id] = sourceReferenceImages[row.id] ?? ''
    }
  }

  populateProductForm(taskDetail)
}

function populateProductForm(taskDetail: NonNullable<typeof detail.value>) {
  productForm.asin = taskDetail.asin ?? ''
  productForm.marketplace = taskDetail.marketplace ?? 'US'
  productForm.selling_points = taskDetail.selling_points ?? ''
  productForm.product_title = taskDetail.product_title ?? ''
  productForm.brand_name = taskDetail.brand_name ?? ''
  productForm.product_bullets_text = (taskDetail.product_bullets ?? []).join('\n')
  productForm.product_images_text = (taskDetail.product_images ?? []).join('\n')
}

async function resolveDetailResultUrls(taskDetail: NonNullable<typeof detail.value>) {
  const succeededResults = (taskDetail.results ?? []).filter(
    (item) => item.status !== 'failed' && Boolean(getResultThumbnailPath(item))
  )
  const urls = await resolveTaskResultUrls(
    succeededResults.map((item) => getResultThumbnailPath(item) as string)
  )
  resultUrls.value = {}
  succeededResults.forEach((result, index) => {
    resultUrls.value[result.id] = urls[index] ?? (result.image_path as string)
  })
}

async function initializeDetail() {
  const [taskDetail, allTemplates, marketplaces] = await Promise.all([
    fetchTaskDetail(taskId.value),
    fetchAllTemplates(),
    fetchSupportedMarketplaces().catch(() => [] as string[])
  ])
  detail.value = taskDetail
  templates.value = allTemplates
  const list = Array.isArray(marketplaces) ? [...marketplaces] : []
  if (taskDetail.marketplace && !list.includes(taskDetail.marketplace)) {
    list.push(taskDetail.marketplace)
  }
  supportedMarketplaces.value = list
  populateDetailFields(taskDetail)
  if (hasPendingSubtemplate.value) triggerTaskProcessor()
  await resolveDetailResultUrls(taskDetail)
  scheduleTaskPoll()
}

async function initialize() {
  loading.value = true
  try {
    if (isCreate.value) {
      await initializeCreate()
    } else {
      await initializeDetail()
    }
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '加载失败')
  } finally {
    loading.value = false
  }
}

function scheduleTaskPoll() {
  if (taskPollTimer) clearTimeout(taskPollTimer)
  taskPollTimer = null
  if (isCreate.value || !hasPendingSubtemplate.value) return
  taskPollTimer = setTimeout(() => {
    void refreshDetailSilently()
  }, 6000)
}

async function refreshDetailSilently() {
  if (isCreate.value || detailRefreshInFlight) return
  detailRefreshInFlight = true
  const preserveProductEdits = productDirty.value
  try {
    const taskDetail = await fetchTaskDetail(taskId.value)
    detail.value = taskDetail
    if (!preserveProductEdits) populateProductForm(taskDetail)
    if (hasPendingSubtemplate.value) triggerTaskProcessor()
    await resolveDetailResultUrls(taskDetail)
  } catch {
    // 静默刷新失败时不打断当前编辑，下一轮继续尝试。
  } finally {
    detailRefreshInFlight = false
    scheduleTaskPoll()
  }
}

function resultFor(row: unknown, index: number): DetailResult | undefined {
  const current = row as SubtemplateRow
  const results = detail.value?.results ?? []
  if (current.id) {
    const exactResults = results.filter((item) => item.subtemplate_id === current.id)
    const exact =
      exactResults.find((item) => item.status !== 'failed' && Boolean(item.image_path)) ??
      exactResults[0]
    if (exact) return exact
    const legacy = results[index]
    if (legacy && !legacy.subtemplate_id) return legacy
    return undefined
  }
  return results[index]
}

/** 任务级图片进度按当前开关选中的子模板计算，每张成功结果计 1。 */
const imageProgress = computed(() => {
  if (!detail.value) return { done: 0, total: 0 }
  const activeRows = subtemplateRows.value
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => !isInactiveRow(row))
  const done = activeRows.filter(({ row, index }) => {
    const result = resultFor(row, index)
    return Boolean(result && result.status !== 'failed' && result.image_path)
  }).length
  return { done, total: activeRows.length }
})

const overviewItems = computed<OverviewItem[]>(() =>
  subtemplateRows.value.map((row, index) => {
    const result = resultFor(row, index)
    const url =
      result && result.status !== 'failed' && !isInactiveRow(row)
        ? resultUrls.value[result.id]
        : undefined
    return { row, index, result, url }
  })
)

function firstMissingIndex(): number {
  return subtemplateRows.value.findIndex((row, index) => !resultFor(row, index))
}

function rowActualCost(row: unknown, index: number): number {
  if (isCreate.value || !detail.value) return 0
  const current = row as SubtemplateRow
  const events = detail.value.cost_events ?? []
  const exact = current.id
    ? events.filter((event) => event.subtemplate_id === current.id)
    : []
  const legacy = events.filter((event) => !event.subtemplate_id)
  const eventCost =
    exact.reduce((sum, event) => sum + Number(event.amount ?? 0), 0) +
    Number(legacy[index]?.amount ?? 0)
  if (eventCost > 0) return eventCost
  const result = resultFor(row, index)
  return result ? calcImageCost(result.model, result.reference_count) : 0
}

function rowStatus(row: unknown, index: number): string {
  const current = row as SubtemplateRow
  const result = resultFor(row, index)
  if (result) return result.status === 'failed' ? 'failed' : 'succeeded'
  const redoIds = detail.value?.redo_subtemplate_ids?.length
    ? detail.value.redo_subtemplate_ids
    : detail.value?.redo_subtemplate_id
      ? [detail.value.redo_subtemplate_id]
      : []
  if (redoIds.length) {
    const redoSet = new Set(redoIds)
    if (current.id && redoSet.has(current.id)) return 'queued'
    return 'failed'
  }
  if (detail.value?.status === 'generating') {
    return firstMissingIndex() === index ? 'generating' : 'queued'
  }
  if (detail.value?.status === 'queued' || detail.value?.status === 'pending_fetch') return 'queued'
  if (detail.value?.status === 'fetching') return 'fetching'
  if (detail.value?.status === 'failed') return 'failed'
  return 'waiting'
}

function rowError(row: unknown, index: number): string {
  const result = resultFor(row, index)
  if (result?.status === 'failed') return result.error_message ?? '生成失败'
  return '—'
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function safeFileName(name: string, index: number): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'image'
  return `${String(index + 1).padStart(2, '0')}-${cleaned}`
}

async function openResultPreview(resultId: string | undefined) {
  if (!resultId || previewOpening.value) return
  const entries = previewEntries.value
  const initialIndex = entries.findIndex((entry) => entry.id === resultId)
  if (initialIndex < 0) return
  previewOpening.value = true
  try {
    const urls = await resolveTaskResultUrls(entries.map((entry) => entry.originalPath))
    previewViewerUrls.value = urls
    previewViewerIndex.value = initialIndex
    previewViewerVisible.value = true
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '原图加载失败')
  } finally {
    previewOpening.value = false
  }
}

async function originalResultUrl(result: DetailResult): Promise<string | null> {
  const originalPath = getResultOriginalPath(result)
  if (!originalPath) return null
  const [url] = await resolveTaskResultUrls([originalPath])
  return url || null
}

async function downloadSingle(row: unknown, index: number) {
  const current = row as SubtemplateRow
  const result = resultFor(row, index)
  if (!result) return
  let url: string | null = null
  try {
    url = await originalResultUrl(result)
  } catch {
    url = null
  }
  if (!url) {
    ElMessage.warning('图片地址尚未就绪')
    return
  }
  try {
    const resp = await fetch(url)
    if (!resp.ok) throw new Error(String(resp.status))
    const blob = await resp.blob()
    const ext = blob.type.includes('jpeg') ? 'jpg' : 'png'
    downloadBlob(blob, `${safeFileName(current.name, index)}.${ext}`)
  } catch {
    window.open(url, '_blank')
  }
}

async function downloadBatch() {
  const entries = previewEntries.value
  if (!entries.length) {
    ElMessage.warning('暂无结果图片可下载')
    return
  }
  downloadingZip.value = true
  try {
    const zip = new JSZip()
    const originalUrls = await resolveTaskResultUrls(
      entries.map((entry) => entry.originalPath)
    )
    const files = await Promise.all(
      entries.map(async (entry, entryIndex) => {
        const originalUrl = originalUrls[entryIndex]
        if (!originalUrl) throw new Error(`第 ${entry.index + 1} 张图片地址尚未就绪`)
        const resp = await fetch(originalUrl)
        if (!resp.ok) throw new Error(`第 ${entry.index + 1} 张图片下载失败`)
        return { entry, blob: await resp.blob() }
      })
    )
    for (const { entry, blob } of files) {
      const ext = blob.type.includes('jpeg') ? 'jpg' : 'png'
      zip.file(`${safeFileName(entry.name, entry.index)}.${ext}`, blob)
    }
    downloadBlob(await zip.generateAsync({ type: 'blob' }), `task-${taskId.value}-images.zip`)
    ElMessage.success(`已打包 ${files.length} 张图片`)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '下载失败')
  } finally {
    downloadingZip.value = false
  }
}

function productPayload() {
  return {
    product_title: productForm.product_title.trim(),
    brand_name: productForm.brand_name.trim(),
    product_bullets: productForm.product_bullets_text
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean),
    product_images: productForm.product_images_text
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean)
  }
}

function detailUpdatePayload() {
  return {
    ...productPayload(),
    asin: productForm.asin.trim(),
    marketplace: productForm.marketplace,
    selling_points: productForm.selling_points.trim()
  }
}

function notesPayload(): Record<string, string> {
  const payload: Record<string, string> = {}
  for (const row of subtemplateRows.value) {
    if (row.id && (notes[row.id] ?? '').trim()) payload[row.id] = notes[row.id].trim()
  }
  return payload
}

function modelsPayload(): Record<string, string> {
  const payload: Record<string, string> = {}
  for (const row of subtemplateRows.value) {
    if (row.id && rowModels[row.id]) payload[row.id] = rowModels[row.id]
  }
  return payload
}

function referenceImagesPayload(): Record<string, string> {
  const payload: Record<string, string> = {}
  for (const row of subtemplateRows.value) {
    if (!row.id) continue
    const url = (referenceImages[row.id] ?? '').trim()
    if (url) payload[row.id] = url
  }
  return payload
}

function requestReferenceUpload(row: unknown) {
  const current = row as SubtemplateRow
  if (!current.id) return
  pendingReferenceRowId.value = current.id
  referenceFileInput.value?.click()
}

async function handleReferenceFile(event: Event) {
  const input = event.target as HTMLInputElement
  const rowId = pendingReferenceRowId.value
  const file = input.files?.[0]
  pendingReferenceRowId.value = null
  input.value = ''
  if (!rowId || !file) return
  try {
    const url = await uploadReferenceImage(file)
    referenceImages[rowId] = url
    ElMessage.success('纠正参考图已上传')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '上传失败')
  }
}

async function handleReferenceUrl(row: unknown) {
  const current = row as SubtemplateRow
  if (!current.id) return
  try {
    const { value } = await ElMessageBox.prompt('请输入纠正参考图的图片 URL', '纠正参考图', {
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      inputValue: referenceImages[current.id] ?? ''
    })
    referenceImages[current.id] = value.trim()
  } catch {
    // 取消
  }
}

function removeReferenceImage(row: unknown) {
  const current = row as SubtemplateRow
  if (current.id) referenceImages[current.id] = ''
}

function openRowPrompt(row: unknown, index: number): void {
  if (!detail.value) return
  const current = row as SubtemplateRow
  const stored = current.id ? detail.value.subtemplate_prompts?.[current.id] : undefined
  if (stored) {
    const child = current.id ? templates.value.find((item) => item.id === current.id) : null
    activePromptTitle.value = `AI指令 - ${child?.name ?? current.name}`
    activePromptText.value = stored
    showPrompt.value = true
    return
  }
  const parent = detail.value.template_id
    ? templates.value.find((item) => item.id === detail.value!.template_id)
    : null
  const child = current.id ? templates.value.find((item) => item.id === current.id) : null
  const note = current.id ? (notes[current.id] ?? '').trim() : ''
  const hasCustomNoteVariable = Boolean(parent?.content?.includes('{{自定义要求}}'))
  const childContent = child
    ? hasCustomNoteVariable
      ? child.content
      : `${child.content}${note ? `\n\n【自定义要求】\n${note}` : ''}`
    : ''
  const bullets = productForm.product_bullets_text
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
  const images = productForm.product_images_text
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)

  const promptBase = assemblePrompt(parent?.content ?? null, {
    title: productForm.product_title.trim(),
    brand_name: productForm.brand_name.trim(),
    bullets,
    images,
    compliance_redlines: parent?.compliance_redlines ?? '',
    all_selling_points: productForm.selling_points,
    image_count: subtemplateRows.value.length,
    asin: detail.value.asin,
    marketplace: detail.value.marketplace,
    subtemplate_content: childContent,
    custom_note: note,
    correction_image: current.id ? referenceImages[current.id] ?? '' : ''
  })

  activePromptTitle.value = `AI指令 - ${child?.name ?? current.name}`
  activePromptText.value =
    `${promptBase}\n\n` +
    `（本次只生成第 ${index + 1}/${subtemplateRows.value.length} 张图，对应图序：` +
    `${child?.name ?? current.name}，请严格按照上面规则执行）`
  showPrompt.value = true
}

function firstGenerationText(row: {
  first_started_at: string | null
  first_completed_at: string | null
}): string {
  return formatDurationMs(diffMs(row.first_started_at, row.first_completed_at))
}

function firstQueueText(row: {
  created_at: string
  first_completed_at: string | null
}): string {
  return formatDurationMs(diffMs(row.created_at, row.first_completed_at))
}

function firstAverageText(row: {
  first_started_at: string | null
  first_completed_at: string | null
  image_count: number
}): string {
  return formatDurationMs(
    avgGenerationMs(row.first_started_at, row.first_completed_at, row.image_count)
  )
}

async function submitCreate() {
  if (!createForm.msku.trim()) {
    ElMessage.warning('请输入 MSKU')
    return
  }
  if (!createForm.asin.trim()) {
    ElMessage.warning('请输入 ASIN')
    return
  }
  if (imageRequested.value && !createForm.template_id) {
    ElMessage.warning('请选择指令模板')
    return
  }
  if (imageRequested.value && !createForm.model) {
    ElMessage.warning('请选择模型')
    return
  }
  if (imageRequested.value && selectedChildren.value.length && !selectedSubtemplateIds.value.length) {
    ElMessage.warning('请至少勾选一张要生成的图片')
    return
  }
  const product = productPayload()
  if (product.product_images.length > maxCompetitorImages.value) {
    ElMessage.warning(`竞品图片最多 ${maxCompetitorImages.value} 张`)
    return
  }
  if (
    hasCostEstimate.value &&
    remainingQuota.value !== null &&
    costEstimate.value.totalMax > remainingQuota.value
  ) {
    try {
      await ElMessageBox.confirm(
        `本月剩余额度 ¥${remainingQuota.value.toFixed(2)}，本次任务预估最高 ¥${costEstimate.value.totalMax.toFixed(2)}。是否前往账号中心申请加量包？`,
        '额度不足',
        {
          confirmButtonText: '前往账号中心',
          cancelButtonText: '暂不提交',
          type: 'warning'
        }
      )
      await router.push('/account')
    } catch {
      // 用户留在当前页面继续修改
    }
    return
  }

  try {
    const mskuExists = await checkMskuExists(createForm.msku)
    if (mskuExists) {
      ElMessageBox.alert('此MSKU已存在递交记录，请检查后重做', 'MSKU 重复', {
        confirmButtonText: '知道了',
        type: 'warning',
        closeOnClickModal: false,
        closeOnPressEscape: false,
        showClose: false
      })
      return
    }
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'MSKU 校验失败')
    return
  }

  submitting.value = true
  try {
    const id = await createTask({
      msku: createForm.msku,
      asin: createForm.asin,
      marketplace: createForm.marketplace,
      selling_points: createForm.selling_points,
      asset_types: createForm.asset_types,
      template_id: createForm.template_id,
      subtemplate_ids: selectedChildren.value.length ? selectedSubtemplateIds.value : [],
      subtemplate_notes: notesPayload(),
      subtemplate_models: modelsPayload(),
      subtemplate_reference_images: referenceImagesPayload(),
      model: createForm.model,
      estimated_cost: hasCostEstimate.value ? costEstimate.value.totalMax : 0,
      ...product
    })
    ElMessage.success(isProductCreate.value ? '产品已创建' : '任务已提交')
    await router.replace(isProductCreate.value ? '/products' : `/tasks/${id}`)
  } catch (e) {
    const message = e instanceof Error ? e.message : '提交失败'
    if (message.includes('23505') || message.includes('idx_tasks_msku_unique')) {
      ElMessageBox.alert('此MSKU已存在递交记录，请检查后重做', 'MSKU 重复', {
        confirmButtonText: '知道了',
        type: 'warning',
        closeOnClickModal: false,
        closeOnPressEscape: false,
        showClose: false
      })
    } else {
      ElMessage.error(message)
    }
  } finally {
    submitting.value = false
  }
}

async function saveAll() {
  if (!detail.value) return
  if (hasPendingSubtemplate.value) {
    ElMessage.warning('任务正在处理中，暂不能保存')
    return
  }
  if (!productForm.asin.trim()) {
    ElMessage.warning('竞品ASIN不能为空')
    return
  }
  if (!productForm.marketplace) {
    ElMessage.warning('请选择竞品站点')
    return
  }
  const product = detailUpdatePayload()
  if (product.product_images.length > maxCompetitorImages.value) {
    ElMessage.warning(`竞品图片最多 ${maxCompetitorImages.value} 张`)
    return
  }

  savingTask.value = true
  try {
    if (productEditable.value && productDirty.value) {
      await updateTaskProductData(detail.value.id, product)
    }
    await updateTaskSubtemplateModels(detail.value.id, modelsPayload())
    await updateTaskSubtemplateNotes(detail.value.id, notesPayload())
    await updateTaskSubtemplateReferenceImages(detail.value.id, referenceImagesPayload())
    const storedIds = detail.value.subtemplate_ids ?? []
    const storedSet = new Set(storedIds)
    const nextIds = selectedSubtemplateIds.value
    const idsChanged =
      nextIds.length !== storedIds.length || nextIds.some((id) => !storedSet.has(id))
    if (idsChanged) {
      await updateTaskSubtemplateIds(detail.value.id, nextIds)
    }
    ElMessage.success('任务已保存')
    await initialize()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存失败')
  } finally {
    savingTask.value = false
  }
}

async function handlePrimaryAction() {
  if (isCreate.value) {
    await submitCreate()
  } else {
    await saveAll()
  }
}

async function handleFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  if (!files.length) return
  uploading.value = true
  try {
    const existing = productForm.product_images_text
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean)
    const remaining = maxCompetitorImages.value - existing.length
    if (remaining <= 0) {
      ElMessage.warning(`竞品图片最多 ${maxCompetitorImages.value} 张`)
      return
    }
    const accepted = files.slice(0, remaining)
    const urls: string[] = []
    for (const file of accepted) urls.push(await uploadReferenceImage(file))
    productForm.product_images_text = [...existing, ...urls].join('\n')
    ElMessage.success(`已上传 ${urls.length} 张图片`)
    if (files.length > accepted.length) {
      ElMessage.warning(`超过 ${maxCompetitorImages.value} 张的部分未上传`)
    }
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '上传失败')
  } finally {
    uploading.value = false
    input.value = ''
  }
}

async function handleRetryRow(row: unknown) {
  const current = row as SubtemplateRow
  if (!current.id || !detail.value) return
  try {
    await ElMessageBox.confirm(
      `只重新生成「${current.name}」这一张图，可能产生模型调用费用。确定继续吗？`,
      '单张重做确认',
      { type: 'warning' }
    )
  } catch {
    return
  }
  try {
    if (!productForm.asin.trim()) {
      ElMessage.warning('竞品ASIN不能为空')
      return
    }
    if (!productForm.marketplace) {
      ElMessage.warning('请选择竞品站点')
      return
    }
    if (productEditable.value && productDirty.value) {
      await updateTaskProductData(detail.value.id, detailUpdatePayload())
    }
    await updateTaskSubtemplateModels(detail.value.id, modelsPayload())
    await updateTaskSubtemplateNotes(detail.value.id, notesPayload())
    await updateTaskSubtemplateReferenceImages(detail.value.id, referenceImagesPayload())
    await retryTaskImage(detail.value.id, current.id)
    ElMessage.success('已重新排队生成该张图片')
    await initialize()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '单张重做失败')
  }
}

function toggleAllRetryRows(checked: unknown) {
  const value = Boolean(checked)
  for (const row of retrySelectableRows.value) {
    if (row.id) retrySelected[row.id] = value
  }
}

async function handleRetrySelected() {
  if (!detail.value || !retrySelectedIds.value.length) return
  try {
    await ElMessageBox.confirm(
      `将同时重新生成选中的 ${retrySelectedIds.value.length} 张图片，系统会按顺序逐张执行，可能产生多笔模型调用费用。确定继续吗？`,
      '批量重做确认',
      { type: 'warning' }
    )
  } catch {
    return
  }
  try {
    if (!productForm.asin.trim()) {
      ElMessage.warning('竞品ASIN不能为空')
      return
    }
    if (!productForm.marketplace) {
      ElMessage.warning('请选择竞品站点')
      return
    }
    if (productEditable.value && productDirty.value) {
      await updateTaskProductData(detail.value.id, detailUpdatePayload())
    }
    await updateTaskSubtemplateModels(detail.value.id, modelsPayload())
    await updateTaskSubtemplateNotes(detail.value.id, notesPayload())
    await updateTaskSubtemplateReferenceImages(detail.value.id, referenceImagesPayload())
    await retryTaskImages(detail.value.id, retrySelectedIds.value)
    ElMessage.success(`已将 ${retrySelectedIds.value.length} 张图片加入重做队列`)
    await initialize()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '批量重做失败')
  }
}

watch(taskId, initialize, { immediate: true })

function scrollToProductSection(key: string) {
  activeProductSection.value = key
  document.getElementById(`product-section-${key}`)?.scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  })
}

function setupProductSectionObserver() {
  productSectionObserver?.disconnect()
  productSectionObserver = null
  if (!isProductCreate.value || typeof IntersectionObserver === 'undefined') return
  productSectionObserver = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
      const key = visible?.target.id.replace('product-section-', '')
      if (key) activeProductSection.value = key
    },
    { rootMargin: '-110px 0px -55% 0px', threshold: [0.1, 0.35, 0.7] }
  )
  for (const section of productCreateSections) {
    const element = document.getElementById(`product-section-${section.key}`)
    if (element) productSectionObserver.observe(element)
  }
}

onMounted(() => {
  void nextTick(() => {
    updateStickyOffsets()
    setupProductSectionObserver()
  })
  if (typeof ResizeObserver !== 'undefined') {
    stickyResizeObserver = new ResizeObserver(() => updateStickyOffsets())
    if (workspaceRef.value) stickyResizeObserver.observe(workspaceRef.value)
  }
})

onBeforeUnmount(() => {
  if (resizeHintTimer) clearTimeout(resizeHintTimer)
  if (taskPollTimer) clearTimeout(taskPollTimer)
  stickyResizeObserver?.disconnect()
  productSectionObserver?.disconnect()
  removeResizeListeners?.()
})
</script>

<template>
  <div
    ref="workspaceRef"
    v-loading="loading"
    class="task-workspace"
    :class="{
      'detail-workspace': !isCreate,
      'product-create-workspace': isProductCreate
    }"
  >
    <div class="detail-toolbar">
      <el-button
        size="small"
        @click="router.push(
          isProductCreate
            ? '/products'
            : isFromProductOverview
              ? `/products/${route.params.id}`
              : '/tasks'
        )"
      >
        {{ isProductCreate || isFromProductOverview ? '返回产品管理' : '返回列表' }}
      </el-button>
      <span class="title">
        {{ isCreate ? '新建产品' : '图片任务' }}
      </span>
      <div class="head-actions">
        <el-button
          type="primary"
          size="small"
          :loading="isCreate ? submitting : savingTask"
          :disabled="!canSaveTask"
          @click="handlePrimaryAction"
        >
          {{ isCreate ? (isProductCreate ? '创建产品' : '提交任务') : '保存任务' }}
        </el-button>
      </div>
    </div>

    <aside v-if="isProductCreate" class="form-anchor-nav">
      <button
        v-for="section in productCreateSections"
        :key="section.key"
        class="form-anchor-item"
        :class="{ 'is-active': activeProductSection === section.key }"
        @click="scrollToProductSection(section.key)"
      >
        {{ section.title }}
      </button>
    </aside>

    <el-card
      v-if="isCreate"
      :id="isProductCreate ? 'product-section-basic' : undefined"
      shadow="never"
      class="section-card"
    >
      <template #header><span class="section-title">基础信息</span></template>
      <el-form label-position="top">
        <div class="form-subsection-title">三项共用</div>
        <el-row :gutter="16">
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="MSKU" required>
              <el-input v-model="createForm.msku" placeholder="例如 ABC-001" clearable />
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="竞品ASIN" required>
              <el-input v-model="createForm.asin" placeholder="例如 B0XXXXXXXX" clearable />
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="竞品站点" required>
              <el-select v-model="createForm.marketplace" filterable default-first-option style="width: 100%">
                <el-option
                  v-for="item in marketplaceOptions"
                  :key="item.value"
                  :value="item.value"
                  :label="item.label"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :xs="24">
            <el-form-item label="竞品卖点补充（可选，每行一条）">
              <el-input
                v-model="createForm.selling_points"
                type="textarea"
                :autosize="{ minRows: 1, maxRows: 6 }"
                placeholder="竞品需要补充或重点强调的卖点"
              />
            </el-form-item>
          </el-col>
        </el-row>
        <div class="form-subsection-title">图片专用</div>
        <el-row :gutter="16">
          <el-col v-if="imageRequested" :xs="24" :sm="12" :md="8">
            <el-form-item label="图片指令模板" required>
              <el-select
                v-model="createForm.template_id"
                style="width: 100%"
                @change="handleTemplateChange"
              >
                <el-option
                  v-for="tpl in parentTemplates"
                  :key="tpl.id"
                  :value="tpl.id"
                  :label="tpl.name + (tpl.is_default ? '（默认）' : '')"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col v-if="imageRequested" :xs="24" :sm="12" :md="8">
            <el-form-item label="图片Ai模型" required>
              <el-select
                v-model="createForm.model"
                filterable
                style="width: 100%"
                @change="syncRowModelsToDefault"
              >
                <el-option
                  v-for="item in modelOptions"
                  :key="item.value"
                  :value="item.value"
                  :label="item.label"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col v-if="imageRequested" :xs="24" :sm="12" :md="8">
            <el-form-item label="预计成本">
              <div class="cost-line">
                <span class="cost-amount" :class="{ 'is-empty': !hasCostEstimate }">{{ costText }}</span>
                <el-tag v-if="hasCostEstimate" size="small" type="info" effect="plain">
                  {{ costModelLabel }}
                </el-tag>
              </div>
              <div
                v-if="remainingQuota !== null"
                class="limit-hint"
                :class="{ danger: hasCostEstimate && costEstimate.totalMax > remainingQuota }"
              >
                本月剩余额度 ¥{{ remainingQuota.toFixed(2) }}
              </div>
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
    </el-card>

    <el-card v-else-if="detail" shadow="never" class="section-card base-info-card">
      <template #header><span class="section-title">基础信息</span></template>
      <div class="base-info-groups">
        <section class="base-info-group">
          <div class="base-info-group-title">三项共用</div>
          <div class="base-info-grid base-info-grid--common">
            <div class="base-info-cell">
              <span class="bi-label">MSKU</span>
              <span class="bi-value">{{ detail.msku || '—' }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">竞品ASIN</span>
              <span class="bi-value">{{ detail.asin }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">竞品站点</span>
              <span class="bi-value">{{ formatMarketplaceLabel(detail.marketplace) }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">递交人</span>
              <span class="bi-value">{{ detail.submitter_name || detail.creator_name || '—' }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">项目总状态</span>
              <span class="bi-value"><StatusTag :status="overallProjectStatus" /></span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">项目总进度</span>
              <span class="bi-value">{{ overallProjectProgress.done }} / {{ overallProjectProgress.total }}</span>
            </div>
          </div>
        </section>

        <section class="base-info-group">
          <div class="base-info-group-title">图片专用</div>
          <div class="base-info-grid base-info-grid--image">
            <div class="base-info-cell">
              <span class="bi-label">图片状态</span>
              <span class="bi-value">
                <StatusTag v-if="projectStatus(detail, 'image')" :status="projectStatus(detail, 'image')" />
                <span v-else>—</span>
              </span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">图片进度</span>
              <span class="bi-value">{{ imageProgress.done }} / {{ imageProgress.total }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">图片AI模型</span>
              <span class="bi-value">{{ formatDoubaoModelLabel(detail.model) }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">图片指令模板</span>
              <span class="bi-value">{{ detail.template_name || '—' }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">图片数量</span>
              <span class="bi-value">{{ detail.image_count || subtemplateRows.length }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">图片实际成本</span>
              <span class="bi-value">{{ formatMoney(Number(detail.actual_cost ?? 0)) }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">首次创建时间</span>
              <span class="bi-value">{{ formatDateTime(detail.created_at) }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">首次结束时间</span>
              <span class="bi-value">{{ formatDateTime(detail.first_completed_at) }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">首次生成耗时</span>
              <span class="bi-value">{{ firstGenerationText(detail) }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">首次排队耗时</span>
              <span class="bi-value">{{ firstQueueText(detail) }}</span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">平均生成时间</span>
              <span class="bi-value">{{ firstAverageText(detail) }}</span>
            </div>
          </div>
        </section>

        <section class="base-info-group">
          <div class="base-info-group-title">A+专用</div>
          <div class="base-info-grid base-info-grid--pair">
            <div class="base-info-cell">
              <span class="bi-label">A+状态</span>
              <span class="bi-value">
                <StatusTag v-if="projectStatus(detail, 'aplus')" :status="projectStatus(detail, 'aplus')" />
                <span v-else>—</span>
              </span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">A+数量</span>
              <span class="bi-value">0</span>
            </div>
          </div>
        </section>

        <section class="base-info-group">
          <div class="base-info-group-title">视频专用</div>
          <div class="base-info-grid base-info-grid--pair">
            <div class="base-info-cell">
              <span class="bi-label">视频状态</span>
              <span class="bi-value">
                <StatusTag v-if="projectStatus(detail, 'video')" :status="projectStatus(detail, 'video')" />
                <span v-else>—</span>
              </span>
            </div>
            <div class="base-info-cell">
              <span class="bi-label">视频数量</span>
              <span class="bi-value">0</span>
            </div>
          </div>
        </section>
      </div>
    </el-card>

    <el-card v-if="isCreate || detail" shadow="never" class="section-card competitor-card">
      <template #header>
        <div class="section-head collapsible-head" @click="productPanelOpen = !productPanelOpen">
          <el-icon class="collapse-icon">
            <ArrowDown v-if="productPanelOpen" />
            <ArrowRight v-else />
          </el-icon>
          <span>竞品资料</span>
          <span class="collapse-hint">&gt; 点击展开 / 收起</span>
        </div>
      </template>
      <div v-show="productPanelOpen">
        <div class="field-hint section-tip">
          {{ isCreate
            ? '全部留空时后台自动抓取；填写任意资料后跳过前台抓取，可直接生成。'
            : productEditable
              ? '全部留空时后台自动抓取；填写任意资料后跳过前台抓取，可直接生成。'
              : '任务正在处理中，当前竞品资料仅可查看。'
          }}
        </div>
        <el-form label-position="top" :disabled="!productEditable">
          <el-row v-if="isCreate" :gutter="16">
            <el-col :xs="24" :md="8">
              <el-form-item label="竞品品牌名">
                <el-input v-model="productForm.brand_name" placeholder="例如 Braun" clearable />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="16">
              <el-form-item label="竞品标题">
                <el-input v-model="productForm.product_title" type="textarea" :rows="2" placeholder="填写竞品标题" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item label="竞品五点描述（每行一条）">
                <el-input v-model="productForm.product_bullets_text" type="textarea" :rows="6" placeholder="每行一条五点描述" />
              </el-form-item>
            </el-col>
            <el-col :xs="24" :md="12">
              <el-form-item :label="`竞品图片 URL（最多 ${maxCompetitorImages} 张，每行一个）`">
                <el-input
                  v-model="productForm.product_images_text"
                  type="textarea"
                  :rows="6"
                  :placeholder="`每行一个图片 URL，最多 ${maxCompetitorImages} 张`"
                />
                <div class="image-action-row">
                  <span class="limit-hint" :class="{ danger: manualImageCount > maxCompetitorImages }">
                    已填写 {{ manualImageCount }} / {{ maxCompetitorImages }} 张
                  </span>
                  <el-button
                    size="small"
                    :icon="Upload"
                    :loading="uploading"
                    @click="fileInput?.click()"
                  >
                    上传本地图片
                  </el-button>
                </div>
              </el-form-item>
            </el-col>
          </el-row>
          <div v-else class="product-grid-two">
            <div class="product-col">
              <el-form-item label="竞品ASIN">
                <el-input v-model="productForm.asin" placeholder="例如 B0XXXXXXXX" clearable />
              </el-form-item>
              <el-form-item label="竞品站点">
                <el-select v-model="productForm.marketplace" filterable style="width: 100%">
                  <el-option
                    v-for="item in marketplaceOptions"
                    :key="item.value"
                    :value="item.value"
                    :label="item.label"
                  />
                </el-select>
              </el-form-item>
              <el-form-item label="竞品品牌名">
                <el-input v-model="productForm.brand_name" placeholder="例如 Braun" clearable />
              </el-form-item>
              <el-form-item label="竞品标题">
                <el-input v-model="productForm.product_title" type="textarea" :rows="3" placeholder="填写竞品标题" />
              </el-form-item>
            </div>
            <div class="product-col">
              <el-form-item :label="`竞品图片 URL（最多 ${maxCompetitorImages} 张，每行一个）`">
                <el-input
                  v-model="productForm.product_images_text"
                  type="textarea"
                  :rows="6"
                  :placeholder="`每行一个图片 URL，最多 ${maxCompetitorImages} 张`"
                />
                <div class="image-action-row">
                  <span class="limit-hint" :class="{ danger: manualImageCount > maxCompetitorImages }">
                    已填写 {{ manualImageCount }} / {{ maxCompetitorImages }} 张
                  </span>
                  <el-button
                    v-if="productEditable"
                    size="small"
                    :icon="Upload"
                    :loading="uploading"
                    @click="fileInput?.click()"
                  >
                    上传本地图片
                  </el-button>
                </div>
              </el-form-item>
              <el-form-item label="竞品五点描述（每行一条）">
                <el-input v-model="productForm.product_bullets_text" type="textarea" :rows="6" placeholder="每行一条五点描述" />
              </el-form-item>
            </div>
          </div>
          <el-form-item v-if="!isCreate" label="竞品卖点补充（可选，每行一条）">
            <el-input
              v-model="productForm.selling_points"
              type="textarea"
              :autosize="{ minRows: 1, maxRows: 6 }"
              placeholder="竞品需要补充或重点强调的卖点"
            />
          </el-form-item>
        </el-form>
        <input ref="fileInput" type="file" accept="image/*" multiple hidden @change="handleFiles" />
        <input ref="referenceFileInput" type="file" accept="image/*" hidden @change="handleReferenceFile" />
      </div>
    </el-card>

    <el-card v-if="detail" shadow="never" class="section-card image-overview-card">
      <template #header><span class="section-title">图片生成结果明细</span></template>
      <div class="image-overview-grid">
        <div v-for="item in overviewItems" :key="item.row.key" class="image-overview-item">
          <el-image
            v-if="item.url"
            :src="item.url"
            @click="openResultPreview(item.result?.id)"
            fit="cover"
            class="image-overview-thumb"
          />
          <div v-else class="image-overview-thumb image-overview-empty">
            <el-icon><Picture /></el-icon>
            <span>无图</span>
          </div>
          <div class="image-overview-meta">
            <span class="image-overview-name" :title="item.row.name">
              {{ item.index + 1 }}. {{ item.row.name }}
            </span>
          </div>
        </div>
      </div>
    </el-card>

    <el-card
      v-if="(!isCreate && detail) || (isCreate && imageRequested)"
      :id="isProductCreate ? 'product-section-image' : undefined"
      shadow="never"
      class="section-card subtemplate-card"
    >
      <template #header>
        <div class="section-head">
          <span>图片任务明细</span>
          <div class="head-actions">
            <span class="section-count">
              {{ isCreate
                ? `已选 ${selectedSubtemplateIds.length} / 共 ${subtemplateRows.length} 张`
                : `共 ${subtemplateRows.length} 张（已选 ${selectedSubtemplateIds.length} 张）`
              }}
            </span>
            <el-button
              v-if="!isCreate"
              type="warning"
              plain
              size="small"
              :disabled="!retrySelectedIds.length || taskProcessing"
              @click="handleRetrySelected"
            >
              批量重做{{ retrySelectedIds.length ? `（${retrySelectedIds.length}）` : '' }}
            </el-button>
            <el-button
              type="primary"
              size="small"
              :icon="Download"
              :loading="downloadingZip"
              :disabled="!previewEntries.length"
              @click="downloadBatch"
            >
              批量下载
            </el-button>
          </div>
        </div>
      </template>

      <div class="subtemplate-table-wrap" @mousedown="handleColumnResizeStart">
      <el-table
        :data="subtemplateRows"
        border
        class="subtemplate-table"
        :max-height="tableMaxHeight"
        :row-class-name="subtemplateRowClassName"
      >
        <el-table-column type="index" label="#" width="40" align="center" fixed="left" />
        <el-table-column label="图片名称" width="150" fixed="left">
          <template #default="{ row }">{{ row.name }}</template>
        </el-table-column>
        <el-table-column label="生成结果" width="140" align="center" fixed="left">
          <template #default="{ row, $index }">
            <el-image
              v-if="!isCreate && !isInactiveRow(row) && resultFor(row, $index) && resultFor(row, $index)!.status !== 'failed' && resultUrls[resultFor(row, $index)!.id]"
              :src="resultUrls[resultFor(row, $index)!.id]"
              @click="openResultPreview(resultFor(row, $index)!.id)"
              fit="cover"
              class="result-thumb"
            />
            <div v-else class="task-result-empty">
              <el-icon><Picture /></el-icon>
              <span>无图</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="自定义要求" width="240">
          <template #default="{ row }">
            <el-input
              v-if="row.id"
              v-model="notes[row.id]"
              type="textarea"
              :rows="2"
              resize="none"
              :placeholder="'例如：\n尺寸改成 20×8cm，剃须刀放置在简约清新浴室场景的白色沥水台上，机身紧凑精致、便携，清澈水流冲刷并淋在剃须刀表面，水珠清晰可见，柔和自然光，突出防水功能'"
              class="requirement-input"
            />
            <span v-else class="field-hint">独立模板暂不支持单图要求</span>
          </template>
        </el-table-column>
        <el-table-column label="纠正参考图" width="141" align="center">
          <template #default="{ row }">
            <div class="reference-cell">
              <el-image
                v-if="referenceImages[row.id]"
                :src="referenceImages[row.id]"
                :preview-src-list="[referenceImages[row.id]]"
                :z-index="4000"
                preview-teleported
                fit="cover"
                class="reference-thumb"
              />
              <div
                v-else
                class="reference-upload-box"
                title="上传本地图片"
                @click="requestReferenceUpload(row)"
              >
                <el-icon class="reference-upload-icon"><Plus /></el-icon>
                <span class="reference-upload-text">上传图片</span>
              </div>
              <div class="reference-actions">
                <el-button
                  v-if="referenceImages[row.id]"
                  link
                  type="primary"
                  size="small"
                  @click="requestReferenceUpload(row)"
                >
                  替换
                </el-button>
                <el-button link type="primary" size="small" @click="handleReferenceUrl(row)">
                  {{ referenceImages[row.id] ? 'URL' : 'URL 上传' }}
                </el-button>
                <el-button
                  v-if="referenceImages[row.id]"
                  link
                  type="danger"
                  size="small"
                  @click="removeReferenceImage(row)"
                >
                  移除
                </el-button>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column v-if="isCreate || detail" width="60" align="center">
          <template #header>
            <template v-if="isCreate">
              <el-checkbox
                class="task-switch"
                :model-value="allSelected"
                :indeterminate="partiallySelected"
                @change="toggleAllSubtemplates"
              >
                开关
              </el-checkbox>
            </template>
            <span v-else>开关</span>
          </template>
          <template #default="{ row, $index }">
            <el-checkbox
              v-if="row.id"
              class="task-switch"
              v-model="selected[row.id]"
              :disabled="!isCreate && Boolean(resultFor(row, $index))"
            />
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="MSKU" width="170">
          <template #default="{ row }">
            <span v-if="isCreate || isInactiveRow(row)">—</span>
            <span v-else>{{ detail?.msku || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="递交人" width="75">
          <template #default="{ row }">
            <span v-if="isCreate || isInactiveRow(row)">—</span>
            <span v-else>{{ detail?.submitter_name || detail?.creator_name || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="当前状态" width="90" align="center">
          <template #default="{ row, $index }">
            <span v-if="isCreate || isInactiveRow(row) || isDraftAddedRow(row)">—</span>
            <StatusTag v-else :status="rowStatus(row, $index)" />
          </template>
        </el-table-column>
        <el-table-column label="失败原因" width="160" show-overflow-tooltip>
          <template #default="{ row, $index }">
            <span v-if="isCreate || isInactiveRow(row) || isDraftAddedRow(row)">—</span>
            <span v-else :class="{ 'error-text': rowError(row, $index) !== '—' }">
              {{ rowError(row, $index) }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="图片数量" width="82" align="center">
          <template #default="{ row }">
            <span v-if="isCreate || isInactiveRow(row)">—</span>
            <span v-else>1</span>
          </template>
        </el-table-column>
        <el-table-column label="实际成本" width="82" align="center">
          <template #default="{ row, $index }">
            <span v-if="isCreate || isInactiveRow(row)">—</span>
            <span v-else-if="rowActualCost(row, $index) > 0">
              {{ formatMoney(rowActualCost(row, $index)) }}
            </span>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="首次创建时间" width="137" align="center">
          <template #default="{ row }">
            <span v-if="isCreate || isInactiveRow(row) || !isInitialSubtemplateRow(row)">—</span>
            <span v-else>{{ formatDateTime(detail?.created_at) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="首次结束时间" width="137" align="center">
          <template #default="{ row }">
            <span v-if="isCreate || isInactiveRow(row) || !isInitialSubtemplateRow(row)">—</span>
            <span v-else>{{ formatDateTime(detail?.first_completed_at) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="首次生成耗时" width="110" align="center">
          <template #default="{ row }">
            <span v-if="isCreate || isInactiveRow(row) || !detail || !isInitialSubtemplateRow(row)">—</span>
            <span v-else>{{ firstGenerationText(detail) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="首次排队耗时" width="110" align="center">
          <template #default="{ row }">
            <span v-if="isCreate || isInactiveRow(row) || !detail || !isInitialSubtemplateRow(row)">—</span>
            <span v-else>{{ firstQueueText(detail) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="Ai模型" width="130">
          <template #default="{ row }">
            <el-select
              v-if="row.id && !isInactiveRow(row)"
              v-model="rowModels[row.id]"
              filterable
              class="row-model-select"
            >
              <el-option
                v-for="item in modelOptions"
                :key="item.value"
                :value="item.value"
                :label="item.label"
              />
            </el-select>
            <span v-else-if="isInactiveRow(row)">—</span>
            <span v-else>{{ formatDoubaoModelLabel(createForm.model || detail?.model) }}</span>
          </template>
        </el-table-column>
        <el-table-column
          v-if="!isCreate && isAdmin"
          label="AI指令"
          width="87"
          align="center"
        >
          <template #default="{ row, $index }">
            <el-button link type="primary" size="small" @click="openRowPrompt(row, $index)">
              查看
            </el-button>
          </template>
        </el-table-column>
        <el-table-column
          v-if="!isCreate"
          label="重做选择"
          width="82"
          align="center"
          fixed="right"
        >
          <template #header>
            <el-checkbox
              :model-value="allRetrySelected"
              :indeterminate="partiallyRetrySelected"
              :disabled="taskProcessing"
              @change="toggleAllRetryRows"
            >
              重做
            </el-checkbox>
          </template>
          <template #default="{ row }">
            <el-checkbox
              v-if="row.id && activeSubtemplateIdSet.has(row.id)"
              v-model="retrySelected[row.id]"
              :disabled="taskProcessing"
            />
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="60" align="center" fixed="right">
          <template #default="{ row }">
            <template v-if="isCreate">—</template>
            <el-button
              v-else-if="row.id && activeSubtemplateIdSet.has(row.id)"
              link
              type="warning"
              size="small"
              :disabled="['fetching', 'generating'].includes(detail?.status ?? '')"
              @click="handleRetryRow(row)"
            >
              重做
            </el-button>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="下载" width="60" align="center" fixed="right">
          <template #default="{ row, $index }">
            <template v-if="isCreate || isInactiveRow(row)">—</template>
            <el-button
              v-else-if="resultFor(row, $index) && resultFor(row, $index)!.status !== 'failed' && getResultOriginalPath(resultFor(row, $index))"
              link
              type="primary"
              size="small"
              :icon="Download"
              @click="downloadSingle(row, $index)"
            />
            <span v-else>—</span>
          </template>
        </el-table-column>
      </el-table>
      <div
        v-if="resizeHint.visible"
        class="column-width-hint"
        :style="{ left: `${resizeHint.x}px`, top: `${resizeHint.y}px` }"
      >
        {{ resizeHint.width }} px
      </div>
      </div>
    </el-card>

    <el-card
      v-if="isProductCreate"
      id="product-section-aplus"
      shadow="never"
      class="section-card placeholder-section"
    >
      <template #header><span class="section-title">A+</span></template>
      <div class="placeholder-label">A+专用字段</div>
      <el-empty description="A+生成能力待开发" :image-size="64" />
    </el-card>

    <el-card
      v-if="isProductCreate"
      id="product-section-video"
      shadow="never"
      class="section-card placeholder-section"
    >
      <template #header><span class="section-title">视频</span></template>
      <div class="placeholder-label">视频专用字段</div>
      <el-empty description="视频生成能力待开发" :image-size="64" />
    </el-card>

    <el-image-viewer
      v-if="previewViewerVisible"
      :url-list="previewViewerUrls"
      :initial-index="previewViewerIndex"
      :z-index="4000"
      teleported
      @close="previewViewerVisible = false"
    />

    <AssembledPromptDialog
      v-if="detail && isAdmin"
      v-model="showPrompt"
      :title="activePromptTitle"
      :text="activePromptText"
    />
  </div>
</template>

<style lang="scss" scoped>
.task-workspace {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 300px;
}

.product-create-workspace {
  display: grid;
  grid-template-columns: 160px minmax(0, 1fr);
  align-items: start;
}

.product-create-workspace > .detail-toolbar {
  grid-column: 1 / -1;
}

.product-create-workspace > .section-card {
  grid-column: 2;
  scroll-margin-top: 72px;
}

.form-anchor-nav {
  position: sticky;
  top: 52px;
  grid-column: 1;
  grid-row: 2 / span 10;
  padding: 12px 0;
  overflow: hidden;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.form-anchor-item {
  width: 100%;
  height: 36px;
  padding: 10px 20px;
  border: 0;
  background: transparent;
  color: #55585f;
  font-size: 12px;
  line-height: 16px;
  text-align: left;
  cursor: pointer;

  &:hover {
    color: #005bf5;
    background: #f4f8ff;
  }

  &.is-active {
    color: #005bf5;
    background: #e5effe;
  }
}

.form-subsection-title {
  margin: 2px 0 12px;
  padding-left: 8px;
  border-left: 3px solid #005bf5;
  color: #303133;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;

  &:not(:first-child) {
    margin-top: 8px;
  }
}

.placeholder-section :deep(.el-card__body) {
  padding: 12px 16px;
}

.placeholder-label {
  margin-bottom: 8px;
  color: #606266;
  font-size: 12px;
  font-weight: 600;
}

.detail-workspace {
  .base-info-card {
    order: 1;
  }

  .competitor-card {
    order: 2;
  }

  .image-overview-card {
    order: 3;
  }

  .subtemplate-card {
    order: 4;
  }
}

@media (max-width: 1100px) {
  .product-create-workspace {
    display: flex;
    flex-direction: column;
  }

  .form-anchor-nav {
    display: none;
  }
}

.detail-toolbar {
  position: sticky;
  top: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: #fff;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);

  .title {
    font-size: 14px;
    font-weight: 600;
  }

  .head-actions {
    margin-left: auto;
  }
}

.section-card {
  :deep(> .el-card__header) {
    padding: 12px 16px;
  }
}

.subtemplate-card {
  overflow: visible;
}

.subtemplate-card :deep(.el-card__header) {
  position: sticky;
  top: var(--sticky-card-top, 44px);
  z-index: 6;
  background: #fff;
  border-bottom: 1px solid #ebeef5;
}

.section-title {
  font-size: 14px;
  font-weight: 600;
}

.section-head {
  display: flex;
  align-items: center;
  gap: 12px;

  .head-actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 8px;
  }
}

.collapsible-head {
  cursor: pointer;
  user-select: none;
}

.collapse-icon,
.collapse-hint,
.section-count {
  color: #909399;
  font-size: 11px;
}

.field-hint {
  font-size: 11px;
  color: #909399;
  line-height: 1.5;
  margin-top: 4px;
}

.section-tip {
  margin: 0 0 12px;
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

.base-info-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  background: #fff;
  border: 1px solid #e6e8eb;
  border-radius: 6px;
  overflow: hidden;
}

.base-info-grid--common {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.base-info-grid--pair {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.base-info-groups {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.base-info-group + .base-info-group {
  padding-top: 2px;
}

.base-info-group-title {
  margin-bottom: 6px;
  color: #303133;
  font-size: 12px;
  font-weight: 600;
}

.base-info-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 8px 10px;
  background: #fff;
  border-right: 1px solid #e6e8eb;
  border-bottom: 1px solid #e6e8eb;
}

.bi-label {
  font-size: 11px;
  line-height: 1.4;
  color: #909399;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bi-value {
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  color: #303133;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 1200px) {
  .base-info-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .base-info-grid--pair {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .base-info-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.product-grid-two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.product-col {
  min-width: 0;
}

.cost-line {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cost-amount {
  font-size: 16px;
  font-weight: 600;
  color: #e6a23c;

  &.is-empty {
    color: #909399;
    font-weight: 500;
  }
}

.image-action-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 8px;
}

.limit-hint {
  margin-top: 4px;
  font-size: 12px;
  color: #909399;

  &.danger {
    color: #f56c6c;
  }
}

.image-action-row .limit-hint {
  margin-top: 0;
}

.error-text {
  color: #f56c6c;
}

.prompt-preview {
  background: #f5f7fa;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 12px;
  font-size: 12px;
  color: #606266;
  white-space: pre-wrap;
  max-height: 180px;
  overflow: auto;
}

.subtemplate-table {
  overflow: visible;

  :deep(.el-table__row) {
    height: 80px;
  }

  :deep(.row-inactive) {
    background: #fafafa;
    color: #c0c4cc;
  }

  :deep(.el-table__cell) {
    padding: 2px 0;
  }

  :deep(.el-table__cell .cell) {
    line-height: 1.4;
    white-space: nowrap;
  }

  :deep(.el-textarea__inner) {
    line-height: 1.4;
  }
}

.subtemplate-card :deep(.el-card__body) {
  overflow: visible;
  padding-top: 0;
}

.subtemplate-table :deep(.el-table__inner-wrapper) {
  overflow: visible;
}

.subtemplate-table :deep(.el-table__header-wrapper) {
  position: sticky;
  top: var(--sticky-table-top, 92px);
  z-index: 5;
  background: #fff;
}

.column-width-hint {
  position: fixed;
  z-index: 5000;
  padding: 4px 8px;
  border-radius: 4px;
  background: rgba(31, 45, 61, 0.94);
  color: #fff;
  font-size: 12px;
  line-height: 1.4;
  pointer-events: none;
  white-space: nowrap;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}

.requirement-input {
  width: 100%;

  :deep(.el-textarea__inner) {
    width: 100%;
    min-height: 52px;
  }
}

.row-model-select {
  width: 100%;
}

.task-switch {
  :deep(.el-checkbox__inner) {
    border-color: #8296aa;
  }

  :deep(.el-checkbox__input.is-checked .el-checkbox__inner),
  :deep(.el-checkbox__input.is-indeterminate .el-checkbox__inner) {
    background-color: #2f6fa8;
    border-color: #2f6fa8;
  }
}

.result-thumb {
  width: 64px;
  height: 64px;
  border-radius: 6px;
  border: 1px solid #ebeef5;
}

.task-result-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 64px;
  height: 64px;
  margin: 0 auto;
  border: 1px solid #dcdfe6;
  border-radius: 6px;
  background: #f5f7fa;
  color: #b1b3b8;
  font-size: 11px;

  .el-icon {
    font-size: 18px;
  }
}

.reference-cell {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.reference-upload-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 64px;
  height: 64px;
  border: 1px dashed #bfc2c7;
  border-radius: 4px;
  background: #fafafa;
  color: #909399;
  cursor: pointer;
  transition: border-color 0.2s, color 0.2s;

  &:hover {
    border-color: #409eff;
    color: #409eff;
  }
}

.reference-upload-icon {
  font-size: 18px;
}

.reference-upload-text {
  font-size: 11px;
}

.reference-thumb {
  width: 64px;
  height: 64px;
  border-radius: 6px;
  border: 1px solid #ebeef5;
}

.reference-actions {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0;

  :deep(.el-button + .el-button) {
    margin-left: 0;
  }
}

:global(.el-image-viewer__wrapper) {
  z-index: 4000 !important;
}
</style>
