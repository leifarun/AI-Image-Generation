<script setup lang="ts">
import { computed, nextTick, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CircleClose, Search } from '@element-plus/icons-vue'
import type { VxeGridProps, VxeGridInstance } from 'vxe-table'
import { useWindowSize } from '@vueuse/core'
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
import { MARKETPLACE_OPTIONS, formatMarketplaceLabel } from '@/constants/marketplace'
import { calcActualCost, formatDoubaoModelLabel, formatMoney } from '@/constants/pricing'
import {
  formatDate,
  formatDateTime,
  formatDurationMs,
  diffMs,
  avgGenerationMs
} from '@/utils/datetime'
import { useUserStore } from '@/stores/user'

defineOptions({ name: 'TaskListView' })

const userStore = useUserStore()
const router = useRouter()
const route = useRoute()
const isAdmin = computed(() => userStore.role === 'admin')
const isProductMode = computed(() => route.name === 'product-list')
const gridRef = ref<VxeGridInstance>()
const { width: viewportWidth, height: viewportHeight } = useWindowSize()
const gridHeight = computed(() =>
  Math.max(360, viewportHeight.value - (viewportWidth.value < 1100 ? 330 : 220))
)

const filters = reactive({
  asin: '',
  searchField: 'asin' as 'asin' | 'msku' | 'brand_name' | 'product_title',
  matchMode: 'exact' as 'exact' | 'fuzzy',
  status: '',
  marketplace: '',
  brand: '',
  creator: '',
  assetType: '' as '' | AssetType,
  dateRange: [] as string[]
})

const parsedAsins = computed(() =>
  [...new Set(
    filters.asin
      .split(/[\s,，;；]+/)
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean)
  )]
)
const searchPlaceholder = computed(() => {
  if (filters.searchField === 'asin' && filters.matchMode === 'exact') {
    return '搜索 ASIN，支持批量（最多 100 个）'
  }
  const labels = {
    asin: '竞品ASIN',
    msku: 'MSKU',
    brand_name: '竞品品牌',
    product_title: '产品标题'
  }
  return `按${labels[filters.searchField]}${filters.matchMode === 'fuzzy' ? '模糊' : '精确'}搜索`
})

const tableData = ref<TaskRow[]>([])
const thumbnails = ref<Record<string, string>>({})
const resultThumbs = ref<Record<string, string[]>>({})
const noImageUrl = `${import.meta.env.BASE_URL}no-image.png`
const loading = ref(false)
const selectedRows = ref<TaskRow[]>([])
const total = ref(0)
const page = reactive({ current: 1, size: 20 })
let lastLoadedAt = 0
const CACHE_TTL_MS = 30_000
const columnConfigVisible = ref(false)
const exportDialogVisible = ref(false)
const taskColumnVisibility = reactive<Record<string, boolean>>({})
const productColumnVisibility = reactive<Record<string, boolean>>({})
const exportSelection = reactive<Record<string, boolean>>({})

async function loadData() {
  loading.value = true
  try {
    const batchAsinSearch = filters.searchField === 'asin' && filters.matchMode === 'exact'
    const result = await fetchTasks({
      page: page.current,
      pageSize: page.size,
      asins: batchAsinSearch && parsedAsins.value.length ? parsedAsins.value : undefined,
      keyword: filters.asin.trim() && !batchAsinSearch ? filters.asin.trim() : undefined,
      keywordField: filters.searchField,
      keywordMode: filters.matchMode,
      status: filters.status || undefined,
      marketplace: filters.marketplace || undefined,
      brand: filters.brand.trim() || undefined,
      creator: filters.creator.trim() || undefined,
      assetType: isProductMode.value
        ? filters.assetType || undefined
        : 'image',
      from: filters.dateRange[0] ? new Date(filters.dateRange[0]).toISOString() : undefined,
      to: filters.dateRange[1] ? new Date(filters.dateRange[1]).toISOString() : undefined
    })
    tableData.value = result.rows
    total.value = result.total
    void loadThumbnails(result.rows)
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
  const ids: string[] = []
  const offsets: number[] = []
  const allPaths: string[] = []
  for (const row of rows) {
    const generatedImages = imagesByTask[row.id] ?? []
    const paths = resultImagesLoaded
      ? orderedGeneratedImagePaths(row, generatedImages)
      : (row.result_image_paths?.length
          ? row.result_image_paths
          : row.first_result_image
            ? [row.first_result_image]
            : []
        ).filter(Boolean)
    if (!paths.length) continue
    ids.push(row.id)
    offsets.push(allPaths.length)
    allPaths.push(...paths)
  }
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
  const first: Record<string, string> = {}
  for (const [id, urls] of Object.entries(next)) {
    if (urls[0]) first[id] = urls[0]
  }
  thumbnails.value = { ...thumbnails.value, ...first }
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
      row.result_image_paths?.length
        ? row.result_image_paths
        : row.first_result_image
          ? [row.first_result_image]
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
  const batchAsinSearch = filters.searchField === 'asin' && filters.matchMode === 'exact'
  return {
    page: pageNumber,
    pageSize,
    asins: batchAsinSearch && parsedAsins.value.length ? parsedAsins.value : undefined,
    keyword: filters.asin.trim() && !batchAsinSearch ? filters.asin.trim() : undefined,
    keywordField: filters.searchField,
    keywordMode: filters.matchMode,
    status: filters.status || undefined,
    marketplace: filters.marketplace || undefined,
    brand: filters.brand.trim() || undefined,
    creator: filters.creator.trim() || undefined,
    assetType: isProductMode.value ? filters.assetType || undefined : 'image',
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
  if (filters.searchField === 'asin' && filters.matchMode === 'exact' && parsedAsins.value.length > 100) {
    ElMessage.warning(`最多查询 100 个 ASIN，当前识别到 ${parsedAsins.value.length} 个`)
    return
  }
  page.current = 1
  clearSelection()
  loadData()
}

function handleReset() {
  filters.asin = ''
  filters.searchField = 'asin'
  filters.matchMode = 'exact'
  filters.status = ''
  filters.marketplace = ''
  filters.brand = ''
  filters.creator = ''
  filters.assetType = ''
  filters.dateRange = []
  page.current = 1
  clearSelection()
  loadData()
}

function progressText(row: TaskRow): string {
  if (!hasRequestedAsset(row, 'image')) return '—'
  const done = Number(row.succeeded_count ?? 0)
  const total = Math.max(1, Number(row.image_count ?? 0))
  return `${done}/${total}`
}

function hasRequestedAsset(row: TaskRow, type: AssetType): boolean {
  const requested = row.requested_asset_types?.length ? row.requested_asset_types : ['image']
  return requested.includes(type)
}

function assetCount(row: TaskRow, type: AssetType): number {
  return hasRequestedAsset(row, type) ? 1 : 0
}

function assetResultText(row: TaskRow, type: AssetType): string {
  if (!hasRequestedAsset(row, type)) return '—'
  return '待开发'
}

function modelText(row: TaskRow): string {
  return formatDoubaoModelLabel(row.model || row.result_models?.[0])
}

function productDataSummary(row: TaskRow): string {
  const title = row.product_title?.trim() ?? ''
  const brand = row.brand_name?.trim() ?? ''
  const bulletCount = row.product_bullets?.length ?? 0
  const imageCount = row.product_images?.length ?? 0
  if (!title && !brand && !bulletCount && !imageCount) return '待抓取'
  const identity = [brand, title].filter(Boolean).join(' · ')
  if (identity) return identity
  return `五点 ${bulletCount} 条 / 图片 ${imageCount} 张`
}

function firstGenerationText(row: TaskRow): string {
  return formatDurationMs(diffMs(row.first_started_at, row.first_completed_at))
}

function firstQueueText(row: TaskRow): string {
  return formatDurationMs(diffMs(row.created_at, row.first_completed_at))
}

function avgText(row: TaskRow): string {
  return formatDurationMs(avgGenerationMs(row.first_started_at, row.first_completed_at, row.image_count))
}

function galleryWidth(row: TaskRow): number {
  const count = Math.max(1, resultThumbs.value[row.id]?.length ?? 1)
  return Math.min(820, Math.max(220, count * 104 + 16))
}

interface ListColumnOption {
  field: string
  title: string
  locked?: boolean
  exportable?: boolean
  exportValue: (row: TaskRow, index: number) => string | number
}

const taskColumnOptions: ListColumnOption[] = [
  { field: 'image_summary', title: '图片', locked: true, exportValue: (row) => thumbnails.value[row.id] ?? row.first_result_image ?? '' },
  { field: 'msku', title: 'MSKU', locked: true, exportValue: (row) => row.msku ?? '' },
  { field: 'submitter_name', title: '递交人', exportValue: (row) => row.submitter_name ?? row.creator_name ?? '' },
  { field: 'status', title: '当前状态', exportValue: (row) => getStatusLabel(row.display_status || row.status) },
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
  { field: 'image_summary', title: '图片', locked: true, exportValue: (row) => thumbnails.value[row.id] ?? row.first_result_image ?? '' },
  { field: 'msku', title: 'MSKU', locked: true, exportValue: (row) => row.msku ?? '' },
  { field: 'submitter_name', title: '递交人', exportValue: (row) => row.submitter_name ?? row.creator_name ?? '' },
  { field: 'status', title: '当前状态', exportValue: (row) => getStatusLabel(row.display_status || row.status) },
  { field: 'progress_summary', title: '进度', exportValue: (row) => progressText(row) },
  { field: 'asin', title: '竞品ASIN', exportValue: (row) => row.asin },
  { field: 'marketplace', title: '竞品站点', exportValue: (row) => row.marketplace },
  { field: 'product_summary', title: '竞品资料', exportValue: (row) => productDataSummary(row) },
  { field: 'actual_cost_summary', title: '实际成本', exportValue: (row) => Number(row.actual_cost ?? calcActualCost(row.result_models, row.result_reference_counts)).toFixed(2) },
  { field: 'created_at', title: '首次创建日期', exportValue: (row) => formatDate(row.created_at) },
  { field: 'image_count', title: '图片数量', exportValue: (row) => row.image_count ?? 0 },
  { field: 'aplus_count', title: 'A+数量', exportValue: (row) => assetCount(row, 'aplus') },
  { field: 'video_count', title: '视频数量', exportValue: (row) => assetCount(row, 'video') },
  { field: 'image_result', title: '图片生成结果', exportValue: (row) => thumbnails.value[row.id] ?? row.first_result_image ?? '' },
  { field: 'aplus_result', title: 'A+生成结果', exportValue: (row) => assetResultText(row, 'aplus') },
  { field: 'video_result', title: '视频生成结果', exportValue: (row) => assetResultText(row, 'video') },
  { field: 'action', title: '操作', locked: true, exportable: false, exportValue: () => '' }
]

const currentColumnOptions = computed(() =>
  isProductMode.value ? productColumnOptions : taskColumnOptions
)
const currentColumnVisibility = computed(() =>
  isProductMode.value ? productColumnVisibility : taskColumnVisibility
)
const exportableColumnOptions = computed(() =>
  currentColumnOptions.value.filter((column) => column.exportable !== false)
)

function loadColumnPreferences() {
  for (const [mode, options, target] of [
    ['task', taskColumnOptions, taskColumnVisibility],
    ['product', productColumnOptions, productColumnVisibility]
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
  }
}

function saveColumnPreferences() {
  const mode = isProductMode.value ? 'product' : 'task'
  localStorage.setItem(
    `column-config:${mode}`,
    JSON.stringify(currentColumnVisibility.value)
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
}

function setColumnVisibility(field: string, visible: boolean) {
  currentColumnVisibility.value[field] = visible
  if (visible) {
    void gridRef.value?.showColumn(field)
  } else {
    void gridRef.value?.hideColumn(field)
  }
  saveColumnPreferences()
}

function resetColumnVisibility() {
  for (const option of currentColumnOptions.value) {
    currentColumnVisibility.value[option.field] = true
    void gridRef.value?.showColumn(option.field)
  }
  saveColumnPreferences()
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
    link.download = `${isProductMode.value ? '产品管理' : '任务'}导出-${dayjs().format('YYYYMMDD-HHmm')}.csv`
    link.click()
    URL.revokeObjectURL(url)
    exportDialogVisible.value = false
    ElMessage.success(
      `已导出 ${rows.length} 条${selectedRows.value.length ? '勾选' : '筛选'}${isProductMode.value ? '产品' : '任务'}`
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
  router.push(`/tasks/${row.id}`)
}

function handlePageChange({ currentPage, pageSize }: { currentPage: number; pageSize: number }) {
  page.current = currentPage
  page.size = pageSize
  loadData()
}

function autoLoad() {
  if (Date.now() - lastLoadedAt > CACHE_TTL_MS) loadData()
}

onMounted(async () => {
  loadData()
  await nextTick()
  applyColumnVisibility()
})

onActivated(async () => {
  autoLoad()
  gridRef.value?.recalculate()
  await nextTick()
  applyColumnVisibility()
})

const gridOptions = reactive<VxeGridProps>({
  border: true,
  showOverflow: true,
  align: 'left',
  headerAlign: 'center',
  cellClassName: ({ column }) => (column.title === '图片' ? 'col-image-cell' : ''),
  height: gridHeight.value,
  minHeight: 320,
  rowConfig: { keyField: 'id' },
  checkboxConfig: { reserve: true, highlight: true },
  columnConfig: { resizable: true },
  columns: [
    { type: 'checkbox', width: 44, fixed: 'left', align: 'center', headerAlign: 'center' },
    { type: 'seq', width: 44, fixed: 'left', title: '#', align: 'center', headerAlign: 'center' },
    { field: 'image_summary', title: '图片', width: 64, fixed: 'left', align: 'center', headerAlign: 'center', padding: false, slots: { default: 'image' } },
    { field: 'msku', title: 'MSKU', width: 116, fixed: 'left', showOverflow: true, formatter: ({ row }) => row.msku || '—' },
    { field: 'submitter_name', title: '递交人', width: 90, formatter: ({ row }) => row.submitter_name ?? row.creator_name ?? '—' },
    {
      field: 'status',
      title: '当前状态',
      width: 96,
      slots: { default: 'status' }
    },
    { field: 'progress_summary', title: '进度', width: 78, slots: { default: 'progress' } },
    { field: 'asin', title: '竞品ASIN', width: 118 },
    { field: 'marketplace', title: '竞品站点', width: 96 },
    { field: 'model', title: 'Ai模型', width: 150, formatter: ({ row }) => modelText(row) },
    { field: 'template_name', title: '指令模板', width: 140, showOverflow: true },
    { field: 'actual_cost_summary', title: '实际成本', width: 90, visible: isAdmin.value, slots: { default: 'cost' } },
    { field: 'image_count', title: '图片数量', width: 84 },
    { field: 'created_at', title: '首次创建时间', width: 136, formatter: ({ cellValue }) => formatDateTime(cellValue) },
    { field: 'first_completed_at', title: '首次结束时间', width: 136, formatter: ({ cellValue }) => formatDateTime(cellValue) },
    { field: 'first_gen_duration', title: '首次生成耗时', width: 110, slots: { default: 'gen' } },
    { field: 'first_queue_duration', title: '首次排队耗时', width: 110, slots: { default: 'queue' } },
    { field: 'avg_duration', title: '平均生成时间', width: 110, slots: { default: 'avg' } },
    { field: 'result_summary', title: '生成结果', width: 77, fixed: 'right', slots: { default: 'results' } }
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
  { type: 'checkbox', width: 44, fixed: 'left', align: 'center', headerAlign: 'center' },
  { type: 'seq', width: 44, fixed: 'left', title: '#', align: 'center', headerAlign: 'center' },
  { field: 'image_summary', title: '图片', width: 64, fixed: 'left', align: 'center', headerAlign: 'center', padding: false, slots: { default: 'image' } },
  { field: 'msku', title: 'MSKU', width: 120, fixed: 'left', showOverflow: true, formatter: ({ row }) => row.msku || '—' },
  { field: 'submitter_name', title: '递交人', width: 90, formatter: ({ row }) => row.submitter_name ?? row.creator_name ?? '—' },
  { field: 'status', title: '当前状态', width: 96, slots: { default: 'status' } },
  { field: 'progress_summary', title: '进度', width: 78, slots: { default: 'progress' } },
  { field: 'asin', title: '竞品ASIN', width: 118 },
  { field: 'marketplace', title: '竞品站点', width: 96 },
  { field: 'product_summary', title: '竞品资料', width: 240, slots: { default: 'product' } },
  { field: 'actual_cost_summary', title: '实际成本', width: 90, visible: isAdmin.value, slots: { default: 'cost' } },
  { field: 'created_at', title: '首次创建日期', width: 120, formatter: ({ cellValue }) => formatDate(cellValue) },
  { field: 'image_count', title: '图片数量', width: 84 },
  { field: 'aplus_count', title: 'A+数量', width: 80, align: 'center', formatter: ({ row }) => String(assetCount(row, 'aplus')) },
  { field: 'video_count', title: '视频数量', width: 80, align: 'center', formatter: ({ row }) => String(assetCount(row, 'video')) },
  { field: 'image_result', title: '图片生成结果', width: 112, align: 'center', slots: { default: 'imageResult' } },
  { field: 'aplus_result', title: 'A+生成结果', width: 100, align: 'center', formatter: ({ row }) => assetResultText(row, 'aplus') },
  { field: 'video_result', title: '视频生成结果', width: 100, align: 'center', formatter: ({ row }) => assetResultText(row, 'video') },
  { field: 'action', title: '操作', width: 110, fixed: 'right', showOverflow: false, slots: { default: 'action' } }
]

watch(gridHeight, (height) => {
  gridOptions.height = height
  gridRef.value?.recalculate()
})

watch(isProductMode, async () => {
  clearSelection()
  await nextTick()
  applyColumnVisibility()
  gridRef.value?.recalculate()
})
</script>

<template>
  <div class="task-list">
    <el-card shadow="never" class="table-card">
      <div class="table-toolbar">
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
            v-model="filters.asin"
            class="asin-input"
            :placeholder="searchPlaceholder"
            @keyup.enter="handleSearch"
          >
            <template #prefix>
              <el-icon class="search-icon" @click="handleSearch"><Search /></el-icon>
            </template>
            <template #suffix>
              <el-icon
                v-if="filters.asin"
                class="clear-icon"
                title="清空"
                @click.stop="filters.asin = ''"
              >
                <CircleClose />
              </el-icon>
              <span
                v-if="filters.searchField === 'asin' && filters.matchMode === 'exact'"
                class="asin-total"
                :class="{ danger: parsedAsins.length > 100 }"
              >
                {{ parsedAsins.length }}/100
              </span>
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
            <el-option v-for="o in TASK_STATUS_LIST" :key="o.value" :value="o.value" :label="o.label" />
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
          placeholder="生成内容"
          clearable
          class="asset-type-filter"
        >
          <el-option value="image" label="图片" />
          <el-option value="aplus" label="A+" />
          <el-option value="video" label="视频" />
        </el-select>

        <el-input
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

        <div class="date-wrap">
          <el-date-picker
            v-model="filters.dateRange"
            type="daterange"
            range-separator="至"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            value-format="YYYY-MM-DD"
            class="date-filter"
          />
        </div>

        <el-button class="column-config-button" @click="columnConfigVisible = true">列配置</el-button>
        <el-button class="reset-button" @click="handleReset">重置</el-button>
        <el-button class="export-button" @click="openExportDialog">导出 CSV</el-button>
        <el-button
          v-if="isProductMode"
          type="primary"
          class="create-button"
          @click="router.push('/products/new')"
        >
          新建产品
        </el-button>
      </div>

      <vxe-grid
        ref="gridRef"
        v-bind="gridOptions"
        :columns="isProductMode ? productColumns : gridOptions.columns"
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
                  v-if="thumbnails[row.id]"
                  :src="thumbnails[row.id]"
                  fit="cover"
                  lazy
                  class="row-thumb"
                />
                <img v-else :src="noImageUrl" alt="无图" class="row-thumb row-thumb-empty" />
              </template>
              <div class="thumb-gallery" @click="openResults(row)">
                <template v-if="resultThumbs[row.id]?.length">
                  <el-image
                    v-for="(url, index) in resultThumbs[row.id]"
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
          <StatusTag :status="row.display_status || row.status" />
        </template>
        <template #progress="{ row }">
          <span :class="{ 'progress-done': (row.succeeded_count ?? 0) >= row.image_count }">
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
        <template #imageResult="{ row }">
          <el-image
            v-if="hasRequestedAsset(row, 'image') && thumbnails[row.id]"
            :src="thumbnails[row.id]"
            :preview-src-list="resultThumbs[row.id] ?? [thumbnails[row.id]]"
            fit="cover"
            preview-teleported
            class="product-result-thumb"
          />
          <span v-else>{{ hasRequestedAsset(row, 'image') ? '待生成' : '—' }}</span>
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
            v-if="isProductMode"
            link
            type="primary"
            size="small"
            @click="openResults(row)"
          >
            查看
          </el-button>
          <el-button link type="danger" size="small" @click="handleDelete(row)">删除</el-button>
        </template>
        <template #empty>
          <el-empty
            :description="isProductMode ? '暂无产品记录' : '暂无任务，点击左上方「新建任务」开始'"
            :image-size="72"
          />
        </template>
      </vxe-grid>
    </el-card>

    <el-dialog
      v-model="columnConfigVisible"
      title="列配置"
      width="440px"
      align-center
    >
      <div class="column-config-tip">勾选需要展示的列，固定列为必选。</div>
      <el-checkbox-group class="column-config-list">
        <el-checkbox
          v-for="column in currentColumnOptions"
          :key="`config-${column.field}`"
          :model-value="currentColumnVisibility[column.field] !== false"
          :disabled="column.locked"
          @change="setColumnVisibility(column.field, Boolean($event))"
        >
          {{ column.title }}
        </el-checkbox>
      </el-checkbox-group>
      <template #footer>
        <el-button @click="resetColumnVisibility">恢复默认</el-button>
        <el-button type="primary" @click="columnConfigVisible = false">完成</el-button>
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
      <el-checkbox-group class="column-config-list export-column-list">
        <el-checkbox
          v-for="column in exportableColumnOptions"
          :key="`export-${column.field}`"
          v-model="exportSelection[column.field]"
        >
          {{ column.title }}
        </el-checkbox>
      </el-checkbox-group>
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
  }
}

.table-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 10px;
  flex-shrink: 0;
}

.search-box {
  position: relative;
  width: min(280px, 100%);
}

.search-field-filter {
  width: 110px;
  flex-shrink: 0;
}

.match-mode-filter {
  width: 88px;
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
  width: 130px;
  flex-shrink: 0;
}

.marketplace-filter {
  width: 120px;
  flex-shrink: 0;
}

.asset-type-filter {
  width: 120px;
  flex-shrink: 0;
}

.brand-filter,
.creator-filter {
  width: 130px;
  flex-shrink: 0;
}

.date-wrap {
  width: 210px;
  min-width: 0;
  flex-shrink: 0;

  :deep(.el-date-editor) {
    width: 100% !important;
    min-width: 0 !important;
  }

  :deep(.el-range-input) {
    width: 70px;
  }

  :deep(.el-range-separator) {
    padding: 0 4px;
  }
}

.reset-button,
.column-config-button,
.export-button,
.create-button {
  flex-shrink: 0;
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
  font-size: 12px;
  font-weight: 400;
}

.product-data-line {
  display: flex;
  align-items: flex-start;
  gap: 2px;
  margin-bottom: 10px;
  font-size: 13px;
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
  width: 56px;
  height: 56px;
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
  .table-toolbar {
    flex-wrap: wrap;
  }

  .create-button {
    margin-left: 0;
  }

  .search-box {
    width: 300px;
  }
}
</style>
