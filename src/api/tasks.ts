import { requireSupabase } from '@/api/supabase'
import {
  fetchDefaultImageModel,
  fetchMaxCompetitorImages
} from '@/api/settings'
import { ExpiringUrlCache } from '@/utils/expiringUrlCache'
import { getResultThumbnailPath } from '@/utils/taskImage'
import { signNeonStorageUrls, uploadNeonObject, wakeNeonWorker } from '@/api/neonBackend'

export type AssetType = 'image' | 'aplus' | 'video'

export interface TaskRow {
  id: string
  asin: string
  msku: string | null
  marketplace: string
  selling_points: string
  template_id: string | null
  model: string | null
  fetch_mode: 'auto' | 'manual' | null
  product_title: string | null
  brand_name: string | null
  product_bullets: string[] | null
  product_images: string[] | null
  subtemplate_ids: string[] | null
  initial_subtemplate_ids: string[] | null
  subtemplate_notes: Record<string, string> | null
  subtemplate_models: Record<string, string> | null
  subtemplate_reference_images: Record<string, string> | null
  subtemplate_prompts: Record<string, string> | null
  redo_subtemplate_id: string | null
  redo_subtemplate_ids: string[] | null
  status: string
  display_status?: string
  image_count: number
  requested_asset_types?: AssetType[]
  succeeded_count: number
  failed_count?: number
  result_models: string[] | null
  result_reference_counts: number[] | null
  actual_cost: number
  created_by: string
  created_at: string
  updated_at: string
  first_started_at: string | null
  first_completed_at: string | null
  first_result_image: string | null
  first_result_thumbnail: string | null
  result_image_paths?: string[] | null
  result_thumbnail_paths?: string[] | null
  /** 关联查询得到的模板名与提交人姓名 */
  template_name?: string
  submitter_name?: string | null
  submitter_department?: string | null
  submitter_work_group?: string | null
  creator_name?: string | null
}

export interface TaskResultRow {
  id: string
  image_path: string | null
  thumbnail_path: string | null
  model: string | null
  reference_count: number
  subtemplate_id: string | null
  status: string
  error_message: string | null
}

export interface TaskResultImage {
  task_id: string
  image_path: string
  thumbnail_path?: string | null
  subtemplate_id: string | null
  created_at: string
}

/** 任务列表悬停相册：只读取成功生成的图片，不包含纠正参考图。 */
export async function fetchTaskResultImages(
  taskIds: string[]
): Promise<Record<string, TaskResultImage[]>> {
  if (!taskIds.length) return {}
  const supabase = requireSupabase()
  const { data, error } = await supabase
    .from('task_results')
    .select('task_id, image_path, thumbnail_path, subtemplate_id, created_at')
    .in('task_id', taskIds)
    .eq('status', 'succeeded')
    .not('image_path', 'is', null)
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)

  const grouped: Record<string, TaskResultImage[]> = {}
  for (const row of (data ?? []) as TaskResultImage[]) {
    if (!row.image_path) continue
    ;(grouped[row.task_id] ??= []).push({
      ...row,
      image_path: getResultThumbnailPath(row) || ''
    })
  }
  return grouped
}

export interface TaskListQuery {
  page: number
  pageSize: number
  assetType?: AssetType
  asins?: string[]
  mskus?: string[]
  keyword?: string
  keywordField?: 'asin' | 'msku' | 'brand_name' | 'product_title'
  keywordMode?: 'exact' | 'fuzzy'
  status?: string
  statuses?: string[]
  marketplace?: string
  brand?: string
  creator?: string
  department?: string
  workGroup?: string
  dateField?: 'created_at' | 'first_started_at'
  from?: string
  to?: string
  sortField?: string
  sortOrder?: 'asc' | 'desc'
}

export interface TaskListResult {
  rows: TaskRow[]
  total: number
}

/** 任务列表：服务端分页 + 筛选 + 排序 + 关联模板名/提交人（查视图 task_view） */
export async function fetchTasks(query: TaskListQuery): Promise<TaskListResult> {
  const supabase = requireSupabase()
  const from = (query.page - 1) * query.pageSize
  const to = from + query.pageSize - 1

  let builder = supabase
    .from('task_view')
    .select('*', { count: 'exact' })
    .range(from, to)

  if (query.asins?.length) builder = builder.in('asin', query.asins)
  if (query.mskus?.length) builder = builder.in('msku', query.mskus)
  if (query.keyword) {
    const field = query.keywordField ?? 'asin'
    if (query.keywordMode === 'fuzzy') {
      builder = builder.ilike(field, `%${query.keyword}%`)
    } else {
      builder = builder.eq(field, query.keyword)
    }
  }
  if (query.assetType) builder = builder.contains('requested_asset_types', [query.assetType])
  if (query.status) builder = builder.eq('display_status', query.status)
  if (query.statuses?.length) builder = builder.in('display_status', query.statuses)
  if (query.marketplace) builder = builder.eq('marketplace', query.marketplace)
  if (query.brand) builder = builder.ilike('brand_name', `%${query.brand.trim()}%`)
  if (query.creator) builder = builder.ilike('submitter_name', `%${query.creator.trim()}%`)
  if (query.department) builder = builder.eq('submitter_department', query.department)
  if (query.workGroup) builder = builder.eq('submitter_work_group', query.workGroup)
  const dateField = query.dateField ?? 'created_at'
  if (query.from) builder = builder.gte(dateField, query.from)
  if (query.to) builder = builder.lte(dateField, query.to)

  const sortField = query.sortField || 'created_at'
  const sortOrder = query.sortOrder || 'desc'
  builder = builder.order(sortField, { ascending: sortOrder === 'asc' })

  const { data, error, count } = await builder
  if (error) throw new Error(error.message)

  const rows = (data ?? []) as TaskRow[]
  if (!rows.length) return { rows, total: count ?? 0 }

  // task_view uses security_invoker, so profiles RLS hides other employees' fields.
  // Fetch only profile summaries attached to these already-visible task rows.
  const { data: submitterInfo, error: submitterError } = await supabase.rpc(
    'get_task_submitter_info',
    { p_task_ids: rows.map((row) => row.id) }
  )
  if (submitterError) throw new Error(submitterError.message)
  const submitterByTaskId = new Map(
    ((submitterInfo ?? []) as Array<{
      task_id: string
      submitter_name: string | null
      creator_name: string | null
      submitter_department: string | null
      submitter_work_group: string | null
    }>).map((item) => [item.task_id, item])
  )

  return {
    rows: rows.map((row) => ({ ...row, ...submitterByTaskId.get(row.id) })),
    total: count ?? 0
  }
}

export interface CreateTaskInput {
  asin: string
  msku: string
  marketplace: string
  selling_points: string
  asset_types?: AssetType[]
  template_id: string | null
  subtemplate_ids?: string[]
  subtemplate_notes?: Record<string, string>
  subtemplate_models?: Record<string, string>
  subtemplate_reference_images?: Record<string, string>
  model?: string
  product_title?: string
  brand_name?: string
  product_bullets?: string[]
  product_images?: string[]
  estimated_cost?: number
}

/** 新建任务：初始状态 pending_fetch，提交人自动取当前登录用户；image_count 由模板决定 */
export async function createTask(input: CreateTaskInput): Promise<string> {
  const supabase = requireSupabase()
  const assetTypes = [...new Set(input.asset_types?.length ? input.asset_types : ['image'])]
  const imageRequested = assetTypes.includes('image')
  if (imageRequested && !input.template_id) {
    throw new Error('请选择指令模板')
  }
  if (imageRequested && !input.subtemplate_ids?.length) {
    const { data: activeChildren } = await supabase
      .from('sop_templates')
      .select('id')
      .eq('parent_id', input.template_id)
      .eq('is_active', true)
      .limit(1)
    if (activeChildren?.length) {
      throw new Error('请至少勾选一张要生成的图片')
    }
  }
  const productTitle = input.product_title?.trim() ?? ''
  const brandName = input.brand_name?.trim() ?? ''
  const productBullets = (input.product_bullets ?? []).map((item) => item.trim()).filter(Boolean)
  const productImages = (input.product_images ?? []).map((item) => item.trim()).filter(Boolean)
  const maxCompetitorImages = await fetchMaxCompetitorImages()
  if (productImages.length > maxCompetitorImages) {
    throw new Error(`竞品图片最多 ${maxCompetitorImages} 张`)
  }
  const hasManualProductData = Boolean(
    productTitle || brandName || productBullets.length || productImages.length
  )

  // 先取模板的 image_count
  let imageCount = imageRequested ? 1 : 0
  if (imageRequested && input.subtemplate_ids?.length) {
    imageCount = input.subtemplate_ids.length
  } else if (imageRequested && input.template_id) {
    const { data: tpl } = await supabase
      .from('sop_templates')
      .select('image_count')
      .eq('id', input.template_id)
      .single()
    imageCount = tpl?.image_count ?? 1
  }

  const model = (input.model?.trim() || await fetchDefaultImageModel()).trim()
  const { data, error } = await supabase
    .from('tasks')
    .insert({
      asin: input.asin.trim(),
      msku: input.msku.trim(),
      marketplace: input.marketplace,
      selling_points: input.selling_points.trim(),
      template_id: input.template_id,
      model,
      requested_asset_types: assetTypes,
      image_count: imageCount,
      subtemplate_ids: input.subtemplate_ids ?? [],
      subtemplate_notes: input.subtemplate_notes ?? {},
      subtemplate_models: input.subtemplate_models ?? {},
      subtemplate_reference_images: input.subtemplate_reference_images ?? {},
      product_title: productTitle || null,
      brand_name: brandName || null,
      product_bullets: productBullets.length ? productBullets : null,
      product_images: productImages.length ? productImages : null,
      estimated_cost: Math.max(0, Number(input.estimated_cost ?? 0)),
      status: imageRequested && hasManualProductData ? 'queued' : 'pending_fetch',
      fetch_mode: hasManualProductData ? 'manual' : 'auto'
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)

  // 提交后立即触发一次任务处理器（让任务尽快进入队列处理）
  if (imageRequested) {
    triggerTaskProcessor(true)
  }

  return data.id
}

/** 新建前校验：当前生成记录中是否已存在相同 MSKU */
export async function checkMskuExists(msku: string): Promise<boolean> {
  const value = msku.trim()
  if (!value) return false
  const supabase = requireSupabase()
  const { data, error } = await supabase
    .from('task_view')
    .select('id')
    .eq('msku', value)
    .limit(1)
  if (error) throw new Error(error.message)
  return Boolean(data && data.length > 0)
}

/** 图片任务详情（查视图拿模板名/提交人，另查结果图片列表） */
export interface TaskCostEvent {
  id: string
  subtemplate_id: string | null
  model: string | null
  reference_count: number
  amount: number
  created_at: string
}

export async function fetchTaskDetail(id: string): Promise<
  TaskRow & {
    results: TaskResultRow[]
    cost_events: TaskCostEvent[]
  }
> {
  const supabase = requireSupabase()
  const { data, error } = await supabase.rpc('get_task_detail', { p_task_id: id })
  if (error || !data) throw new Error(error?.message || '任务不存在')

  const payload = data as {
    task: TaskRow
    results: TaskResultRow[] | null
    cost_events: TaskCostEvent[] | null
  }

  return {
    ...payload.task,
    results: payload.results ?? [],
    cost_events: payload.cost_events ?? []
  }
}

/** 删除任务（本人或管理员） */
export async function deleteTask(id: string): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase.from('tasks').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

/** 编辑竞品资料（等待输出前、失败/成功后重新生成前均可） */
export async function updateTaskProductData(
  id: string,
  data: {
    selling_points: string
    product_title: string
    brand_name: string
    product_bullets: string[]
    product_images: string[]
    asin?: string
    marketplace?: string
  }
): Promise<void> {
  const productTitle = data.product_title.trim()
  const brandName = data.brand_name.trim()
  const productBullets = data.product_bullets.map((item) => item.trim()).filter(Boolean)
  const productImages = data.product_images.map((item) => item.trim()).filter(Boolean)
  const maxCompetitorImages = await fetchMaxCompetitorImages()
  if (productImages.length > maxCompetitorImages) {
    throw new Error(`竞品图片最多 ${maxCompetitorImages} 张`)
  }
  const hasManualData = Boolean(
    productTitle || brandName || productBullets.length || productImages.length
  )
  const payload: Record<string, unknown> = {
    selling_points: data.selling_points.trim(),
    product_title: productTitle || null,
    brand_name: brandName || null,
    product_bullets: productBullets.length ? productBullets : null,
    product_images: productImages.length ? productImages : null,
    fetch_mode: hasManualData ? 'manual' : 'auto'
  }
  const asin = data.asin?.trim()
  if (asin) payload.asin = asin
  if (data.marketplace) payload.marketplace = data.marketplace
  const supabase = requireSupabase()
  const { error } = await supabase
    .from('tasks')
    .update(payload)
    .eq('id', id)
  if (error) throw new Error(error.message)
}

/** 保存每个子模板的自定义要求（会追加到对应子模板内容里） */
export async function updateTaskSubtemplateNotes(
  id: string,
  notes: Record<string, string>
): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase
    .from('tasks')
    .update({ subtemplate_notes: notes })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

/** 保存每个子模板使用的模型 */
export async function updateTaskSubtemplateModels(
  id: string,
  models: Record<string, string>
): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase
    .from('tasks')
    .update({ subtemplate_models: models })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

/** 保存每个子模板的纠正参考图（本地上传或 URL 地址） */
export async function updateTaskSubtemplateReferenceImages(
  id: string,
  images: Record<string, string>
): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase
    .from('tasks')
    .update({ subtemplate_reference_images: images })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

/** 更新任务选中的子模板，并把任务重新排队以补做新增的图片（不删除已有结果）。 */
export async function updateTaskSubtemplateIds(
  id: string,
  subtemplateIds: string[]
): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase.rpc('update_task_subtemplates', {
    p_task_id: id,
    p_subtemplate_ids: subtemplateIds
  })
  if (error) throw new Error(error.message)
  void wakeNeonWorker().catch(() => {
    // 触发失败不影响任务状态（cron 也会兜底）
  })
}

/** 重做任务：重置为排队/待抓取，并触发一次处理器 */
export async function retryTask(id: string): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase.rpc('retry_task', { p_task_id: id })
  if (error) throw new Error(error.message)
  void wakeNeonWorker().catch(() => {
    // 触发失败不影响任务状态（cron 也会兜底）
  })
}

/** 只重做某一个子模板对应的图片 */
export async function retryTaskImage(id: string, subtemplateId: string): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase.rpc('retry_task_image', {
    p_task_id: id,
    p_subtemplate_id: subtemplateId
  })
  if (error) throw new Error(error.message)
  void wakeNeonWorker().catch(() => {
    // 触发失败不影响任务状态（cron 也会兜底）
  })
}

/** 一次重做多个子模板，由任务处理器按顺序逐张执行。 */
export async function retryTaskImages(
  id: string,
  subtemplateIds: string[]
): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase.rpc('retry_task_images', {
    p_task_id: id,
    p_subtemplate_ids: subtemplateIds
  })
  if (error) throw new Error(error.message)
  void wakeNeonWorker().catch(() => {
    // 触发失败不影响任务状态（cron 也会兜底）
  })
}

function extractResultPath(stored: string): string | null {
  const neonMarker = 'neon://task-results/'
  if (stored.startsWith(neonMarker)) return stored.slice(neonMarker.length)
  const marker = '/object/public/task-results/'
  if (stored.includes(marker)) return stored.slice(stored.indexOf(marker) + marker.length)
  if (stored.startsWith('results/')) return stored
  return null
}

const referenceMarker = 'neon://task-references/'

export function extractReferencePath(stored: string): string | null {
  return stored.startsWith(referenceMarker) ? stored.slice(referenceMarker.length) : null
}

/** 把私有参考图永久路径临时签成浏览器可直接加载的地址。 */
export async function resolveReferenceImageUrls(values: string[]): Promise<string[]> {
  const needed = new Map<number, string>()
  values.forEach((value, index) => {
    const path = extractReferencePath(value)
    if (path) needed.set(index, path)
  })
  if (!needed.size) return [...values]

  const paths = [...needed.values()]
  const signed = await signNeonStorageUrls('task-references', paths, 3600).catch(() => [])
  const byIndex = new Map<string, string>()
  ;[...needed.entries()].forEach(([index, path], signedIndex) => {
    const url = signed[signedIndex]
    if (url) byIndex.set(String(index), url)
  })
  return values.map((value, index) => byIndex.get(String(index)) ?? value)
}

const SIGNED_URL_TTL_MS = 55 * 60 * 1000
const signedUrlCache = new ExpiringUrlCache('aipic-studio:result-urls:v1')
const PROCESSOR_WAKE_INTERVAL_MS = 30 * 1000
let lastProcessorWakeAt = 0

async function activateSignedUrlCache(supabase: ReturnType<typeof requireSupabase>): Promise<void> {
  const { data } = await supabase.auth.getSession()
  const scope = data.session?.user.id ?? 'anonymous'
  const storage = typeof window !== 'undefined' ? window.sessionStorage : null
  signedUrlCache.activate(scope, storage)
}

/**
 * 任务处理中页面的轻量唤醒。后台兜底 Cron 已降为每小时，
 * 页面存在待处理图片时最多每 30 秒补触发一次，任务结束后自动停止。
 */
export function triggerTaskProcessor(force = false): boolean {
  const now = Date.now()
  if (!force && now - lastProcessorWakeAt < PROCESSOR_WAKE_INTERVAL_MS) return false
  lastProcessorWakeAt = now
  void wakeNeonWorker().catch(() => {
    // 触发失败不影响当前页面；后台兜底任务仍会继续处理。
  })
  return true
}

/** 结果图存在私有桶，批量生成临时签名地址（减少请求次数） */
export async function resolveTaskResultUrls(imagePaths: string[]): Promise<string[]> {
  if (!imagePaths.length) return []
  const supabase = requireSupabase()
  await activateSignedUrlCache(supabase)
  const now = Date.now()
  const resolved: Array<string | null> = imagePaths.map((stored) => {
    if (stored.includes('/object/sign/')) return stored
    if (stored.startsWith('http') && !stored.includes('/object/public/task-results/')) return stored
    const path = extractResultPath(stored)
    const cached = path ? signedUrlCache.get(path) : null
    if (cached) return cached
    return null
  })

  const needed: Array<{ index: number; path: string }> = []
  imagePaths.forEach((stored, index) => {
    if (resolved[index] !== null) return
    const path = extractResultPath(stored)
    if (path) needed.push({ index, path })
  })

  if (needed.length) {
    const paths = needed.map((item) => item.path)
    const signedUrls = await signNeonStorageUrls('task-results', paths, 3600).catch((error) => {
      // eslint-disable-next-line no-console
      console.error('[结果图签名失败]', error)
      return []
    })
    needed.forEach(({ index, path }, neededIndex) => {
      const signed = signedUrls[neededIndex]
      if (!signed) return
      resolved[index] = signed
      signedUrlCache.set(path, signed, now + SIGNED_URL_TTL_MS)
    })
  }

  return imagePaths.map((stored, index) => resolved[index] ?? stored)
}

/** 上传本地参考图到员工个人目录，并返回 7 天有效的签名地址 */
export async function uploadReferenceImage(file: File): Promise<string> {
  const supabase = requireSupabase()
  const { data: session } = await supabase.auth.getSession()
  const userId = session.session?.user.id
  if (!userId) throw new Error('登录状态已失效，请重新登录')

  const safeName = file.name.replace(/[^\w.\-]+/g, '_')
  const path = `${userId}/${Date.now()}-${safeName}`
  await uploadNeonObject('task-references', path, file, file.type || 'application/octet-stream')
  return `${referenceMarker}${path}`
}
