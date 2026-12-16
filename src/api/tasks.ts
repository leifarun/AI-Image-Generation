import { requireSupabase } from '@/api/supabase'
import {
  fetchDefaultImageModel,
  fetchMaxCompetitorImages
} from '@/api/settings'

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
  aplus_model: string | null
  aplus_status: string | null
  aplus_error_message: string | null
  aplus_note: string | null
  aplus_master_path: string | null
  aplus_master_thumbnail_path: string | null
  aplus_reference_image: string | null
  aplus_count: number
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
  submitter_name?: string
  submitter_department?: string | null
  submitter_work_group?: string | null
  creator_name?: string
}

export interface TaskResultRow {
  id: string
  image_path: string | null
  thumbnail_path: string | null
  model: string | null
  reference_count: number
  subtemplate_id: string | null
  asset_type: string
  asset_index: number | null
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
    .eq('asset_type', 'image')
    .eq('status', 'succeeded')
    .not('image_path', 'is', null)
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)

  const grouped: Record<string, TaskResultImage[]> = {}
  for (const row of (data ?? []) as TaskResultImage[]) {
    if (!row.image_path) continue
    ;(grouped[row.task_id] ??= []).push({
      ...row,
      image_path: row.thumbnail_path || row.image_path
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
  /** 默认按图片展示状态过滤；A+ 列表按 aplus_status 过滤。 */
  statusMode?: 'image' | 'aplus'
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
  if (query.status) {
    if (query.statusMode === 'aplus') {
      if (query.status === 'waiting') {
        builder = builder.in('aplus_status', ['queued', 'generating'])
      } else if (query.status === 'pending_dev') {
        builder = builder.is('aplus_status', null)
      } else {
        builder = builder.eq('aplus_status', query.status)
      }
    } else {
      builder = builder.eq('display_status', query.status)
    }
  }
  if (query.statuses?.length) {
    builder = builder.in(
      query.statusMode === 'aplus' ? 'aplus_status' : 'display_status',
      query.statuses
    )
  }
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

  return { rows: (data ?? []) as TaskRow[], total: count ?? 0 }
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
    void supabase.functions.invoke('process-task').catch(() => {
      // 触发失败不影响任务创建（cron 定时任务也会兜底处理）
    })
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

  const { data, error } = await supabase
    .from('task_view')
    .select('*')
    .eq('id', id)
    .single()
  if (error) throw new Error(error.message)

  const { data: results, error: resError } = await supabase
    .from('task_results')
    .select('id, image_path, thumbnail_path, model, reference_count, subtemplate_id, asset_type, asset_index, status, error_message')
    .eq('task_id', id)
    .order('created_at', { ascending: true })
  let resolvedResults: Array<Record<string, unknown>> | null = results
  if (resError) {
    // 0076 迁移执行前，task_results 尚无 asset_type / asset_index 字段，回退到旧查询。
    const { data: legacyResults, error: legacyError } = await supabase
      .from('task_results')
      .select('id, image_path, thumbnail_path, model, reference_count, subtemplate_id, status, error_message')
      .eq('task_id', id)
      .order('created_at', { ascending: true })
    if (legacyError) throw new Error(legacyError.message)
    resolvedResults = legacyResults
  }

  const { data: costEvents, error: costError } = await supabase
    .from('task_cost_events')
    .select('id, subtemplate_id, model, reference_count, amount, created_at')
    .eq('task_id', id)
    .order('created_at', { ascending: true })
  if (costError) throw new Error(costError.message)

  return {
    ...(data as unknown as TaskRow),
    results: (resolvedResults ?? []).map(
      (row) => ({ ...row, asset_type: row.asset_type ?? 'image' })
    ) as TaskResultRow[],
    cost_events: (costEvents ?? []) as TaskCostEvent[]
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
  void supabase.functions.invoke('process-task').catch(() => {
    // 触发失败不影响任务状态（cron 也会兜底）
  })
}

/** 重做任务：重置为排队/待抓取，并触发一次处理器 */
export async function retryTask(id: string): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase.rpc('retry_task', { p_task_id: id })
  if (error) throw new Error(error.message)
  void supabase.functions.invoke('process-task').catch(() => {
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
  void supabase.functions.invoke('process-task').catch(() => {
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
  void supabase.functions.invoke('process-task').catch(() => {
    // 触发失败不影响任务状态（cron 也会兜底）
  })
}

/** 开始（或重新）生成 A+ 全宽长图：写回模型与说明后入队。 */
export async function startAplusGeneration(
  id: string,
  model: string,
  note: string
): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase
    .from('tasks')
    .update({
      aplus_model: model.trim() || null,
      aplus_note: note.trim() || null,
      aplus_status: 'queued',
      aplus_error_message: null
    })
    .eq('id', id)
  if (error) throw new Error(error.message)
  void supabase.functions.invoke('process-task').catch(() => {
    // 触发失败不影响任务状态（cron 也会兜底）
  })
}

/** 保存 A+ 纠正参考图（生成前或生成后均可）。 */
export async function saveAplusReferenceImage(id: string, imageUrl: string): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase
    .from('tasks')
    .update({ aplus_reference_image: imageUrl.trim() || null })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

function extractResultPath(stored: string): string | null {
  const marker = '/object/public/task-results/'
  if (stored.includes(marker)) return stored.slice(stored.indexOf(marker) + marker.length)
  if (stored.startsWith('results/')) return stored
  return null
}

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>()
const SIGNED_URL_TTL_MS = 55 * 60 * 1000

/** 结果图存在私有桶，批量生成临时签名地址（减少请求次数） */
export async function resolveTaskResultUrls(imagePaths: string[]): Promise<string[]> {
  if (!imagePaths.length) return []
  const supabase = requireSupabase()
  const now = Date.now()
  imagePaths.forEach((stored) => {
    const path = extractResultPath(stored)
    if (!path) return
    const cached = signedUrlCache.get(path)
    if (cached && cached.expiresAt <= now) signedUrlCache.delete(path)
  })
  const resolved: Array<string | null> = imagePaths.map((stored) => {
    if (stored.includes('/object/sign/')) return stored
    if (stored.startsWith('http') && !stored.includes('/object/public/task-results/')) return stored
    const path = extractResultPath(stored)
    const cached = path ? signedUrlCache.get(path) : null
    if (cached && cached.expiresAt > now) return cached.url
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
    const { data, error } = await supabase.storage.from('task-results').createSignedUrls(paths, 3600)
    if (!error && data) {
      const byPath = new Map<string, string>()
      for (const item of data) {
        if (item.path && item.signedUrl) byPath.set(item.path, item.signedUrl)
      }
      needed.forEach(({ index, path }) => {
        const signed = byPath.get(path)
        if (signed) {
          resolved[index] = signed
          signedUrlCache.set(path, {
            url: signed,
            expiresAt: now + SIGNED_URL_TTL_MS
          })
        }
      })
    }
    // 批量失败时逐张兜底
    const missing = needed.filter(({ index }) => resolved[index] === null)
    if (missing.length) {
      await Promise.all(
        missing.map(async ({ index, path }) => {
          const { data: one } = await supabase.storage.from('task-results').createSignedUrl(path, 3600)
          if (one?.signedUrl) {
            resolved[index] = one.signedUrl
            signedUrlCache.set(path, {
              url: one.signedUrl,
              expiresAt: now + SIGNED_URL_TTL_MS
            })
          }
        })
      )
    }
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
  const { error } = await supabase.storage.from('task-references').upload(path, file, {
    contentType: file.type || 'application/octet-stream',
    upsert: false
  })
  if (error) throw new Error(`上传图片失败：${error.message}`)

  const { data, error: signError } = await supabase.storage
    .from('task-references')
    .createSignedUrl(path, 60 * 60 * 24 * 7)
  if (signError || !data?.signedUrl) throw new Error('生成图片地址失败')
  return data.signedUrl
}
