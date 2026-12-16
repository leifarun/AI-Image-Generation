<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  Calendar,
  CircleClose,
  DocumentCopy,
  Download,
  Lock,
  Rank,
  Search,
  Setting
} from '@element-plus/icons-vue'
import type { VxeGridProps, VxeGridInstance } from 'vxe-table'
import dayjs from 'dayjs'
import {
  fetchTasks,
  fetchTaskResultImages,
  deleteTask,
  resolveTaskResultUrls,
  type AssetType,
  type TaskRow,
  type TaskResultImage
} from '@/api/tasks'
import {
  TASK_STATUS_LIST,
  getStatusLabel
} from '@/constants/task'
import {
  aplusProjectStatus,
  hasRequestedAsset,
  productOverallStatus,
  productProgress,
  projectStatus
} from '@/utils/projectStatus'
import { MARKETPLACE_OPTIONS, formatMarketplaceLabel } from '@/constants/marketplace'
import { calcActualCost, formatDoubaoModelLabel, formatMoney } from '@/constants/pricing'
import {
  assetCount,
  avgText,
  firstGenerationText,
  firstQueueText,
  galleryWidth,
  modelText,
  productDataSummary,
  productImageUrls
} from '@/utils/taskRow'
import { formatDate, formatDateTime } from '@/utils/datetime'
import { useUserStore } from '@/stores/user'
import { FILTER_WIDTHS, TABLE_WIDTHS } from '@/constants/dimensions'
import {
  DEPARTMENT_OPTIONS,
  WORK_GROUP_OPTIONS,
  groupsForDepartment
} from '@/constants/account'

defineOptions({ name: 'TaskListView' })

const userStore = useUserStore()
const router = useRouter()
const route = useRoute()
const isAdmin = computed(() => userStore.role === 'admin')
const isProductMode = computed(() => route.name === 'product-list')
const isAplusMode = computed(() => route.name === 'task-aplus-list')
const columnMode = computed<'task' | 'product' | 'aplus'>(() =>
  isProductMode.value ? 'product' : isAplusMode.value ? 'aplus' : 'task'
)
const gridRef = ref<VxeGridInstance>()
const tableCardRef = ref<{ $el: HTMLElement } | null>(null)
const tableToolbarRef = ref<HTMLElement>()
const gridHeight = ref(600)
let layoutObserver: ResizeObserver | null = null

const filters = reactive({
  keyword: '',
  searchField: 'msku' as 'asin' | 'msku' | 'brand_name' | 'product_title',
  matchMode: 'exact' as 'exact' | 'fuzzy',
  batchMskus: [] as string[],
  status: '',
  marketplace: '',
  brand: '',
  creator: '',
  department: '',
  workGroup: '',
  assetType: '' as '' | AssetType,
  dateField: 'created_at' as 'created_at' | 'first_started_at',
  dateRange: [] as string[]
})

const searchPlaceholder = computed(() => {
  const labels = {
    asin: '竞品ASIN',
    msku: 'MSKU',
    brand_name: '竞品品牌',
    product_title: '产品标题'
  }
  return `按${labels[filters.searchField]}${filters.matchMode === 'fuzzy' ? '模糊' : '精确'}搜索`
})

const availableWorkGroups = computed(() =>
  filters.department ? groupsForDepartment(filters.department) : WORK_GROUP_OPTIONS
)
const availableStatusOptions = computed(() =>
  isAplusMode.value
    ? TASK_STATUS_LIST.filter((item) =>
        ['waiting', 'succeeded', 'failed', 'pending_dev'].includes(item.value)
      )
    : TASK_STATUS_LIST
)

watch(
  () => filters.department,
  () => {
    if (
      filters.workGroup &&
      !availableWorkGroups.value.includes(
        filters.workGroup as (typeof WORK_GROUP_OPTIONS)[number]
      )
    ) {
      filters.workGroup = ''
    }
  }
)

const tableData = ref<TaskRow[]>([])
const resultThumbs = ref<Record<string, string[]>>({})
const progressByTask = ref<Record<string, { done: number; total: number }>>({})
const noImageUrl = `${import.meta.env.BASE_URL}no-image.png`
const loading = ref(false)
const selectedRows = ref<TaskRow[]>([])
const total = ref(0)
const page = reactive({ current: 1, size: 20 })
let lastLoadedAt = 0
const CACHE_TTL_MS = 30_000
const columnConfigVisible = ref(false)
const exportDialogVisible = ref(false)
const batchSearchVisible = ref(false)
const batchSearchText = ref('')
const taskColumnVisibility = reactive<Record<string, boolean>>({})
const productColumnVisibility = reactive<Record<string, boolean>>({})
const aplusColumnVisibility = reactive<Record<string, boolean>>({})
const columnOrders = reactive<Record<'task' | 'product' | 'aplus', string[]>>({
  task: [],
  product: [],
  aplus: []
})
const exportSelection = reactive<Record<string, boolean>>({})
const templateName = ref('')
const columnTemplates = reactive<Record<'task' | 'product' | 'aplus', ColumnTemplate[]>>({
  task: [],
  product: [],
  aplus: []
})
const freezeSettings = reactive<
  Record<'task' | 'product' | 'aplus', { leftFrozen: number; rightFrozen: number }>
>({
  task: { leftFrozen: 2, rightFrozen: 1 },
  product: { leftFrozen: 2, rightFrozen: 1 },
  aplus: { leftFrozen: 2, rightFrozen: 1 }
})
const draftColumnVisibility = reactive<Record<string, boolean>>({})
const draftColumnOrder = ref<string[]>([])
const draftLeftFrozen = ref(2)
const draftRightFrozen = ref(1)
const draggedColumnField = ref<string | null>(null)
let columnPointerDrag: {
  field: string
  pointerId: number
  startX: number
  startY: number
  dragging: boolean
} | null = null
const filterCssVars = {
  '--filter-search-field': `${FILTER_WIDTHS.searchField}px`,
  '--filter-match-mode': `${FILTER_WIDTHS.matchMode}px`,
  '--filter-search-box': `${FILTER_WIDTHS.searchBox}px`,
  '--filter-status': `${FILTER_WIDTHS.status}px`,
  '--filter-site': `${FILTER_WIDTHS.site}px`,
  '--filter-asset': `${FILTER_WIDTHS.asset}px`,
  '--filter-creator': `${FILTER_WIDTHS.creator}px`,
  '--filter-department': `${FILTER_WIDTHS.department}px`,
  '--filter-work-group': `${FILTER_WIDTHS.workGroup}px`,
  '--filter-date-type': `${FILTER_WIDTHS.dateType}px`,
  '--filter-date-range': `${FILTER_WIDTHS.dateRange}px`,
  '--filter-date-group': `${FILTER_WIDTHS.dateGroup}px`
}

async function loadData() {
  loading.value = true
  try {
    const result = await fetchTasks({
      page: page.current,
      pageSize: page.size,
      mskus: filters.batchMskus.length ? filters.batchMskus : undefined,
      keyword: filters.keyword.trim() || undefined,
      keywordField: filters.searchField,
      keywordMode: filters.matchMode,
      status: filters.status || undefined,
      marketplace: filters.marketplace || undefined,
      brand: filters.brand.trim() || undefined,
      creator: filters.creator.trim() || undefined,
      department: filters.department || undefined,
      workGroup: filters.workGroup || undefined,
      statusMode: isAplusMode.value ? 'aplus' : 'image',
      dateField: isProductMode.value || isAplusMode.value ? 'created_at' : filters.dateField,
      assetType: isAplusMode.value
        ? 'aplus'
        : isProductMode.value
          ? filters.assetType || undefined
          : 'image',
      from: filters.dateRange[0] ? new Date(filters.dateRange[0]).toISOString() : undefined,
      to: filters.dateRange[1] ? new Date(filters.dateRange[1]).toISOString() : undefined
    })
    tableData.value = result.rows
    total.value = result.total
    if (!isProductMode.value && !isAplusMode.value) void loadThumbnails(result.rows)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '加载任务失败')
  } finally {
    loading.value = false
    lastLoadedAt = Date.now()
  }
}

async function loadThumbnails(rows: TaskRow[]) {
  let imagesByTask: Record<string, TaskResultImage[]> = {}
  let resultImagesLoaded = true
  try {
    imagesByTask = await fetchTaskResultImages(rows.map((row) => row.id))
  } catch {
    resultImagesLoaded = false
  }

  const next: Record<string, string[]> = {}
  const nextProgress: Record<string, { done: number; total: number }> = {}
  const ids: string[] = []
  const offsets: number[] = []
  const allPaths: string[] = []
  for (const row of rows) {
    const generatedImages = imagesByTask[row.id] ?? []
    const selectedIds = row.subtemplate_ids ?? []
    const total = Math.max(1, selectedIds.length || Number(row.image_count ?? 0))
    const fallbackDone = Math.min(Number(row.succeeded_count ?? 0), total)
    const successfulIds = new Set(
      generatedImages
        .map((image) => image.subtemplate_id)
        .filter((id): id is string => Boolean(id))
    )
    const done = resultImagesLoaded
      ? selectedIds.length
        ? selectedIds.filter((id) => successfulIds.has(id)).length
        : Math.min(new Set(generatedImages.map((image) => image.image_path).filter(Boolean)).size, total)
      : fallbackDone
    nextProgress[row.id] = { done, total }

    const paths = resultImagesLoaded
      ? orderedGeneratedImagePaths(row, generatedImages)
      : (row.result_thumbnail_paths?.length
          ? row.result_thumbnail_paths
          : row.first_result_thumbnail
            ? [row.first_result_thumbnail]
            : []
        ).filter(Boolean)
    if (!paths.length) continue
    ids.push(row.id)
    offsets.push(allPaths.length)
    allPaths.push(...paths)
  }
  progressByTask.value = nextProgress
  if (allPaths.length) {
    try {
      const urls = await resolveTaskResultUrls(allPaths)
      ids.forEach((id, index) => {
        const start = offsets[index]
        const end = index + 1 < offsets.length ? offsets[index + 1] : allPaths.length
        next[id] = urls.slice(start, end).filter(Boolean)
      })
    } catch {
      // 缩略图签名地址获取失败时忽略，列表仍正常展示
    }
  }
  resultThumbs.value = { ...resultThumbs.value, ...next }
}

function orderedGeneratedImagePaths(
  row: TaskRow,
  images: Array<{
    image_path: string
    subtemplate_id: string | null
  }>
): string[] {
  if (!images.length) {
    return (
      row.result_thumbnail_paths?.length
        ? row.result_thumbnail_paths
        : row.first_result_thumbnail
          ? [row.first_result_thumbnail]
          : []
    ).filter(Boolean)
  }

  const latestBySubtemplate = new Map<string, string>()
  const legacyPaths: string[] = []
  for (const image of images) {
    if (image.subtemplate_id) {
      // 查询结果按 created_at 升序，重复时保留该子模板最新的一张。
      latestBySubtemplate.set(image.subtemplate_id, image.image_path)
    } else {
      legacyPaths.push(image.image_path)
    }
  }

  const orderedPaths: string[] = []
  for (const subtemplateId of row.subtemplate_ids ?? []) {
    const imagePath = latestBySubtemplate.get(subtemplateId)
    if (!imagePath) continue
    orderedPaths.push(imagePath)
    latestBySubtemplate.delete(subtemplateId)
  }
  orderedPaths.push(...legacyPaths, ...latestBySubtemplate.values())
  return [...new Set(orderedPaths.filter(Boolean))]
}

function taskQuery(pageNumber: number, pageSize: number) {
  return {
    page: pageNumber,
    pageSize,
    mskus: filters.batchMskus.length ? filters.batchMskus : undefined,
    keyword: filters.keyword.trim() || undefined,
    keywordField: filters.searchField,
    keywordMode: filters.matchMode,
    status: filters.status || undefined,
    marketplace: filters.marketplace || undefined,
    brand: filters.brand.trim() || undefined,
    creator: filters.creator.trim() || undefined,
    department: filters.department || undefined,
    workGroup: filters.workGroup || undefined,
    statusMode: (isAplusMode.value ? 'aplus' : 'image') as 'aplus' | 'image',
    dateField: isProductMode.value || isAplusMode.value ? 'created_at' : filters.dateField,
    assetType: isAplusMode.value
      ? 'aplus'
      : isProductMode.value
        ? filters.assetType || undefined
        : 'image',
    from: filters.dateRange[0] ? new Date(filters.dateRange[0]).toISOString() : undefined,
    to: filters.dateRange[1] ? new Date(filters.dateRange[1]).toISOString() : undefined
  }
}

async function fetchAllFilteredTasks(): Promise<TaskRow[]> {
  const rows: TaskRow[] = []
  let current = 1
  let expectedTotal = 0
  while (true) {
    const result = await fetchTasks(taskQuery(current, 1000))
    rows.push(...result.rows)
    expectedTotal = result.total
    if (!result.rows.length || rows.length >= expectedTotal) break
    current++
  }
  return rows
}

function clearSelection() {
  selectedRows.value = []
  gridRef.value?.clearCheckboxRow()
}

function handleSelectionChange({ records }: { records: TaskRow[] }) {
  selectedRows.value = records
}

function handleSearch() {
  filters.batchMskus = []
  page.current = 1
  clearSelection()
  loadData()
}

function clearBatchSearch() {
  batchSearchText.value = ''
}

function submitBatchSearch() {
  const mskus = [
    ...new Set(
      batchSearchText.value
        .split(/[\s,，;；]+/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  ]
  if (mskus.length > 1000) {
    ElMessage.warning(`批量搜索最多 1000 条，当前识别到 ${mskus.length} 条`)
    return
  }
  filters.batchMskus = mskus
  filters.keyword = ''
  page.current = 1
  clearSelection()
  batchSearchVisible.value = false
  loadData()
}

function handleReset() {
  filters.keyword = ''
  filters.searchField = 'msku'
  filters.matchMode = 'exact'
  filters.batchMskus = []
  filters.status = ''
  filters.marketplace = ''
  filters.brand = ''
  filters.creator = ''
  filters.department = ''
  filters.workGroup = ''
  filters.assetType = ''
  filters.dateField = 'created_at'
  filters.dateRange = []
  page.current = 1
  clearSelection()
  loadData()
}

function displayedStatus(row: TaskRow): string {
  if (isAplusMode.value) return aplusProjectStatus(row)
  return isProductMode.value ? productOverallStatus(row) : row.display_status || row.status
}

function progressText(row: TaskRow): string {
  if (isAplusMode.value) {
    return `${Math.min(Number(row.aplus_count ?? 0), 6)}/6`
  }
  if (isProductMode.value) {
    const progress = productProgress(row)
    return `${progress.done}/${progress.total}`
  }
  if (!hasRequestedAsset(row, 'image')) return '—'
  const progress = taskProgress(row)
  return `${progress.done}/${progress.total}`
}

function progressDone(row: TaskRow): boolean {
  if (isAplusMode.value) {
    return Number(row.aplus_count ?? 0) >= 6
  }
  if (isProductMode.value) {
    const progress = productProgress(row)
    return progress.total > 0 && progress.done === progress.total
  }
  const progress = taskProgress(row)
  return progress.total > 0 && progress.done === progress.total
}

function taskProgress(row: TaskRow): { done: number; total: number } {
  const loaded = progressByTask.value[row.id]
  if (loaded) return loaded
  const selectedCount = row.subtemplate_ids?.length ?? 0
  const total = Math.max(1, selectedCount || Number(row.image_count ?? 0))
  return {
    done: Math.min(Number(row.succeeded_count ?? 0), total),
    total
  }
}

interface ListColumnOption {
  field: string
  title: string
  locked?: boolean
  exportable?: boolean
  exportValue: (row: TaskRow, index: number) => string | number
}

interface ColumnTemplate {
  name: string
  visibility: Record<string, boolean>
  order?: string[]
  leftFrozen: number
  rightFrozen: number
}

const taskColumnOptions: ListColumnOption[] = [
  { field: 'image_summary', title: '图片', locked: true, exportValue: (row) => productImageUrls(row)[0] ?? '' },
  { field: 'msku', title: 'MSKU', locked: true, exportValue: (row) => row.msku ?? '' },
  { field: 'submitter_name', title: '递交人', exportValue: (row) => row.submitter_name ?? row.creator_name ?? '' },
  { field: 'submitter_department', title: '部门', exportValue: (row) => row.submitter_department ?? '' },
  { field: 'submitter_work_group', title: '小组', exportValue: (row) => row.submitter_work_group ?? '' },
  { field: 'status', title: '当前状态', exportValue: (row) => getStatusLabel(displayedStatus(row)) },
  { field: 'progress_summary', title: '进度', exportValue: (row) => progressText(row) },
  { field: 'asin', title: '竞品ASIN', exportValue: (row) => row.asin },
  { field: 'marketplace', title: '竞品站点', exportValue: (row) => row.marketplace },
  { field: 'model', title: 'Ai模型', exportValue: (row) => modelText(row) },
  { field: 'template_name', title: '指令模板', exportValue: (row) => row.template_name ?? '' },
  { field: 'actual_cost_summary', title: '实际成本', exportValue: (row) => Number(row.actual_cost ?? calcActualCost(row.result_models, row.result_reference_counts)).toFixed(2) },
  { field: 'image_count', title: '图片数量', exportValue: (row) => row.image_count ?? 0 },
  { field: 'created_at', title: '首次创建时间', exportValue: (row) => formatDateTime(row.created_at) },
  { field: 'first_completed_at', title: '首次结束时间', exportValue: (row) => formatDateTime(row.first_completed_at) },
  { field: 'first_gen_duration', title: '首次生成耗时', exportValue: (row) => firstGenerationText(row) },
  { field: 'first_queue_duration', title: '首次排队耗时', exportValue: (row) => firstQueueText(row) },
  { field: 'avg_duration', title: '平均生成时间', exportValue: (row) => avgText(row) },
  { field: 'result_summary', title: '生成结果', exportValue: (row) => (resultThumbs.value[row.id] ?? []).join(' | ') }
]

const productColumnOptions: ListColumnOption[] = [
  { field: 'image_summary', title: '图片', locked: true, exportValue: (row) => productImageUrls(row)[0] ?? '' },
  { field: 'msku', title: 'MSKU', locked: true, exportValue: (row) => row.msku ?? '' },
  { field: 'submitter_name', title: '递交人', exportValue: (row) => row.submitter_name ?? row.creator_name ?? '' },
  { field: 'submitter_department', title: '部门', exportValue: (row) => row.submitter_department ?? '' },
  { field: 'submitter_work_group', title: '小组', exportValue: (row) => row.submitter_work_group ?? '' },
  { field: 'status', title: '当前状态', exportValue: (row) => getStatusLabel(displayedStatus(row)) },
  { field: 'progress_summary', title: '进度', exportValue: (row) => progressText(row) },
  { field: 'asin', title: '竞品ASIN', exportValue: (row) => row.asin },
  { field: 'marketplace', title: '竞品站点', exportValue: (row) => row.marketplace },
  { field: 'product_summary', title: '竞品资料', exportValue: (row) => productDataSummary(row) },
  { field: 'actual_cost_summary', title: '实际成本', exportValue: (row) => Number(row.actual_cost ?? calcActualCost(row.result_models, row.result_reference_counts)).toFixed(2) },
  { field: 'created_at', title: '首次创建日期', exportValue: (row) => formatDate(row.created_at) },
  { field: 'image_count', title: '图片数量', exportValue: (row) => row.image_count ?? 0 },
  { field: 'aplus_count', title: 'A+数量', exportValue: (row) => assetCount(row, 'aplus') },
  { field: 'video_count', title: '视频数量', exportValue: (row) => assetCount(row, 'video') },
  { field: 'image_status', title: '图片状态', exportValue: (row) => projectStatus(row, 'image') ? getStatusLabel(projectStatus(row, 'image')) : '—' },
  { field: 'aplus_status', title: 'A+状态', exportValue: (row) => projectStatus(row, 'aplus') ? getStatusLabel(projectStatus(row, 'aplus')) : '—' },
  { field: 'video_status', title: '视频状态', exportValue: (row) => projectStatus(row, 'video') ? getStatusLabel(projectStatus(row, 'video')) : '—' },
  { field: 'action', title: '操作', locked: true, exportable: false, exportValue: () => '' }
]

const aplusColumnOptions: ListColumnOption[] = [
  { field: 'image_summary', title: '图片', locked: true, exportValue: (row) => productImageUrls(row)[0] ?? '' },
  { field: 'msku', title: 'MSKU', locked: true, exportValue: (row) => row.msku ?? '' },
  { field: 'submitter_name', title: '递交人', exportValue: (row) => row.submitter_name ?? row.creator_name ?? '' },
  { field: 'submitter_department', title: '部门', exportValue: (row) => row.submitter_department ?? '' },
  { field: 'submitter_work_group', title: '小组', exportValue: (row) => row.submitter_work_group ?? '' },
  { field: 'status', title: 'A+状态', exportValue: (row) => getStatusLabel(aplusProjectStatus(row)) },
  { field: 'progress_summary', title: '进度', exportValue: (row) => `${Math.min(Number(row.aplus_count ?? 0), 6)}/6` },
  { field: 'asin', title: '竞品ASIN', exportValue: (row) => row.asin },
  { field: 'marketplace', title: '竞品站点', exportValue: (row) => row.marketplace },
  { field: 'model', title: 'Ai模型', exportValue: (row) => (row.aplus_model ? formatDoubaoModelLabel(row.aplus_model) : '跟随系统默认') },
  { field: 'actual_cost_summary', title: '实际成本', exportValue: (row) => Number(row.actual_cost ?? calcActualCost(row.result_models, row.result_reference_counts)).toFixed(2) },
  { field: 'created_at', title: '首次创建时间', exportValue: (row) => formatDateTime(row.created_at) },
  { field: 'first_completed_at', title: '首次结束时间', exportValue: (row) => formatDateTime(row.first_completed_at) },
  { field: 'first_gen_duration', title: '首次生成耗时', exportValue: (row) => firstGenerationText(row) },
  { field: 'first_queue_duration', title: '首次排队耗时', exportValue: (row) => firstQueueText(row) },
  { field: 'avg_duration', title: '平均生成时间', exportValue: (row) => avgText(row) },
  { field: 'action', title: '操作', locked: true, exportable: false, exportValue: () => '' }
]

const currentColumnOptions = computed(() =>
  isProductMode.value
    ? productColumnOptions
    : isAplusMode.value
      ? aplusColumnOptions
      : taskColumnOptions
)
const currentColumnVisibility = computed(() =>
  isProductMode.value
    ? productColumnVisibility
    : isAplusMode.value
      ? aplusColumnVisibility
      : taskColumnVisibility
)
const currentTemplates = computed(() =>
  columnTemplates[columnMode.value]
)
const currentFreezeSettings = computed(() =>
  freezeSettings[columnMode.value]
)
const currentColumnOrder = computed(() =>
  columnOrders[columnMode.value]
)
const currentColumnMap = computed(
  () => new Map(currentColumnOptions.value.map((column) => [column.field, column]))
)
const draftSelectedColumns = computed(() =>
  draftColumnOrder.value
    .map((field) => currentColumnMap.value.get(field))
    .filter(
      (column): column is ListColumnOption =>
        Boolean(column && draftColumnVisibility[column.field] !== false)
    )
)
const exportableColumnOptions = computed(() =>
  currentColumnOrder.value
    .map((field) => currentColumnMap.value.get(field))
    .filter(
      (column): column is ListColumnOption =>
        Boolean(column && column.exportable !== false)
    )
)

function normalizeColumnOrder(
  options: ListColumnOption[],
  storedOrder: unknown
): string[] {
  const validFields = options.map((column) => column.field)
  const validSet = new Set(validFields)
  const order = Array.isArray(storedOrder)
    ? storedOrder.filter(
        (field): field is string => typeof field === 'string' && validSet.has(field)
      )
    : []
  const normalized = [...new Set(order)]
  for (const [index, field] of validFields.entries()) {
    if (normalized.includes(field)) continue
    const previous = [...validFields.slice(0, index)]
      .reverse()
      .find((candidate) => normalized.includes(candidate))
    if (previous) {
      normalized.splice(normalized.indexOf(previous) + 1, 0, field)
      continue
    }
    const next = validFields
      .slice(index + 1)
      .find((candidate) => normalized.includes(candidate))
    normalized.splice(next ? normalized.indexOf(next) : normalized.length, 0, field)
  }
  return normalized
}

function loadColumnPreferences() {
  for (const [mode, options, target] of [
    ['task', taskColumnOptions, taskColumnVisibility],
    ['product', productColumnOptions, productColumnVisibility],
    ['aplus', aplusColumnOptions, aplusColumnVisibility]
  ] as const) {
    let stored: Record<string, boolean> = {}
    try {
      stored = JSON.parse(localStorage.getItem(`column-config:${mode}`) ?? '{}')
    } catch {
      stored = {}
    }
    for (const option of options) {
      target[option.field] = stored[option.field] ?? true
    }
    let storedOrder: unknown = []
    try {
      storedOrder = JSON.parse(localStorage.getItem(`column-order:${mode}`) ?? '[]')
    } catch {
      storedOrder = []
    }
    columnOrders[mode] = normalizeColumnOrder(options, storedOrder)
    try {
      const templates = JSON.parse(localStorage.getItem(`column-templates:${mode}`) ?? '[]')
      columnTemplates[mode] = Array.isArray(templates) ? templates : []
    } catch {
      columnTemplates[mode] = []
    }
    try {
      const frozen = JSON.parse(localStorage.getItem(`column-freeze:${mode}`) ?? '{}')
      freezeSettings[mode].leftFrozen = Number(frozen.leftFrozen ?? 2)
      freezeSettings[mode].rightFrozen = Number(frozen.rightFrozen ?? 1)
    } catch {
      freezeSettings[mode] = { leftFrozen: 2, rightFrozen: 1 }
    }
  }
}

function saveColumnPreferences() {
  const mode = columnMode.value
  localStorage.setItem(
    `column-config:${mode}`,
    JSON.stringify(currentColumnVisibility.value)
  )
  localStorage.setItem(
    `column-order:${mode}`,
    JSON.stringify(currentColumnOrder.value)
  )
  localStorage.setItem(
    `column-freeze:${mode}`,
    JSON.stringify(freezeSettings[mode])
  )
}

function applyColumnVisibility() {
  for (const option of currentColumnOptions.value) {
    if (currentColumnVisibility.value[option.field] === false) {
      void gridRef.value?.hideColumn(option.field)
    } else {
      void gridRef.value?.showColumn(option.field)
    }
  }
  applyColumnFreeze()
}

function applyColumnFreeze() {
  const mode = columnMode.value
  const fields = currentColumnOptions.value
    .filter((option) => currentColumnVisibility.value[option.field] !== false)
    .map((option) => option.field)
  const leftFrozen = Math.max(0, Math.min(freezeSettings[mode].leftFrozen, fields.length))
  const rightFrozen = Math.max(
    0,
    Math.min(freezeSettings[mode].rightFrozen, Math.max(0, fields.length - leftFrozen))
  )
  fields.forEach((field, index) => {
    const fixed =
      index < leftFrozen
        ? 'left'
        : index >= fields.length - rightFrozen
          ? 'right'
          : ''
    void gridRef.value?.setColumnFixed(field, fixed)
  })
}

function openColumnConfiguration() {
  for (const key of Object.keys(draftColumnVisibility)) {
    delete draftColumnVisibility[key]
  }
  Object.assign(draftColumnVisibility, currentColumnVisibility.value)
  draftColumnOrder.value = [...currentColumnOrder.value]
  draftLeftFrozen.value = currentFreezeSettings.value.leftFrozen
  draftRightFrozen.value = currentFreezeSettings.value.rightFrozen
  columnConfigVisible.value = true
}

function setDraftColumnVisibility(field: string, visible: boolean) {
  draftColumnVisibility[field] = visible
}

function resetColumnDraft() {
  for (const option of currentColumnOptions.value) {
    draftColumnVisibility[option.field] = true
  }
  draftColumnOrder.value = currentColumnOptions.value.map((column) => column.field)
  draftLeftFrozen.value = 2
  draftRightFrozen.value = 1
}

function saveAndApplyColumnConfiguration() {
  const mode = columnMode.value
  Object.assign(currentColumnVisibility.value, draftColumnVisibility)
  columnOrders[mode] = [...draftColumnOrder.value]
  freezeSettings[mode].leftFrozen = draftLeftFrozen.value
  freezeSettings[mode].rightFrozen = draftRightFrozen.value
  saveColumnPreferences()
  void applyColumnConfiguration()
  columnConfigVisible.value = false
  ElMessage.success('列配置已保存并应用')
}

function finishColumnPointerDrag() {
  draggedColumnField.value = null
  document.removeEventListener('pointermove', handleColumnPointerMove)
  document.removeEventListener('pointerup', handleColumnPointerUp)
  document.removeEventListener('pointercancel', handleColumnPointerUp)
  columnPointerDrag = null
}

function handleColumnPointerDown(event: PointerEvent, field: string) {
  if (event.button !== 0) return
  columnPointerDrag = {
    field,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    dragging: false
  }
  document.addEventListener('pointermove', handleColumnPointerMove, { passive: true })
  document.addEventListener('pointerup', handleColumnPointerUp)
  document.addEventListener('pointercancel', handleColumnPointerUp)
}

function handleColumnPointerMove(event: PointerEvent) {
  const drag = columnPointerDrag
  if (!drag || drag.pointerId !== event.pointerId) return
  if (!drag.dragging) {
    const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY)
    if (distance < 4) return
    drag.dragging = true
    draggedColumnField.value = drag.field
  }
  const target = (document.elementFromPoint(event.clientX, event.clientY) as Element | null)
    ?.closest<HTMLElement>('[data-column-field]')
  const targetField = target?.dataset.columnField
  if (!targetField || targetField === drag.field) return

  const fromIndex = draftColumnOrder.value.indexOf(drag.field)
  const targetIndex = draftColumnOrder.value.indexOf(targetField)
  if (fromIndex < 0 || targetIndex < 0) return
  const rect = target.getBoundingClientRect()
  let insertIndex = event.clientY < rect.top + rect.height / 2
    ? targetIndex
    : targetIndex + 1
  if (fromIndex < insertIndex) insertIndex -= 1
  if (fromIndex === insertIndex) return
  const [moving] = draftColumnOrder.value.splice(fromIndex, 1)
  draftColumnOrder.value.splice(insertIndex, 0, moving)
}

function handleColumnPointerUp(event: PointerEvent) {
  if (!columnPointerDrag || columnPointerDrag.pointerId !== event.pointerId) return
  finishColumnPointerDrag()
}

function saveColumnTemplate() {
  const name = templateName.value.trim()
  if (!name) {
    ElMessage.warning('请输入模板名称')
    return
  }
  const mode = columnMode.value
  const visibility = columnConfigVisible.value
    ? { ...draftColumnVisibility }
    : { ...currentColumnVisibility.value }
  const order = columnConfigVisible.value
    ? [...draftColumnOrder.value]
    : [...currentColumnOrder.value]
  const template: ColumnTemplate = {
    name,
    visibility,
    order,
    leftFrozen: columnConfigVisible.value
      ? draftLeftFrozen.value
      : freezeSettings[mode].leftFrozen,
    rightFrozen: columnConfigVisible.value
      ? draftRightFrozen.value
      : freezeSettings[mode].rightFrozen
  }
  const index = columnTemplates[mode].findIndex((item) => item.name === name)
  if (index >= 0) columnTemplates[mode][index] = template
  else columnTemplates[mode].push(template)
  localStorage.setItem(`column-templates:${mode}`, JSON.stringify(columnTemplates[mode]))
  templateName.value = ''
  ElMessage.success('列配置模板已保存')
}

function applyColumnTemplate(template: ColumnTemplate) {
  for (const key of Object.keys(draftColumnVisibility)) {
    delete draftColumnVisibility[key]
  }
  for (const option of currentColumnOptions.value) {
    draftColumnVisibility[option.field] = template.visibility[option.field] ?? true
  }
  draftColumnOrder.value = normalizeColumnOrder(
    currentColumnOptions.value,
    template.order ?? currentColumnOrder.value
  )
  draftLeftFrozen.value = template.leftFrozen
  draftRightFrozen.value = template.rightFrozen
  ElMessage.success('模板已载入，点击“保存并应用”后生效')
}

function deleteColumnTemplate(template: ColumnTemplate) {
  const mode = columnMode.value
  columnTemplates[mode] = columnTemplates[mode].filter((item) => item.name !== template.name)
  localStorage.setItem(`column-templates:${mode}`, JSON.stringify(columnTemplates[mode]))
}

function openExportDialog() {
  for (const option of exportableColumnOptions.value) {
    if (exportSelection[option.field] === undefined) exportSelection[option.field] = true
  }
  exportDialogVisible.value = true
}

function toggleAllExportColumns(checked: boolean) {
  for (const option of exportableColumnOptions.value) {
    exportSelection[option.field] = checked
  }
}

loadColumnPreferences()

async function exportCsv() {
  try {
    const columns = exportableColumnOptions.value.filter(
      (column) => exportSelection[column.field] !== false
    )
    if (!columns.length) {
      ElMessage.warning('请至少选择一个导出字段')
      return
    }
    const rows = selectedRows.value.length
      ? [...selectedRows.value]
      : await fetchAllFilteredTasks()
    const header = columns.map((column) => column.title)
    const body = rows.map((row, index) =>
      columns.map((column) => column.exportValue(row, index))
    )
    const csv = [header, ...body]
      .map((cells) => cells.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\r\n')
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    const exportLabel =
      columnMode.value === 'product' ? '产品管理' : columnMode.value === 'aplus' ? 'A+生成' : '任务'
    const exportUnit =
      columnMode.value === 'product' ? '产品' : columnMode.value === 'aplus' ? 'A+ 任务' : '任务'
    link.download = `${exportLabel}导出-${dayjs().format('YYYYMMDD-HHmm')}.csv`
    link.click()
    URL.revokeObjectURL(url)
    exportDialogVisible.value = false
    ElMessage.success(
      `已导出 ${rows.length} 条${selectedRows.value.length ? '勾选' : '筛选'}${exportUnit}`
    )
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '导出失败')
  }
}

async function handleDelete(row: TaskRow) {
  try {
    await ElMessageBox.confirm(
      `确定删除该任务（ASIN: ${row.asin}）吗？删除后结果图片也将一并删除。`,
      '确认删除任务？',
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
    await deleteTask(row.id)
    ElMessage.success('已删除')
    loadData()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除失败')
  }
}

function openResults(row: TaskRow) {
  router.push(
    isAplusMode.value
      ? `/tasks/${row.id}/aplus`
      : isProductMode.value
        ? `/products/${row.id}`
        : `/tasks/${row.id}`
  )
}

function handlePageChange({ currentPage, pageSize }: { currentPage: number; pageSize: number }) {
  page.current = currentPage
  page.size = pageSize
  loadData()
}

function autoLoad() {
  if (Date.now() - lastLoadedAt > CACHE_TTL_MS) loadData()
}

function updateGridHeight() {
  const root = tableCardRef.value?.$el
  const toolbar = tableToolbarRef.value
  if (!root || !toolbar) return
  const body = root.querySelector('.el-card__body') as HTMLElement | null
  if (!body) return
  const available = body.clientHeight - toolbar.getBoundingClientRect().height - 10
  gridHeight.value = Math.max(320, Math.round(available))
}

function setupLayoutObserver() {
  const root = tableCardRef.value?.$el
  if (!root || layoutObserver) return
  layoutObserver = new ResizeObserver(updateGridHeight)
  layoutObserver.observe(root)
  if (tableToolbarRef.value) layoutObserver.observe(tableToolbarRef.value)
  updateGridHeight()
}

onMounted(async () => {
  loadData()
  await nextTick()
  applyColumnVisibility()
  setupLayoutObserver()
})

onActivated(async () => {
  autoLoad()
  gridRef.value?.recalculate()
  await nextTick()
  applyColumnVisibility()
  setupLayoutObserver()
  updateGridHeight()
})

onBeforeUnmount(() => {
  layoutObserver?.disconnect()
  layoutObserver = null
})

const gridOptions = reactive<VxeGridProps>({
  border: true,
  showOverflow: true,
  align: 'left',
  headerAlign: 'center',
  cellClassName: ({ column }) => (column.title === '图片' ? 'col-image-cell' : ''),
  height: gridHeight.value,
  minHeight: 320,
  rowConfig: { keyField: 'id', height: 48 },
  cellConfig: { height: 48, verticalAlign: 'center' },
  headerCellConfig: { height: 40, padding: false },
  checkboxConfig: { reserve: true, highlight: true },
  columnConfig: { resizable: true },
  columns: [
    { type: 'checkbox', width: TABLE_WIDTHS.checkbox, fixed: 'left', align: 'center', headerAlign: 'center' },
    { type: 'seq', width: TABLE_WIDTHS.seq, fixed: 'left', title: '#', align: 'center', headerAlign: 'center' },
    { field: 'image_summary', title: '图片', width: TABLE_WIDTHS.image, fixed: 'left', align: 'center', headerAlign: 'center', padding: false, slots: { default: 'image' } },
    { field: 'msku', title: 'MSKU', width: 116, fixed: 'left', showOverflow: true, formatter: ({ row }) => row.msku || '—' },
    { field: 'submitter_name', title: '递交人', width: TABLE_WIDTHS.submitter, formatter: ({ row }) => row.submitter_name ?? row.creator_name ?? '—' },
    { field: 'submitter_department', title: '部门', width: TABLE_WIDTHS.department, formatter: ({ row }) => row.submitter_department || '—' },
    { field: 'submitter_work_group', title: '小组', width: TABLE_WIDTHS.workGroup, formatter: ({ row }) => row.submitter_work_group || '—' },
    {
      field: 'status',
      title: '当前状态',
      width: TABLE_WIDTHS.status,
      slots: { default: 'status' }
    },
    { field: 'progress_summary', title: '进度', width: TABLE_WIDTHS.progress, slots: { default: 'progress' } },
    { field: 'asin', title: '竞品ASIN', width: TABLE_WIDTHS.asin },
    { field: 'marketplace', title: '竞品站点', width: TABLE_WIDTHS.site },
    { field: 'model', title: 'Ai模型', width: TABLE_WIDTHS.model, formatter: ({ row }) => modelText(row) },
    { field: 'template_name', title: '指令模板', width: TABLE_WIDTHS.template, showOverflow: true },
    { field: 'actual_cost_summary', title: '实际成本', width: TABLE_WIDTHS.cost, visible: isAdmin.value, slots: { default: 'cost' } },
    { field: 'image_count', title: '图片数量', width: TABLE_WIDTHS.imageCount },
    { field: 'created_at', title: '首次创建时间', width: TABLE_WIDTHS.firstTime, formatter: ({ cellValue }) => formatDateTime(cellValue) },
    { field: 'first_completed_at', title: '首次结束时间', width: TABLE_WIDTHS.firstTime, formatter: ({ cellValue }) => formatDateTime(cellValue) },
    { field: 'first_gen_duration', title: '首次生成耗时', width: TABLE_WIDTHS.duration, slots: { default: 'gen' } },
    { field: 'first_queue_duration', title: '首次排队耗时', width: TABLE_WIDTHS.duration, slots: { default: 'queue' } },
    { field: 'avg_duration', title: '平均生成时间', width: TABLE_WIDTHS.duration, slots: { default: 'avg' } },
    { field: 'result_summary', title: '生成结果', width: TABLE_WIDTHS.result, fixed: 'right', slots: { default: 'results' } }
  ],
  pagerConfig: {
    pageSize: page.size,
    currentPage: page.current,
    total: total.value,
    pageSizes: [10, 20, 50, 100],
    layouts: ['Total', 'Sizes', 'PrevPage', 'Number', 'NextPage', 'FullJump']
  }
})

const productColumns: VxeGridProps['columns'] = [
  { type: 'checkbox', width: TABLE_WIDTHS.checkbox, fixed: 'left', align: 'center', headerAlign: 'center' },
  { type: 'seq', width: TABLE_WIDTHS.seq, fixed: 'left', title: '#', align: 'center', headerAlign: 'center' },
  { field: 'image_summary', title: '图片', width: TABLE_WIDTHS.image, fixed: 'left', align: 'center', headerAlign: 'center', padding: false, slots: { default: 'image' } },
  { field: 'msku', title: 'MSKU', width: TABLE_WIDTHS.msku, fixed: 'left', showOverflow: true, formatter: ({ row }) => row.msku || '—' },
  { field: 'submitter_name', title: '递交人', width: TABLE_WIDTHS.submitter, formatter: ({ row }) => row.submitter_name ?? row.creator_name ?? '—' },
  { field: 'submitter_department', title: '部门', width: TABLE_WIDTHS.department, formatter: ({ row }) => row.submitter_department || '—' },
  { field: 'submitter_work_group', title: '小组', width: TABLE_WIDTHS.workGroup, formatter: ({ row }) => row.submitter_work_group || '—' },
  { field: 'status', title: '当前状态', width: TABLE_WIDTHS.status, slots: { default: 'status' } },
  { field: 'progress_summary', title: '进度', width: TABLE_WIDTHS.progress, slots: { default: 'progress' } },
  { field: 'asin', title: '竞品ASIN', width: TABLE_WIDTHS.asin },
  { field: 'marketplace', title: '竞品站点', width: TABLE_WIDTHS.site },
  { field: 'product_summary', title: '竞品资料', width: TABLE_WIDTHS.product, slots: { default: 'product' } },
  { field: 'actual_cost_summary', title: '实际成本', width: TABLE_WIDTHS.cost, visible: isAdmin.value, slots: { default: 'cost' } },
  { field: 'created_at', title: '首次创建日期', width: TABLE_WIDTHS.date, formatter: ({ cellValue }) => formatDate(cellValue) },
  { field: 'image_count', title: '图片数量', width: TABLE_WIDTHS.imageCount },
  { field: 'aplus_count', title: 'A+数量', width: TABLE_WIDTHS.aplus, align: 'center', formatter: ({ row }) => String(assetCount(row, 'aplus')) },
  { field: 'video_count', title: '视频数量', width: TABLE_WIDTHS.video, align: 'center', formatter: ({ row }) => String(assetCount(row, 'video')) },
  { field: 'image_status', title: '图片状态', width: TABLE_WIDTHS.imageResult, align: 'center', slots: { default: 'imageStatus' } },
  { field: 'aplus_status', title: 'A+状态', width: TABLE_WIDTHS.aplusResult, align: 'center', slots: { default: 'aplusStatus' } },
  { field: 'video_status', title: '视频状态', width: TABLE_WIDTHS.videoResult, align: 'center', slots: { default: 'videoStatus' } },
  { field: 'action', title: '操作', width: TABLE_WIDTHS.action, fixed: 'right', showOverflow: false, slots: { default: 'action' } }
]

const aplusColumns: VxeGridProps['columns'] = [
  { type: 'checkbox', width: TABLE_WIDTHS.checkbox, fixed: 'left', align: 'center', headerAlign: 'center' },
  { type: 'seq', width: TABLE_WIDTHS.seq, fixed: 'left', title: '#', align: 'center', headerAlign: 'center' },
  { field: 'image_summary', title: '图片', width: TABLE_WIDTHS.image, fixed: 'left', align: 'center', headerAlign: 'center', padding: false, slots: { default: 'image' } },
  { field: 'msku', title: 'MSKU', width: 116, fixed: 'left', showOverflow: true, formatter: ({ row }) => row.msku || '—' },
  { field: 'submitter_name', title: '递交人', width: TABLE_WIDTHS.submitter, formatter: ({ row }) => row.submitter_name ?? row.creator_name ?? '—' },
  { field: 'submitter_department', title: '部门', width: TABLE_WIDTHS.department, formatter: ({ row }) => row.submitter_department || '—' },
  { field: 'submitter_work_group', title: '小组', width: TABLE_WIDTHS.workGroup, formatter: ({ row }) => row.submitter_work_group || '—' },
  { field: 'status', title: 'A+状态', width: TABLE_WIDTHS.status, slots: { default: 'status' } },
  { field: 'progress_summary', title: '进度', width: TABLE_WIDTHS.progress, slots: { default: 'progress' } },
  { field: 'asin', title: '竞品ASIN', width: TABLE_WIDTHS.asin },
  { field: 'marketplace', title: '竞品站点', width: TABLE_WIDTHS.site },
  { field: 'model', title: 'Ai模型', width: TABLE_WIDTHS.model, formatter: ({ row }) => row.aplus_model ? formatDoubaoModelLabel(row.aplus_model) : '跟随系统默认' },
  { field: 'actual_cost_summary', title: '实际成本', width: TABLE_WIDTHS.cost, visible: isAdmin.value, slots: { default: 'cost' } },
  { field: 'created_at', title: '首次创建时间', width: TABLE_WIDTHS.firstTime, formatter: ({ cellValue }) => formatDateTime(cellValue) },
  { field: 'first_completed_at', title: '首次结束时间', width: TABLE_WIDTHS.firstTime, formatter: ({ cellValue }) => formatDateTime(cellValue) },
  { field: 'first_gen_duration', title: '首次生成耗时', width: TABLE_WIDTHS.duration, slots: { default: 'gen' } },
  { field: 'first_queue_duration', title: '首次排队耗时', width: TABLE_WIDTHS.duration, slots: { default: 'queue' } },
  { field: 'avg_duration', title: '平均生成时间', width: TABLE_WIDTHS.duration, slots: { default: 'avg' } },
  { field: 'action', title: '操作', width: TABLE_WIDTHS.action, fixed: 'right', showOverflow: false, slots: { default: 'action' } }
]

function orderGridColumns(
  baseColumns: VxeGridProps['columns'],
  order: string[]
): VxeGridProps['columns'] {
  const columns = baseColumns ?? []
  const fieldColumns = new Map(
    columns
      .filter((column) => typeof column.field === 'string')
      .map((column) => [column.field as string, column])
  )
  const specialColumns = columns.filter((column) => typeof column.field !== 'string')
  return [
    ...specialColumns,
    ...order
      .map((field) => fieldColumns.get(field))
      .filter((column): column is NonNullable<typeof column> => Boolean(column))
  ]
}

const currentGridColumns = computed<VxeGridProps['columns']>(() =>
  orderGridColumns(
    isProductMode.value
      ? productColumns
      : isAplusMode.value
        ? aplusColumns
        : gridOptions.columns,
    currentColumnOrder.value
  )
)

async function applyColumnConfiguration() {
  await nextTick()
  void gridRef.value?.loadColumn(currentGridColumns.value ?? [])
  await nextTick()
  applyColumnVisibility()
  gridRef.value?.recalculate()
}

watch(gridHeight, (height) => {
  gridOptions.height = height
  gridRef.value?.recalculate()
})

watch(columnMode, async () => {
  clearSelection()
  page.current = 1
  await loadData()
  await applyColumnConfiguration()
})
</script>

<template>
  <div class="task-list">
    <el-card ref="tableCardRef" shadow="never" class="table-card">
      <div ref="tableToolbarRef" class="table-toolbar">
        <div class="filter-region" :style="filterCssVars">
          <div class="filter-row">
            <el-select v-model="filters.searchField" class="search-field-filter">
              <el-option value="asin" label="竞品ASIN" />
              <el-option value="msku" label="MSKU" />
              <el-option value="brand_name" label="竞品品牌" />
              <el-option value="product_title" label="产品标题" />
            </el-select>
            <el-select v-model="filters.matchMode" class="match-mode-filter">
              <el-option value="exact" label="精确" />
              <el-option value="fuzzy" label="模糊" />
            </el-select>
            <div class="search-box">
              <el-input
                v-model="filters.keyword"
                class="asin-input"
                :placeholder="searchPlaceholder"
                @keyup.enter="handleSearch"
              >
                <template #suffix>
                  <el-icon
                    v-if="filters.keyword"
                    class="clear-icon"
                    title="清空"
                    @click.stop="filters.keyword = ''"
                  >
                    <CircleClose />
                  </el-icon>
                  <el-button
                    class="search-submit-button"
                    link
                    :icon="Search"
                    title="搜索"
                    @click="handleSearch"
                  />
                  <el-popover
                    v-model:visible="batchSearchVisible"
                    placement="bottom-end"
                    :width="300"
                    trigger="click"
                    :show-arrow="false"
                    popper-class="batch-search-popover"
                    @show="batchSearchText = filters.batchMskus.join('\n')"
                  >
                    <template #reference>
                      <el-button
                        class="batch-search-button"
                        link
                        :icon="DocumentCopy"
                        title="批量搜索（最多 1000 条 MSKU）"
                      />
                    </template>
                    <div class="batch-search-panel">
                      <div class="batch-search-tip">
                        精确搜索，一行一项，最多支持 1000 行
                      </div>
                      <el-input
                        v-model="batchSearchText"
                        type="textarea"
                        :rows="12"
                        resize="none"
                        class="batch-search-textarea"
                      />
                      <div class="batch-search-footer">
                        <el-button link @click="clearBatchSearch">清空</el-button>
                        <div class="batch-search-actions">
                          <el-button @click="batchSearchVisible = false">关闭</el-button>
                          <el-button type="primary" @click="submitBatchSearch">搜索</el-button>
                        </div>
                      </div>
                    </div>
                  </el-popover>
                </template>
              </el-input>
            </div>

            <div class="status-wrap">
              <el-select
                v-model="filters.status"
                placeholder="状态"
                clearable
                class="status-filter"
              >
                <el-option
                  v-for="o in availableStatusOptions"
                  :key="o.value"
                  :value="o.value"
                  :label="o.label"
                />
              </el-select>
            </div>

            <el-select
              v-model="filters.marketplace"
              placeholder="站点"
              clearable
              filterable
              class="marketplace-filter"
            >
              <el-option
                v-for="o in MARKETPLACE_OPTIONS"
                :key="o.code"
                :value="o.code"
                :label="formatMarketplaceLabel(o.code)"
              />
            </el-select>

            <el-select
              v-if="isProductMode"
              v-model="filters.assetType"
              placeholder="项目类型"
              clearable
              class="asset-type-filter"
            >
              <el-option value="image" label="图片" />
              <el-option value="aplus" label="A+" />
              <el-option value="video" label="视频" />
            </el-select>

            <el-input
              v-if="!isProductMode"
              v-model="filters.brand"
              class="brand-filter"
              placeholder="竞品品牌"
              clearable
              @keyup.enter="handleSearch"
            />

            <el-input
              v-model="filters.creator"
              class="creator-filter"
              placeholder="递交人"
              clearable
              @keyup.enter="handleSearch"
            />

            <el-select
              v-model="filters.department"
              class="department-filter"
              placeholder="部门"
              clearable
            >
              <el-option
                v-for="department in DEPARTMENT_OPTIONS"
                :key="department"
                :value="department"
                :label="department"
              />
            </el-select>

            <el-select
              v-model="filters.workGroup"
              class="work-group-filter"
              placeholder="小组"
              clearable
            >
              <el-option
                v-for="workGroup in availableWorkGroups"
                :key="workGroup"
                :value="workGroup"
                :label="workGroup"
              />
            </el-select>

            <div class="date-filter-group">
              <div v-if="isProductMode || isAplusMode" class="date-field-fixed">首次创建时间</div>
              <el-select
                v-else
                v-model="filters.dateField"
                class="date-field-select"
              >
                <el-option value="created_at" label="首次创建时间" />
                <el-option value="first_started_at" label="首次生成时间" />
              </el-select>
              <el-date-picker
                v-model="filters.dateRange"
                type="daterange"
                range-separator="-"
                :prefix-icon="Calendar"
                start-placeholder="开始日期"
                end-placeholder="结束日期"
                value-format="YYYY-MM-DD"
                class="date-filter"
              />
            </div>

            <el-button class="reset-button" @click="handleReset">重置</el-button>
          </div>
        </div>

        <div class="action-bar">
          <el-button
            v-if="isProductMode"
            type="primary"
            class="add-product-button"
            @click="router.push('/products/new')"
          >
            添加产品
          </el-button>
          <div class="toolbar-actions">
            <el-tooltip content="列配置">
              <el-button
                circle
                class="column-config-button"
                :icon="Setting"
                @click="openColumnConfiguration"
              />
            </el-tooltip>
            <el-tooltip content="自定义导出">
              <el-button
                circle
                class="export-button"
                :icon="Download"
                @click="openExportDialog"
              />
            </el-tooltip>
          </div>
        </div>
      </div>

      <vxe-grid
        ref="gridRef"
        v-bind="gridOptions"
        :columns="currentGridColumns"
        :data="tableData"
        :loading="loading"
        :pager-config="{ ...gridOptions.pagerConfig, total, currentPage: page.current, pageSize: page.size }"
        @page-change="handlePageChange"
        @checkbox-change="handleSelectionChange"
        @checkbox-all="handleSelectionChange"
      >
        <template #image="{ row }">
          <div class="thumb-cell">
            <el-popover
              placement="right"
              :width="galleryWidth(row)"
              trigger="hover"
              :show-after="120"
              :hide-after="0"
              popper-class="task-thumb-popover"
            >
              <template #reference>
                <el-image
                  v-if="productImageUrls(row)[0]"
                  :src="productImageUrls(row)[0]"
                  fit="cover"
                  lazy
                  class="row-thumb"
                />
                <img v-else :src="noImageUrl" alt="无图" class="row-thumb row-thumb-empty" />
              </template>
              <div class="thumb-gallery" @click="openResults(row)">
                <template v-if="productImageUrls(row).length">
                  <el-image
                    v-for="(url, index) in productImageUrls(row)"
                    :key="index"
                    :src="url"
                    fit="cover"
                    class="thumb-gallery-item"
                  />
                </template>
                <img
                  v-else
                  :src="noImageUrl"
                  alt="无图"
                  class="thumb-gallery-item thumb-gallery-item-empty"
                />
              </div>
            </el-popover>
          </div>
        </template>
        <template #status="{ row }">
          <StatusTag :status="displayedStatus(row)" />
        </template>
        <template #progress="{ row }">
          <span :class="{ 'progress-done': progressDone(row) }">
            {{ progressText(row) }}
          </span>
        </template>
        <template #cost="{ row }">
          {{ formatMoney(Number(row.actual_cost ?? calcActualCost(row.result_models, row.result_reference_counts))) }}
        </template>
        <template #product="{ row }">
          <el-popover
            placement="right-start"
            :width="560"
            trigger="hover"
            :show-after="180"
            :hide-after="0"
            popper-class="product-data-popover"
          >
            <template #reference>
              <span class="product-data-summary">
                {{ productDataSummary(row) }}
              </span>
            </template>
            <div class="product-data-card">
              <div class="product-data-card-head">
                <span>竞品资料</span>
                <span class="product-data-count">
                  {{ row.product_bullets?.length || 0 }} 条五点 · {{ row.product_images?.length || 0 }} 张图
                </span>
              </div>
              <div class="product-data-line">
                <span class="product-data-label">品牌：</span>
                <span class="product-data-value">{{ row.brand_name || '—' }}</span>
              </div>
              <div class="product-data-line">
                <span class="product-data-label">标题：</span>
                <span class="product-data-value">{{ row.product_title || '—' }}</span>
              </div>
              <div class="product-data-line product-data-bullets">
                <span class="product-data-label">五点：</span>
                <ol v-if="row.product_bullets?.length" class="product-bullet-list">
                  <li v-for="(bullet, bulletIndex) in row.product_bullets" :key="bulletIndex">
                    {{ bullet }}
                  </li>
                </ol>
                <span v-else class="product-data-value">暂未获取五点描述</span>
              </div>
              <div class="product-data-line product-data-images">
                <span class="product-data-label">图片：</span>
                <div v-if="row.product_images?.length" class="product-image-grid">
                  <el-image
                    v-for="(imageUrl, imageIndex) in row.product_images"
                    :key="`${imageUrl}-${imageIndex}`"
                    :src="imageUrl"
                    :preview-src-list="row.product_images"
                    :initial-index="Number(imageIndex)"
                    fit="cover"
                    lazy
                    preview-teleported
                    class="product-data-image"
                  >
                    <template #error>
                      <div class="product-data-image-error">加载失败</div>
                    </template>
                  </el-image>
                </div>
                <span v-else class="product-data-value">暂未获取竞品图片</span>
              </div>
            </div>
          </el-popover>
        </template>
        <template #imageStatus="{ row }">
          <StatusTag v-if="projectStatus(row, 'image')" :status="projectStatus(row, 'image')" />
          <span v-else>—</span>
        </template>
        <template #aplusStatus="{ row }">
          <StatusTag v-if="projectStatus(row, 'aplus')" :status="projectStatus(row, 'aplus')" />
          <span v-else>—</span>
        </template>
        <template #videoStatus="{ row }">
          <StatusTag v-if="projectStatus(row, 'video')" :status="projectStatus(row, 'video')" />
          <span v-else>—</span>
        </template>
        <template #gen="{ row }">
          {{ firstGenerationText(row) }}
        </template>
        <template #queue="{ row }">
          {{ firstQueueText(row) }}
        </template>
        <template #avg="{ row }">
          {{ avgText(row) }}
        </template>
        <template #results="{ row }">
          <el-button link type="primary" size="small" @click="openResults(row)">查看</el-button>
        </template>
        <template #action="{ row }">
          <el-button
            v-if="isProductMode || isAplusMode"
            link
            type="primary"
            size="small"
            @click="openResults(row)"
          >
            查看
          </el-button>
          <el-button
            v-if="isProductMode"
            link
            type="danger"
            size="small"
            @click="handleDelete(row)"
          >
            删除
          </el-button>
        </template>
        <template #empty>
          <el-empty
            :description="isProductMode ? '暂无产品记录' : isAplusMode ? '暂无 A+ 生成任务' : '暂无图片生成任务'"
            :image-size="72"
          />
        </template>
      </vxe-grid>
    </el-card>

    <el-dialog
      v-model="columnConfigVisible"
      title="列配置"
      width="760px"
      align-center
      @closed="finishColumnPointerDrag"
    >
      <div class="column-config-tip">
        勾选需要展示的列；右侧拖动可调整顺序，锁定列必选但仍可调整位置。
      </div>
      <div class="column-template-row">
        <el-input
          v-model="templateName"
          placeholder="输入模板名称，例如：日常运营"
          clearable
        />
        <el-button type="primary" plain @click="saveColumnTemplate">保存为模板</el-button>
      </div>
      <div v-if="currentTemplates.length" class="saved-template-row">
        <span class="column-config-tip">我的模板：</span>
        <el-tag
          v-for="template in currentTemplates"
          :key="template.name"
          effect="plain"
          closable
          class="column-template-tag"
          @click="applyColumnTemplate(template)"
          @close.stop="deleteColumnTemplate(template)"
        >
          {{ template.name }}
        </el-tag>
      </div>
      <div class="freeze-settings">
        <span class="column-config-tip">冻结列：</span>
        <span>左侧</span>
        <el-input-number
          v-model="draftLeftFrozen"
          :min="0"
          :max="8"
          size="small"
        />
        <span>右侧</span>
        <el-input-number
          v-model="draftRightFrozen"
          :min="0"
          :max="8"
          size="small"
        />
      </div>
      <div class="column-config-layout">
        <section class="column-config-section">
          <div class="column-config-section-title">显示字段</div>
          <div class="column-config-list">
            <el-checkbox
              v-for="column in currentColumnOptions"
              :key="`config-${column.field}`"
              :model-value="draftColumnVisibility[column.field] !== false"
              :disabled="column.locked"
              @change="setDraftColumnVisibility(column.field, Boolean($event))"
            >
              {{ column.title }}
            </el-checkbox>
          </div>
        </section>
        <section class="column-config-section">
          <div class="column-config-head">
            <span class="column-config-section-title">
              已选（{{ draftSelectedColumns.length }}）
            </span>
            <span class="column-config-tip">拖动调整顺序</span>
          </div>
          <div class="selected-column-list">
            <div
              v-for="(column, index) in draftSelectedColumns"
              :key="`selected-${column.field}`"
              class="selected-column-item"
              :class="{ 'is-dragging': draggedColumnField === column.field }"
              :data-column-field="column.field"
              @pointerdown="handleColumnPointerDown($event, column.field)"
            >
              <el-icon class="selected-column-drag"><Rank /></el-icon>
              <span class="selected-column-index">{{ index + 1 }}</span>
              <span class="selected-column-title">{{ column.title }}</span>
              <el-icon v-if="column.locked" class="selected-column-lock" title="必选列">
                <Lock />
              </el-icon>
            </div>
          </div>
        </section>
      </div>
      <template #footer>
        <el-button @click="resetColumnDraft">恢复默认</el-button>
        <el-button @click="columnConfigVisible = false">取消</el-button>
        <el-button type="primary" @click="saveAndApplyColumnConfiguration">
          保存并应用
        </el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="exportDialogVisible"
      title="自定义导出列"
      width="520px"
      align-center
    >
      <div class="column-config-head">
        <span class="column-config-tip">
          已勾选 {{ exportableColumnOptions.filter((column) => exportSelection[column.field] !== false).length }}
          / {{ exportableColumnOptions.length }} 列
        </span>
        <el-button
          link
          type="primary"
          @click="toggleAllExportColumns(exportableColumnOptions.some((column) => exportSelection[column.field] === false))"
        >
          {{ exportableColumnOptions.some((column) => exportSelection[column.field] === false) ? '全选' : '取消全选' }}
        </el-button>
      </div>
      <div class="column-config-list export-column-list">
        <el-checkbox
          v-for="column in exportableColumnOptions"
          :key="`export-${column.field}`"
          v-model="exportSelection[column.field]"
        >
          {{ column.title }}
        </el-checkbox>
      </div>
      <template #footer>
        <el-button @click="exportDialogVisible = false">取消</el-button>
        <el-button type="primary" @click="exportCsv">导出 CSV</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style lang="scss" scoped>
.task-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 0;
}

.table-card {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;

  :deep(> .el-card__body) {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    padding: 0;
  }
}

.table-card :deep(.vxe-grid) {
  margin: 0 12px 10px;
}

.table-card :deep(.vxe-table--header-wrapper),
.table-card :deep(.vxe-header--row),
.table-card :deep(.vxe-header--column) {
  height: 40px;
}

.table-card :deep(.vxe-header--column) {
  padding: 0;
}

.table-card :deep(.vxe-table--fixed-left-wrapper .vxe-table--body-wrapper.fixed-left--wrapper),
.table-card :deep(.vxe-table--fixed-right-wrapper .vxe-table--body-wrapper.fixed-right--wrapper) {
  top: 40px !important;
}

.table-card :deep(.vxe-body--column) {
  height: 48px !important;
  padding: 6px 0;
  box-sizing: border-box;
}

.table-card :deep(.vxe-body--row) {
  height: 48px !important;
}

.table-card :deep(.vxe-body--column .vxe-cell) {
  padding: 0 8px;
  line-height: 18px;
  height: auto !important;
  min-height: 18px;
}

.table-card :deep(.vxe-body--column.col--checkbox .vxe-cell) {
  padding: 0 0 0 3px;
}

.table-toolbar {
  display: block;
  flex-shrink: 0;
}

.filter-region {
  padding: 10px 0 2px 20px;
}

.filter-row {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 6px;
  height: auto;
  min-height: 38px;
}

.action-bar {
  display: flex;
  align-items: flex-start;
  min-height: 38px;
  padding: 0 12px;
}

.table-toolbar {
  :deep(.el-input__wrapper),
  :deep(.el-select__wrapper),
  :deep(.el-date-editor) {
    min-height: 30px;
    height: 30px;
  }

  :deep(.el-input__inner),
  :deep(.el-range-input) {
    font-size: 12px;
  }

  :deep(.el-button:not(.is-link)) {
    height: 30px;
    padding: 5px 10px;
    border-radius: 15px;
  }

  :deep(.el-button.is-circle) {
    width: 30px;
    min-width: 30px;
    padding: 5px;
  }
}

.search-box {
  position: relative;
  width: var(--filter-search-box);
  max-width: 100%;
}

.search-submit-button {
  margin-left: 2px;
}

.batch-search-button {
  width: 18px;
  height: 18px;
  padding: 2px;
  margin-left: 2px;
}

.search-field-filter {
  width: var(--filter-search-field);
  flex-shrink: 0;
}

.match-mode-filter {
  width: var(--filter-match-mode);
  flex-shrink: 0;
}

.asin-input {
  width: 100%;
}

.search-icon {
  cursor: pointer;
  color: #909399;

  &:hover {
    color: #409eff;
  }
}

.asin-total {
  font-size: 11px;
  color: #909399;
  margin-left: 4px;

  &.danger {
    color: #f56c6c;
  }
}

.clear-icon {
  cursor: pointer;
  color: #909399;

  &:hover {
    color: #c0c4cc;
  }
}

.status-filter {
  width: 100%;
}

.status-wrap {
  width: var(--filter-status);
  flex-shrink: 0;
}

.marketplace-filter {
  width: var(--filter-site);
  flex-shrink: 0;
}

.asset-type-filter {
  width: var(--filter-asset);
  flex-shrink: 0;
}

.brand-filter,
.creator-filter {
  width: var(--filter-creator);
  flex-shrink: 0;
}

.department-filter {
  width: var(--filter-department);
  flex-shrink: 0;
}

.work-group-filter {
  width: var(--filter-work-group);
  flex-shrink: 0;
}

.date-filter-group {
  width: var(--filter-date-group);
  min-width: 0;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  height: 30px;

  :deep(.el-date-editor) {
    width: var(--filter-date-range) !important;
    min-width: 0 !important;
    border-radius: 0 2px 2px 0;
  }

  :deep(.el-range-input) {
    width: 48px;
  }

  :deep(.el-range-separator) {
    padding: 0 4px;
  }
}

.date-field-fixed,
.date-field-select {
  width: var(--filter-date-type);
  flex-shrink: 0;
  height: 30px;
}

.date-field-fixed {
  display: flex;
  align-items: center;
  padding: 0 10px;
  border: 1px solid #dcdfe6;
  border-right: 0;
  border-radius: 2px 0 0 2px;
  background: #fff;
  color: #606266;
  font-size: 12px;
  white-space: nowrap;
}

.date-field-select {
  :deep(.el-select__wrapper) {
    border-radius: 2px 0 0 2px;
  }
}

.reset-button,
.add-product-button,
.column-config-button,
.export-button,
.create-button {
  flex-shrink: 0;
}

.table-toolbar :deep(.add-product-button.el-button:not(.is-link)) {
  --el-button-bg-color: #005bf5;
  --el-button-border-color: #005bf5;
  --el-button-hover-bg-color: #337dff;
  --el-button-hover-border-color: #337dff;
  --el-button-active-bg-color: #004bd1;
  --el-button-active-border-color: #004bd1;
  height: 30px;
  margin-right: 6px;
  padding: 5px 10px;
  border-radius: 4px;
  font-weight: 400;
  line-height: 18px;
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.toolbar-actions .el-button {
  margin-left: 0;
}

.column-config-tip {
  color: #909399;
  font-size: 12px;
}

.column-config-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.column-config-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 16px;
  max-height: 360px;
  overflow-y: auto;
}

.export-column-list {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.column-template-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.column-config-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
  gap: 16px;
  margin-top: 14px;
}

.column-config-section {
  min-width: 0;
  padding: 12px;
  border: 1px solid #e7ebf0;
  border-radius: 6px;
  background: #fafbfc;
}

.column-config-section-title {
  color: #3f4854;
  font-size: 12px;
  font-weight: 600;
}

.column-config-section > .column-config-section-title {
  margin-bottom: 10px;
}

.selected-column-list {
  max-height: 360px;
  overflow-y: auto;
}

.selected-column-item {
  height: 34px;
  padding: 0 8px;
  border-bottom: 1px solid #ebedf0;
  display: flex;
  align-items: center;
  gap: 8px;
  color: #4f5965;
  font-size: 12px;
  cursor: grab;
  user-select: none;
  touch-action: none;
  transition:
    background-color 0.15s ease,
    opacity 0.15s ease,
    transform 0.15s ease;

  &:hover {
    background: #f1f6fd;
  }

  &.is-dragging {
    opacity: 0.65;
    transform: scale(0.985);
    background: #eaf3ff;
    cursor: grabbing;
  }
}

.selected-column-drag {
  flex-shrink: 0;
  color: #a8b0ba;
}

.selected-column-index {
  width: 24px;
  flex-shrink: 0;
  color: #9ca5b0;
  text-align: right;
}

.selected-column-title {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.selected-column-lock {
  flex-shrink: 0;
  color: #b58b25;
}

.saved-template-row,
.freeze-settings {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.column-template-tag {
  cursor: pointer;
}

:global(.batch-search-popover) {
  padding: 0 !important;
}

.batch-search-panel {
  width: 100%;
  background: #fff;
}

.batch-search-tip {
  padding: 9px 12px;
  border-bottom: 1px solid #e7ebf0;
  color: #7f8894;
  font-size: 12px;
}

.batch-search-textarea {
  :deep(.el-textarea__inner) {
    min-height: 268px !important;
    padding: 10px 12px;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    resize: none;
  }
}

.batch-search-footer {
  min-height: 42px;
  padding: 6px 10px;
  border-top: 1px solid #e7ebf0;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.batch-search-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.progress-done {
  color: #67c23a;
}

.product-data-summary {
  display: block;
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: help;
}

:global(.product-data-popover) {
  padding: 0 !important;
}

.product-data-card {
  max-height: 420px;
  overflow-y: auto;
  padding: 16px 18px;
  scrollbar-gutter: stable;
}

.product-data-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
  padding-bottom: 10px;
  border-bottom: 1px solid #ebeef5;
  color: #303133;
  font-size: 14px;
  font-weight: 600;
}

.product-data-count {
  flex-shrink: 0;
  color: #909399;
  font-size: 11px;
  font-weight: 400;
}

.product-data-line {
  display: flex;
  align-items: flex-start;
  gap: 2px;
  margin-bottom: 10px;
  font-size: 12px;
  line-height: 1.65;
}

.product-data-label {
  flex-shrink: 0;
  color: #303133;
  font-weight: 600;
}

.product-data-value {
  min-width: 0;
  color: #606266;
  word-break: break-word;
}

.product-data-bullets {
  margin-bottom: 0;
}

.product-bullet-list {
  margin: 0;
  padding-left: 22px;
  color: #606266;
}

.product-bullet-list li + li {
  margin-top: 8px;
}

.product-data-images {
  margin-top: 12px;
  margin-bottom: 0;
}

.product-image-grid {
  display: grid;
  grid-template-columns: repeat(5, 84px);
  gap: 8px;
  min-width: 0;
}

.product-data-image {
  width: 84px;
  height: 84px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  background: #f7f8fa;
  cursor: zoom-in;
}

.product-data-image-error {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  color: #909399;
  font-size: 12px;
}

.product-result-thumb {
  width: 36px;
  height: 36px;
  display: block;
  margin: 0 auto;
  vertical-align: top;
  border: 1px solid #ebeef5;
  border-radius: 4px;
  cursor: zoom-in;
}

.thumb-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
}

.row-thumb {
  width: 36px;
  height: 36px;
  border-radius: 4px;
  border: 1px solid #ebeef5;
  cursor: zoom-in;
}

.row-thumb-empty {
  object-fit: contain;
  background: #f7f8fa;
  padding: 2px;
  box-sizing: border-box;
}

.thumb-gallery {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  cursor: pointer;
}

.thumb-gallery-item {
  flex: 0 0 auto;
  width: 96px;
  height: 96px;
  border-radius: 6px;
  border: 1px solid #ebeef5;
}

.thumb-gallery-item-empty {
  object-fit: contain;
  background: #f7f8fa;
}

:deep(td.col-image-cell) {
  padding: 0;
}

:deep(td.col-image-cell .vxe-cell) {
  padding: 0;
  height: 100%;
}

:deep(td.col-image-cell .vxe-cell--wrapper) {
  width: 100%;
  height: 100%;
}

:global(.task-thumb-popover) {
  padding: 8px;
}

.create-button {
  margin-left: auto;
}

@media (max-width: 1100px) {
  .filter-row {
    height: auto;
    min-height: 38px;
    flex-wrap: wrap;
  }

  .search-box {
    width: var(--filter-search-box);
  }
}
</style>
