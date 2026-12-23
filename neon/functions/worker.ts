// ============================================================
// Neon Function：图片任务处理器
// 职责：领取任务 → 抓取亚马逊资料 → 组装指令 → 调用豆包 → 保存结果
// 触发：cron 定时 + 任务提交后前端主动调用
// ============================================================

import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'
import { attachDatabasePool } from '@neon/functions'
import { fetchWithToken, NeonPostgrestClient } from '@neon/neon-js'
import { NodeHttpHandler } from '@smithy/node-http-handler'
import { HttpsProxyAgent } from 'https-proxy-agent'
import { Image } from 'imagescript'
import { Pool } from 'pg'
import {
  FOURS_API_GEMINI_IMAGE_MODEL_IDS,
  FOURS_API_OPENAI_IMAGE_MODEL_IDS,
  getImageModelPrice
} from '../../supabase/functions/process-task/model-pricing'

const NEON_AUTH_BASE_URL = process.env.NEON_AUTH_BASE_URL || ''
const NEON_DATA_API_URL = process.env.NEON_DATA_API_URL || ''
const WORKER_EMAIL = process.env.NEON_WORKER_EMAIL || ''
const WORKER_PASSWORD = process.env.NEON_WORKER_PASSWORD || ''
const ARK_API_KEY = process.env.ARK_API_KEY || ''
const ARK_BASE_URL = process.env.ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3'
const FOURS_API_KEY = process.env.FOURS_API_KEY || process.env.RELAY_API_KEY || ''
const FOURS_API_BASE_URL = process.env.FOURS_API_BASE_URL || 'https://4sapi.com'

const FOURS_API_OPENAI_IMAGE_MODELS = new Set(FOURS_API_OPENAI_IMAGE_MODEL_IDS)
const FOURS_API_GEMINI_IMAGE_MODELS = new Set(FOURS_API_GEMINI_IMAGE_MODEL_IDS)

interface GeneratedImage {
  b64: string | null
  url: string | null
  mimeType?: string
}

interface SavedImageResult {
  imagePath: string
  thumbnailPath: string
  downloadBytes: Uint8Array
}

const FALLBACK_DOUBAO_MODEL = process.env.DOUBAO_MODEL || 'doubao-seedream-5-5-261028'
// 平台单次后台任务硬上限约 150 秒；模型请求提前 40 秒结束，
// 给保存结果/写入失败状态留出余量，避免被平台直接终止后卡在 generating。
const DOUBAO_REQUEST_TIMEOUT_MS = 110_000
const RESULT_IMAGE_DOWNLOAD_TIMEOUT_MS = 60_000
const EDGE_WALL_CLOCK_LIMIT_MS = 135_000
const OUTPUT_IMAGE_SIZE = '1600x1600'
const MAX_RESULT_IMAGE_BYTES = 2 * 1024 * 1024
const REFERENCE_IMAGE_MAX_EDGE = 800
const REFERENCE_IMAGE_JPEG_QUALITY = 88
const REFERENCE_IMAGE_MAX_TOTAL_BYTES = 8 * 1024 * 1024

// 诊断：确认关键环境变量是否注入（不打印明文，只看是否存在）
console.log('[诊断] NEON_AUTH_BASE_URL 存在:', !!NEON_AUTH_BASE_URL)
console.log('[诊断] NEON_DATA_API_URL 存在:', !!NEON_DATA_API_URL)
console.log('[诊断] NEON_WORKER_EMAIL 存在:', !!WORKER_EMAIL)
console.log('[诊断] NEON_WORKER_PASSWORD 存在:', !!WORKER_PASSWORD)
console.log('[诊断] ARK_API_KEY 存在:', !!ARK_API_KEY)
console.log('[诊断] FOURS_API_KEY 存在:', !!FOURS_API_KEY)

let workerJwt = ''
let workerJwtExpiresAt = 0

async function getWorkerJwt(): Promise<string> {
  if (workerJwt && Date.now() < workerJwtExpiresAt - 30_000) return workerJwt
  if (!NEON_AUTH_BASE_URL || !NEON_DATA_API_URL || !WORKER_EMAIL || !WORKER_PASSWORD) {
    throw new Error('Neon 工作账号或服务地址未配置')
  }
  const origin = 'https://leifarun.github.io'
  const signIn = await fetch(`${NEON_AUTH_BASE_URL}/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email: WORKER_EMAIL, password: WORKER_PASSWORD })
  })
  if (!signIn.ok) throw new Error(`Neon 工作账号登录失败（${signIn.status}）`)
  const setCookies = typeof signIn.headers.getSetCookie === 'function'
    ? signIn.headers.getSetCookie()
    : [signIn.headers.get('set-cookie') || '']
  const cookie = setCookies[0]?.split(';')[0]
  if (!cookie) throw new Error('Neon 工作账号未返回会话 Cookie')
  const session = await fetch(`${NEON_AUTH_BASE_URL}/get-session`, {
    headers: { Cookie: cookie, Origin: origin }
  })
  const jwt = session.headers.get('set-auth-jwt') || ''
  if (!session.ok || !jwt) throw new Error('Neon 工作账号未返回 JWT')
  const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'))
  workerJwt = jwt
  workerJwtExpiresAt = Number(payload.exp || 0) * 1000
  return jwt
}

const supabase = new NeonPostgrestClient({
  dataApiUrl: NEON_DATA_API_URL,
  options: {
    global: {
      fetch: fetchWithToken(getWorkerJwt)
    }
  }
})

const workerProxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy
const workerProxyAgent = workerProxyUrl ? new HttpsProxyAgent(workerProxyUrl) : undefined
const s3 = new S3Client({
  region: process.env.AWS_REGION,
  endpoint: process.env.AWS_ENDPOINT_URL_S3,
  forcePathStyle: true,
  requestHandler: workerProxyAgent
    ? new NodeHttpHandler({ httpAgent: workerProxyAgent, httpsAgent: workerProxyAgent })
    : undefined,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || ''
  }
})

const QUEUE_MARKER_BUCKET = 'task-references'
const QUEUE_MARKER_KEY = 'queue/pending'

const downloadDb = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 2,
  ssl: { rejectUnauthorized: false }
})
attachDatabasePool(downloadDb)

async function hasQueueMarker(): Promise<boolean> {
  try {
    const listed = await s3.send(new ListObjectsV2Command({
      Bucket: QUEUE_MARKER_BUCKET,
      Prefix: QUEUE_MARKER_KEY,
      MaxKeys: 1
    }))
    return Boolean(listed.Contents?.some((item) => item.Key === QUEUE_MARKER_KEY))
  } catch (error) {
    console.error('[队列标记] 读取失败:', error)
    return false
  }
}

async function markQueuePending(): Promise<boolean> {
  try {
    await s3.send(new PutObjectCommand({
      Bucket: QUEUE_MARKER_BUCKET,
      Key: QUEUE_MARKER_KEY,
      Body: String(Date.now()),
      ContentType: 'text/plain',
      CacheControl: 'no-store'
    }))
    console.log('[队列标记] 已由服务端写入')
    return true
  } catch (error) {
    console.error('[队列标记] 写入失败:', error)
    return false
  }
}

async function clearQueueMarker(): Promise<void> {
  try {
    await s3.send(new DeleteObjectsCommand({
      Bucket: QUEUE_MARKER_BUCKET,
      Delete: { Objects: [{ Key: QUEUE_MARKER_KEY }], Quiet: true }
    }))
  } catch (error) {
    console.error('[队列标记] 删除失败:', error)
  }
}

async function clearQueueMarkerIfIdle(): Promise<void> {
  const { data, error } = await supabase
    .from('tasks')
    .select('id')
    .in('status', ['pending_fetch', 'fetching', 'queued', 'generating'])
    .limit(1)
  if (error) {
    console.error('[队列标记] 检查活动任务失败:', error)
    return
  }
  if (!data?.length) {
    await clearQueueMarker()
    console.log('[队列标记] 队列空闲，已清除')
  }
}

/** 为原 process-task 代码提供与 Supabase Storage 相同的局部 API。 */
const storage = {
  from(bucket: string) {
    return {
      async upload(
        path: string,
        body: Uint8Array,
        options?: { contentType?: string; cacheControl?: string; upsert?: boolean }
      ) {
        try {
          await s3.send(new PutObjectCommand({
            Bucket: bucket,
            Key: path,
            Body: body,
            ContentType: options?.contentType,
            CacheControl: options?.cacheControl ? `public, max-age=${options.cacheControl}` : undefined
          }))
          return { data: { path }, error: null }
        } catch (error) {
          return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
        }
      },
      async remove(paths: string[]) {
        if (!paths.length) return { data: [], error: null }
        try {
          await s3.send(new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: { Objects: paths.map((Key) => ({ Key })), Quiet: true }
          }))
          return { data: paths, error: null }
        } catch (error) {
          return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
        }
      },
      getPublicUrl(path: string) {
        return { data: { publicUrl: `neon://${bucket}/${path}` } }
      },
      async list(prefix: string, _options?: { limit?: number }) {
        try {
          const normalized = prefix.replace(/\/+$/, '')
          const response = await s3.send(new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: `${normalized}/`,
            Delimiter: normalized === 'results' ? '/' : undefined
          }))
          if (response.CommonPrefixes?.length) {
            return {
              data: response.CommonPrefixes.map((item) => ({
                name: (item.Prefix || '').slice(normalized.length + 1).replace(/\/$/, ''),
                id: null
              })),
              error: null
            }
          }
          const files = (response.Contents || []).map((item) => ({
            name: (item.Key || '').slice(normalized.length + 1),
            id: undefined as string | null | undefined
          })).filter((item) => item.name)
          return { data: files, error: null }
        } catch (error) {
          return { data: null, error: { message: error instanceof Error ? error.message : String(error) } }
        }
      }
    }
  }
}

// ---------- 类型 ----------
interface TaskRow {
  id: string
  asin: string
  marketplace: string
  selling_points: string
  template_id: string | null
  model: string | null
  product_title: string | null
  brand_name: string | null
  product_bullets: string[] | null
  product_images: string[] | null
  fetch_mode: 'auto' | 'manual' | null
  status: string
  image_count: number
  subtemplate_ids: string[] | null
  subtemplate_notes: Record<string, string> | null
  subtemplate_models: Record<string, string> | null
  subtemplate_reference_images: Record<string, string> | null
  redo_subtemplate_id: string | null
  redo_subtemplate_ids: string[] | null
}

interface RuntimeSettings {
  model: string
  timeoutMs: number
  outputWidth: number
  outputHeight: number
  outputFormat: 'jpeg' | 'png'
  outputMaxBytes: number
  referenceMaxEdge: number
  referenceJpegQuality: number
  referenceMaxTotalBytes: number
  maxCompetitorImages: number
  referenceImageLimit: number
}

// ---------- 队列处理 ----------
export async function processQueue(options: {
  force?: boolean
  scanWithoutMarker?: boolean
} = {}): Promise<number> {
  let markerPresent = await hasQueueMarker()
  if (!markerPresent && options.force) {
    markerPresent = await markQueuePending()
  }
  if (!markerPresent && !options.force && !options.scanWithoutMarker) {
    console.log('[队列标记] 不存在，跳过数据库查询')
    return 0
  }
  console.log(
    markerPresent
      ? '[队列标记] 存在，进入 Worker 调度'
      : '[队列标记] 定时自愈检查，进入 Worker 调度'
  )

  const { data: tick, error: tickError } = await supabase.rpc('worker_tick')
  if (tickError || !tick) {
    console.error('worker_tick error:', tickError)
    return 0
  }

  const payload = tick as unknown as {
    task_id: string | null
    maintenance_due: boolean
  }
  if (payload.maintenance_due) await runMaintenance()

  const taskId = payload.task_id
  if (!taskId) {
    if (markerPresent) await clearQueueMarkerIfIdle()
    return 0
  }

  // 定时自愈发现孤儿任务时补写标记，确保后续多图续跑仍可被兜底调度发现。
  if (!markerPresent) {
    markerPresent = await markQueuePending()
  }

  try {
    await handleTask(taskId)
  } catch (e) {
    console.error('handleTask 异常，重置任务', taskId, e)
    await requeueOrFailTask(taskId, `处理中断：${String(e).slice(0, 200)}`)
  }
  if (markerPresent) await clearQueueMarkerIfIdle()
  return 1
}

// 记录一次失败并决定是重新排队还是最终失败；重试超过上限后不再自动排队。
async function requeueOrFailTask(taskId: string, message: string): Promise<void> {
  const { data: task } = await supabase
    .from('tasks')
    .select('retry_count')
    .eq('id', taskId)
    .maybeSingle()
  const nextCount = (Number(task?.retry_count ?? 0) || 0) + 1
  const fatal = nextCount >= 3
  const { error } = await supabase.from('tasks').update(
    fatal
      ? { status: 'failed', error_message: message }
      : { status: 'queued', retry_count: nextCount, error_message: message }
  ).eq('id', taskId)
  if (error) {
    console.error(`[task ${taskId}] 失败重试状态写库失败:`, error)
  }
}

// 每天最多执行一次的维护：清理超期任务 + 回收孤儿结果图文件。
async function runMaintenance(): Promise<void> {
  try {
    const today = new Date().toISOString().slice(0, 10)
    const days = await readAutoDeleteDays()
    await cleanupExpiredTasks(days)
    await cleanupOrphanResultFiles()
    await cleanupOrphanReferenceFiles()
    await supabase.rpc('purge_expired_storage_tickets').then(
      (result) => {
        if (result.error) console.error('[维护] 清理临时票据失败:', result.error)
      },
      (error) => console.error('[维护] 清理临时票据失败:', error)
    )

    await supabase.from('system_settings').upsert(
      { key: 'last_cleanup_date', value: today, updated_at: new Date().toISOString() },
      { onConflict: 'key' }
    )
  } catch (e) {
    console.error('[维护] 每日清理失败:', e)
  }
}

async function readAutoDeleteDays(): Promise<number> {
  const { data, error } = await supabase
    .from('system_settings')
    .select('value')
    .eq('key', 'auto_delete_days')
    .maybeSingle()
  if (error || data == null) return 30
  const days = typeof data.value === 'number' ? data.value : Number(data.value)
  return Number.isFinite(days) && days > 0 ? days : 30
}

function resultStoragePath(imagePath: string): string | null {
  if (!imagePath) return null
  const neonMarker = 'neon://task-results/'
  if (imagePath.startsWith(neonMarker)) return imagePath.slice(neonMarker.length)
  const marker = '/object/public/task-results/'
  if (imagePath.includes(marker)) {
    return imagePath.slice(imagePath.indexOf(marker) + marker.length)
  }
  if (imagePath.startsWith('results/')) return imagePath
  return null
}

function referenceStoragePath(value: string): string | null {
  if (!value) return null
  const marker = 'neon://task-references/'
  return value.startsWith(marker) ? value.slice(marker.length) : null
}

async function cleanupExpiredTasks(days: number): Promise<void> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  const { data: expired, error } = await supabase
    .from('tasks')
    .select('id')
    .lt('created_at', cutoff)
    .limit(200)
  if (error) {
    console.error('[维护] 读取超期任务失败:', error)
    return
  }

  for (const task of expired ?? []) {
    const { data: results } = await supabase
      .from('task_results')
      .select('image_path')
      .eq('task_id', task.id)
    const paths = (results ?? [])
      .map((r) => resultStoragePath(r.image_path))
      .filter((p): p is string => Boolean(p))
    if (paths.length) {
      const { error: removeError } = await storage.from('task-results').remove(paths)
      if (removeError) {
        console.error(`[维护] 删除任务 ${task.id} 结果图失败:`, removeError)
      }
    }
    const { error: deleteError } = await supabase.from('tasks').delete().eq('id', task.id)
    if (deleteError) {
      console.error(`[维护] 删除任务 ${task.id} 失败:`, deleteError)
    }
  }
}

async function cleanupOrphanResultFiles(): Promise<void> {
  const referenced = new Set<string>()
  const { data: resultRows, error: resultError } = await supabase
    .from('task_results')
    .select('image_path, thumbnail_path')
  if (resultError) {
    console.error('[维护] 读取结果引用失败:', resultError)
    return
  }
  for (const row of resultRows ?? []) {
    const image = resultStoragePath(row.image_path)
    const thumbnail = resultStoragePath(row.thumbnail_path)
    if (image) referenced.add(image)
    if (thumbnail) referenced.add(thumbnail)
  }

  let continuation: string | undefined
  do {
    const listed = await s3.send(new ListObjectsV2Command({
      Bucket: 'task-results',
      Prefix: 'results/',
      ContinuationToken: continuation
    }))
    continuation = listed.IsTruncated ? listed.NextContinuationToken : undefined
    const orphans = (listed.Contents ?? [])
      .filter((item) => {
        if (!item.Key || referenced.has(item.Key)) return false
        const ageMs = item.LastModified ? Date.now() - item.LastModified.getTime() : 0
        return ageMs > 60 * 60 * 1000
      })
      .map((item) => item.Key || '')
    if (!orphans.length) continue
    await s3.send(new DeleteObjectsCommand({
      Bucket: 'task-results',
      Delete: { Objects: orphans.map((Key) => ({ Key })), Quiet: true }
    }))
    console.log(`[维护] 删除任务结果孤儿文件 ${orphans.length} 个`)
  } while (continuation)
}

async function cleanupOrphanReferenceFiles(): Promise<void> {
  const referenced = new Set<string>()
  const { data: tasks, error } = await supabase
    .from('tasks')
    .select('subtemplate_reference_images, product_images')
  if (error) {
    console.error('[维护] 读取参考图引用失败:', error)
    return
  }
  for (const row of tasks ?? []) {
    const values = [
      ...Object.values((row.subtemplate_reference_images ?? {}) as Record<string, string>),
      ...((row.product_images ?? []) as string[])
    ]
    for (const value of values) {
      const path = referenceStoragePath(value)
      if (path) referenced.add(path)
    }
  }

  let continuation: string | undefined
  do {
    const listed = await s3.send(new ListObjectsV2Command({
      Bucket: 'task-references',
      ContinuationToken: continuation
    }))
    continuation = listed.IsTruncated ? listed.NextContinuationToken : undefined
    const orphans = (listed.Contents ?? [])
      .filter((item) => {
        if (!item.Key || item.Key === QUEUE_MARKER_KEY || referenced.has(item.Key)) return false
        const ageMs = item.LastModified ? Date.now() - item.LastModified.getTime() : 0
        return ageMs > 60 * 60 * 1000
      })
      .map((item) => item.Key || '')
    if (!orphans.length) continue
    await s3.send(new DeleteObjectsCommand({
      Bucket: 'task-references',
      Delete: { Objects: orphans.map((Key) => ({ Key })), Quiet: true }
    }))
    console.log(`[维护] 删除参考图孤儿文件 ${orphans.length} 个`)
  } while (continuation)
}

// ---------- 处理单个任务 ----------
async function handleTask(taskId: string): Promise<void> {
  const handleStart = Date.now()
  console.log(`[task ${taskId}] 开始处理`)

  // 2. 读取任务（先只读 tasks，避免嵌入查询问题）
  const { data: task, error: taskError } = await supabase
    .from('tasks')
    .select('*')
    .eq('id', taskId)
    .single()

  if (taskError || !task) {
    console.error(`[task ${taskId}] 读取任务失败:`, taskError)
    await failTask(taskId, `任务读取失败：${taskError?.message ?? '未知'}`)
    return
  }

  const t = task as unknown as TaskRow
  console.log(`[task ${taskId}] 任务读取成功，当前资料：标题=${t.product_title ? '有' : '无'}`)
  const runtimeSettings = await resolveRuntimeSettings()
  const taskModel = t.model?.trim() ?? ''
  const doubaoModel = taskModel || runtimeSettings.model
  if (!taskModel) {
    await supabase.from('tasks').update({ model: doubaoModel }).eq('id', taskId)
  }
  console.log(`[task ${taskId}] 使用豆包模型: ${doubaoModel}`)

  // 2.1 单独读模板内容
  let templateContent = ''
  let templateCompliance = ''
  if (!t.template_id) {
    await failTask(taskId, '指令模板不存在或内容为空，任务已终止')
    return
  }
  const { data: tpl, error: templateError } = await supabase
    .from('sop_templates')
    .select('content, compliance_redlines')
    .eq('id', t.template_id)
    .single()
  if (templateError || !tpl?.content?.trim()) {
    console.error(`[task ${taskId}] 指令模板缺失或为空:`, templateError)
    await failTask(taskId, '指令模板不存在或内容为空，任务已终止')
    return
  }
  templateContent = tpl.content
  templateCompliance = tpl.compliance_redlines ?? ''

  // 读取本次勾选的子模板（按顺序），支持母模板 + 子模板组合
  const subtemplateIds = Array.isArray(t.subtemplate_ids)
    ? t.subtemplate_ids.filter((id): id is string => typeof id === 'string' && Boolean(id))
    : []
  if (!subtemplateIds.length) {
    const { data: activeChildren } = await supabase
      .from('sop_templates')
      .select('id')
      .eq('parent_id', t.template_id as string)
      .eq('is_active', true)
      .limit(1)
    if (activeChildren?.length) {
      await failTask(taskId, '当前指令模板包含子模板，但任务未选择任何要生成的图片')
      return
    }
  }
  const subtemplateNotes: Record<string, string> =
    t.subtemplate_notes && typeof t.subtemplate_notes === 'object'
      ? t.subtemplate_notes
      : {}
  const subtemplateModels: Record<string, string> =
    t.subtemplate_models && typeof t.subtemplate_models === 'object'
      ? t.subtemplate_models
      : {}
  const subtemplateReferenceImages: Record<string, string> =
    t.subtemplate_reference_images && typeof t.subtemplate_reference_images === 'object'
      ? t.subtemplate_reference_images
      : {}
  let subtemplates: Array<{ id: string; name: string; content: string }> = []
  if (subtemplateIds.length) {
    const { data: rows } = await supabase
      .from('sop_templates')
      .select('id, name, content')
      .in('id', subtemplateIds)
    const byId = new Map(
      ((rows ?? []) as Array<{ id: string; name: string; content: string }>)
        .map((row) => [row.id, row])
    )
    subtemplates = subtemplateIds
      .map((id) => byId.get(id))
      .filter((row): row is { id: string; name: string; content: string } =>
        Boolean(row?.content)
      )
  }
  if (subtemplateIds.length && subtemplates.length !== subtemplateIds.length) {
    await failTask(taskId, '所选子模板不存在或内容为空，任务已终止')
    return
  }

  // 3. 如果还没有资料，先尝试抓取
  let productTitle = t.product_title
  let productBrand = t.brand_name
  let productBullets = t.product_bullets
  let productImages = t.product_images

  // 只要没有真实竞品资料（标题/品牌/五点/图片都为空）就抓取；有任意资料则不抓、不覆盖。
  const hasProductData = Boolean(
    (productTitle ?? '').trim() ||
    (productBrand ?? '').trim() ||
    (Array.isArray(productBullets) && productBullets.length > 0) ||
    (Array.isArray(productImages) && productImages.length > 0)
  )
  if (!hasProductData) {
    console.log(`[task ${taskId}] 开始抓取亚马逊 ${t.marketplace}/${t.asin}`)
    try {
      const fetched = await fetchAmazonListing(
        t.asin,
        t.marketplace,
        runtimeSettings.maxCompetitorImages
      )
      productTitle = fetched.title
      productBrand = fetched.brand
      productBullets = fetched.bullets
      productImages = fetched.images
      console.log(`[task ${taskId}] 抓取成功，品牌=${productBrand || '未识别'}，标题长度 ${productTitle.length}，五点 ${productBullets.length} 条，图片 ${productImages.length} 张`)

      await supabase.from('tasks').update({
        product_title: productTitle,
        brand_name: productBrand,
        product_bullets: productBullets,
        product_images: productImages,
        fetch_mode: 'auto'
      }).eq('id', taskId)
    } catch (e) {
      // 抓取失败 → 转人工补充
      console.error(`[task ${taskId}] 竞品资料抓取失败:`, e)
      const fetchFailReason = '竞品资料抓取失败（反爬、ASIN 找不到、网络错误等）'
      const failedRows: Array<Record<string, unknown>> = subtemplates.length
        ? subtemplates.map((s) => ({
            task_id: taskId,
            image_path: null,
            model: null,
            reference_count: 0,
            subtemplate_id: s.id,
            status: 'failed',
            error_message: fetchFailReason
          }))
        : Array.from({ length: Math.max(1, t.image_count || 1) }, () => ({
            task_id: taskId,
            image_path: null,
            model: null,
            reference_count: 0,
            subtemplate_id: null,
            status: 'failed',
            error_message: fetchFailReason
          }))
      const { error: fetchFailInsertError } = await supabase
        .from('task_results')
        .insert(failedRows)
      if (fetchFailInsertError) {
        console.error(`[task ${taskId}] 写入抓取失败结果失败:`, fetchFailInsertError)
      }
      await supabase.from('tasks').update({
        status: 'failed',
        error_message: fetchFailReason
      }).eq('id', taskId)
      return
    }
  }

  // 4. 组装 AI 指令（完整竞品资料 + 完整生成规则，一次看全，不再重复）
  const imageCount = Math.max(1, subtemplates.length || t.image_count || 1)

  const ctx = {
    title: productTitle ?? '',
    brand_name: productBrand ?? '',
    bullets: productBullets ?? [],
    images: productImages ?? [],
    compliance_redlines: templateCompliance,
    all_selling_points: t.selling_points,
    image_count: imageCount,
    asin: t.asin,
    marketplace: t.marketplace,
    subtemplate_content: subtemplates
      .map((s) => {
        const note = (subtemplateNotes[s.id] ?? '').trim()
        return `【${s.name}】\n${s.content}${note ? `\n\n【自定义要求】\n${note}` : ''}`
      })
      .join('\n\n')
  }

  // 给管理员看的完整组装预览：所有勾选子模板通过 {{子模板内容}} 进入母模板
  const basePrompt = assemblePrompt(templateContent, ctx)

  // 每个子模板自己的组装指令：母模板公共规则 + 对应子模板内容 + 该张自定义要求。
  const subtemplatePrompts: Record<string, string> = {}
  subtemplates.forEach((s, subIndex) => {
    const note = (subtemplateNotes[s.id] ?? '').trim()
    const correctionImage = (subtemplateReferenceImages[s.id] ?? '').trim()
    const hasCustomVariable = Boolean(templateContent?.includes('{{自定义要求}}'))
    const childContent = hasCustomVariable
      ? s.content
      : `${s.content}${note ? `\n\n【自定义要求】\n${note}` : ''}`
    const promptBase = assemblePrompt(templateContent, {
      ...ctx,
      subtemplate_content: childContent,
      custom_note: note,
      correction_image: correctionImage
    })
    subtemplatePrompts[s.id] =
      `${promptBase}\n\n` +
      `（本次只生成第 ${subIndex + 1}/${imageCount} 张图，对应图序：${s.name}，请严格按照上面规则执行）`
  })

  await supabase.from('tasks').update({
    subtemplate_prompts: subtemplates.length ? subtemplatePrompts : null
  }).eq('id', taskId)

  // 5. 每次调用只生成下一张，避免多图任务超过函数执行时限。
  //    某一张失败只记录在该张结果上，继续生成下一张，不连坐整单。
  const redoSubtemplateIds = Array.isArray(t.redo_subtemplate_ids)
    ? t.redo_subtemplate_ids.filter(
        (id): id is string => typeof id === 'string' && Boolean(id)
      )
    : t.redo_subtemplate_id
      ? [t.redo_subtemplate_id]
      : []
  const redoSubtemplateIdSet = new Set(redoSubtemplateIds)
  const { data: existingResults, error: resultsError } = await supabase
    .from('task_results')
    .select('id, subtemplate_id, status')
    .eq('task_id', taskId)
    .order('created_at', { ascending: true })
  if (resultsError) throw new Error(`读取已生成图片失败：${resultsError.message}`)

  const results = existingResults ?? []
  const generated = results.length
  console.log(`[task ${taskId}] 已有结果 ${generated}/${imageCount} 条`)

  let index = -1
  let child: { id: string; name: string; content: string } | null = null
  if (redoSubtemplateIds.length && subtemplates.length) {
    index = subtemplates.findIndex(
      (s) =>
        redoSubtemplateIdSet.has(s.id) &&
        !results.some((result) => result.subtemplate_id === s.id)
    )
    if (index >= 0) child = subtemplates[index]
  } else if (subtemplates.length) {
    const hasMappedResults = results.some((r) => Boolean(r.subtemplate_id))
    if (!hasMappedResults) {
      index = generated < imageCount ? generated : -1
      if (index >= 0) child = subtemplates[index]
    } else {
      index = subtemplates.findIndex(
        (s) => !results.some((r) => r.subtemplate_id === s.id)
      )
      if (index >= 0) child = subtemplates[index]
    }
  } else {
    index = generated < imageCount ? generated : -1
  }

  if (index < 0 || (subtemplates.length && !child)) {
    await finishTask(taskId, subtemplates, imageCount, redoSubtemplateIds)
    return
  }

  console.log(`[task ${taskId}] 生成第 ${index + 1}/${imageCount} 张`)
  const childNote = child ? (subtemplateNotes[child.id] ?? '').trim() : ''
  const generationModel = child
    ? (subtemplateModels[child.id] || doubaoModel)
    : doubaoModel
  const hasCustomNoteVariable = Boolean(templateContent?.includes('{{自定义要求}}'))
  const correctionImage = child
    ? (subtemplateReferenceImages[child.id] ?? '').trim()
    : ''
  const childContent = child
    ? hasCustomNoteVariable
      ? child.content
      : `${child.content}${childNote ? `\n\n【自定义要求】\n${childNote}` : ''}`
    : ''
  const promptBase = assemblePrompt(templateContent, {
    ...ctx,
    subtemplate_content: childContent,
    custom_note: childNote,
    correction_image: correctionImage
  })
  const prompt = `${promptBase}\n\n（本次只生成第 ${index + 1}/${imageCount} 张图，对应图序：${child?.name ?? `图${index + 1}`}，请严格按照上面规则执行）`

  try {
    const productReferenceLimit = correctionImage
      ? Math.max(0, runtimeSettings.referenceImageLimit - 1)
      : runtimeSettings.referenceImageLimit
    const productReferenceUrls = (productImages ?? [])
      .filter(Boolean)
      .slice(0, productReferenceLimit)
    const referenceUrls = correctionImage
      ? [correctionImage, ...productReferenceUrls]
      : productReferenceUrls
    const referenceImages = await prepareReferenceImages(
      referenceUrls,
      taskId,
      runtimeSettings.referenceMaxEdge,
      runtimeSettings.referenceJpegQuality,
      runtimeSettings.referenceMaxTotalBytes,
      runtimeSettings.referenceImageLimit
    )
    const outputSize = `${runtimeSettings.outputWidth}x${runtimeSettings.outputHeight}`
    const generatedImage = isGeminiImageModel(generationModel)
      ? await callFoursApiGeminiImage(
        prompt,
        referenceImages,
        generationModel,
        runtimeSettings.timeoutMs,
        runtimeSettings.outputWidth,
        runtimeSettings.outputHeight
      )
      : isFoursApiImageModel(generationModel)
        ? await callFoursApiOpenAIImage(
        prompt,
        referenceImages,
        generationModel,
        runtimeSettings.timeoutMs,
        outputSize
      )
        : await callDoubao(
          prompt,
          referenceImages,
          generationModel,
          runtimeSettings.timeoutMs,
          outputSize
        )
    console.log(`[task ${taskId}] 第 ${index + 1} 张模型返回成功，模型=${generationModel}`)
    let savedPath: string
    let saved: SavedImageResult | null = null
    if (isGeminiImageModel(generationModel)) {
      const elapsedMs = Date.now() - handleStart
      const remainingBudgetMs = Math.max(5_000, EDGE_WALL_CLOCK_LIMIT_MS - elapsedMs)
      const saveBudgetMs = Math.min(RESULT_IMAGE_DOWNLOAD_TIMEOUT_MS, remainingBudgetMs)
      savedPath = await persistGeminiImageWithFallback({
        generatedImage,
        taskId,
        model: generationModel,
        referenceCount: referenceImages.length,
        subtemplateId: child?.id ?? null,
        outputFormat: runtimeSettings.outputFormat,
        outputMaxBytes: runtimeSettings.outputMaxBytes,
        outputWidth: runtimeSettings.outputWidth,
        outputHeight: runtimeSettings.outputHeight,
        downloadTimeoutMs: saveBudgetMs
      })
    } else if (generatedImage.b64) {
      saved = await saveImageBytesToStorage(
        decodeBase64ToBytes(generatedImage.b64),
        taskId,
        runtimeSettings.outputFormat,
        runtimeSettings.outputMaxBytes
      )
      savedPath = saved.imagePath
    } else if (generatedImage.url) {
      const elapsedMs = Date.now() - handleStart
      const remainingBudgetMs = Math.max(5_000, EDGE_WALL_CLOCK_LIMIT_MS - elapsedMs)
      const saveBudgetMs = Math.min(RESULT_IMAGE_DOWNLOAD_TIMEOUT_MS, remainingBudgetMs)
      saved = await saveImageToStorage(
        generatedImage.url,
        taskId,
        runtimeSettings.outputFormat,
        runtimeSettings.outputMaxBytes,
        saveBudgetMs
      )
      savedPath = saved.imagePath
    } else {
      throw new Error('图片模型 API 未返回图片')
    }

    if (!isGeminiImageModel(generationModel)) {
      await insertResultAndCost({
        taskId,
        savedPath,
        thumbnailPath: saved?.thumbnailPath ?? savedPath,
        downloadBytes: saved?.downloadBytes,
        model: generationModel,
        referenceCount: referenceImages.length,
        subtemplateId: child?.id ?? null,
        outputWidth: runtimeSettings.outputWidth,
        outputHeight: runtimeSettings.outputHeight
      })
    }
  } catch (e) {
    console.error(`[task ${taskId}] 第 ${index + 1} 张生成失败:`, e)
    const { error: failedInsertError } = await supabase
      .from('task_results')
      .insert({
        task_id: taskId,
        image_path: null,
        model: generationModel,
        reference_count: 0,
        subtemplate_id: child?.id ?? null,
        status: 'failed',
        error_message: String(e).slice(0, 500)
      })
    if (failedInsertError) {
      console.error(`[task ${taskId}] 写入失败结果记录失败:`, failedInsertError)
    }
  }

  await finishTask(taskId, subtemplates, imageCount, redoSubtemplateIds)
}

// 根据逐图结果结算任务状态：
// - 等待运行（有图待生成）：queued
// - 全部完成：succeeded；全部失败：failed；部分失败：partial_failure
async function finishTask(
  taskId: string,
  subtemplates: Array<{ id: string; name: string; content: string }>,
  imageCount: number,
  redoSubtemplateIds: string[]
): Promise<void> {
  const { data: rows, error } = await supabase
    .from('task_results')
    .select('subtemplate_id, status')
    .eq('task_id', taskId)
  if (error) {
    console.error(`[task ${taskId}] 读取逐图结果失败:`, error)
    await supabase.from('tasks').update({ status: 'queued', error_message: null }).eq('id', taskId)
    return
  }

  const results = rows ?? []
  const isRedo = redoSubtemplateIds.length > 0
  let statuses: string[]
  if (subtemplates.length) {
    statuses = subtemplates.map((s) => {
      const found = results.find((r) => r.subtemplate_id === s.id)
      if (found) return found.status
      // 没有任何结果记录说明这张从未运行过，仍应继续补跑。
      // 已经运行过但失败的子模板会有 failed 结果记录，不会落入这里。
      return 'waiting'
    })
  } else {
    statuses = results.map((r) => r.status)
    while (statuses.length < imageCount) statuses.push('waiting')
  }

  const hasWaiting = statuses.includes('waiting')
  const hasSucceeded = statuses.includes('succeeded')
  const hasFailed = statuses.includes('failed')

  let status: string
  if (hasWaiting) {
    status = 'queued'
  } else if (hasFailed && hasSucceeded) {
    status = 'partial_failure'
  } else if (hasFailed) {
    status = 'failed'
  } else {
    status = 'succeeded'
  }

  const remainingRedoIds = redoSubtemplateIds.filter(
    (id) => !results.some((result) => result.subtemplate_id === id)
  )
  const redoSentinel =
    isRedo && !hasWaiting && status !== 'succeeded'
      ? remainingRedoIds[0] ?? redoSubtemplateIds[redoSubtemplateIds.length - 1] ?? null
      : null

  await supabase.from('tasks').update({
    status,
    error_message: null,
    redo_subtemplate_id: redoSentinel,
    redo_subtemplate_ids: remainingRedoIds
  }).eq('id', taskId)
}

// 每次处理任务时读取最新设置，前台保存后无需重新部署函数。
async function resolveRuntimeSettings(): Promise<RuntimeSettings> {
  const keys = [
    'default_image_model',
    'output_width',
    'output_height',
    'output_format',
    'output_max_mb',
    'reference_max_edge',
    'reference_jpeg_quality',
    'reference_max_total_mb',
    'max_competitor_images',
    'reference_image_limit'
  ]
  const { data, error } = await supabase
    .from('system_settings')
    .select('key,value')
    .in('key', keys)

  if (error) {
    console.error('读取运行设置失败，使用代码兜底值:', error)
  }

  const values = Object.fromEntries(
    (data ?? []).map((row: { key: string; value: unknown }) => [row.key, row.value])
  )
  const model = typeof values.default_image_model === 'string' &&
      values.default_image_model.trim()
    ? values.default_image_model.trim()
    : FALLBACK_DOUBAO_MODEL
  const [fallbackOutputWidth, fallbackOutputHeight] = OUTPUT_IMAGE_SIZE
    .split('x')
    .map((part) => Number(part))
  const outputWidth = numberInRange(values.output_width, 512, 4096, fallbackOutputWidth)
  const outputHeight = numberInRange(values.output_height, 512, 4096, fallbackOutputHeight)
  const outputFormat = values.output_format === 'png' ? 'png' : 'jpeg'
  const outputMaxMb = numberInRange(
    values.output_max_mb,
    1,
    10,
    MAX_RESULT_IMAGE_BYTES / 1024 / 1024
  )
  const referenceMaxEdge = numberInRange(
    values.reference_max_edge,
    256,
    2048,
    REFERENCE_IMAGE_MAX_EDGE
  )
  const referenceJpegQuality = numberInRange(
    values.reference_jpeg_quality,
    50,
    95,
    REFERENCE_IMAGE_JPEG_QUALITY
  )
  const referenceMaxTotalMb = numberInRange(
    values.reference_max_total_mb,
    1,
    32,
    REFERENCE_IMAGE_MAX_TOTAL_BYTES / 1024 / 1024
  )
  const maxCompetitorImages = Math.round(
    numberInRange(values.max_competitor_images, 1, 10, 9)
  )
  const referenceImageLimit = Math.round(
    numberInRange(values.reference_image_limit, 1, 10, 10)
  )

  return {
    model,
    timeoutMs: DOUBAO_REQUEST_TIMEOUT_MS,
    outputWidth,
    outputHeight,
    outputFormat,
    outputMaxBytes: outputMaxMb * 1024 * 1024,
    referenceMaxEdge,
    referenceJpegQuality,
    referenceMaxTotalBytes: referenceMaxTotalMb * 1024 * 1024,
    maxCompetitorImages,
    referenceImageLimit
  }
}

function numberInRange(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback
}

function calculateGenerationCost(
  model: string,
  referenceCount: number,
  outputWidth: number,
  outputHeight: number
): number {
  const prices = getImageModelPrice(model)
  if (prices.billingMode === 'per_call') {
    return roundCost(prices.outputPrice)
  }
  const count = Math.max(0, Math.min(referenceCount, 10))
  const billableReferences = prices.inputFirstFree
    ? Math.max(0, count - 1)
    : count
  const outputPixels = Math.max(0, outputWidth) * Math.max(0, outputHeight)
  const sizeFactor = outputPixels > 0
    ? Math.max(0.25, Math.round((outputPixels / (1600 * 1600)) * 100) / 100)
    : 1
  return roundCost(
    prices.outputPrice * sizeFactor + prices.inputPrice * billableReferences
  )
}

function roundCost(value: number): number {
  return Math.round(value * 10000) / 10000
}

// ---------- 组装指令（纯占位符替换，结构完全由模板决定） ----------
function assemblePrompt(
  template: string,
  ctx: {
    title: string
    brand_name: string
    bullets: string[]
    images: string[]
    compliance_redlines: string
    all_selling_points: string
    image_count: number
    asin: string
    marketplace: string
    subtemplate_content: string
    custom_note?: string
    correction_image?: string
  }
): string {
  if (!template.trim()) {
    throw new Error('指令模板内容为空，已停止生成')
  }
  const imageText = (ctx.images || []).filter(Boolean).join('\n')
  const bulletText = (ctx.bullets || []).length
    ? ctx.bullets.map((b, i) => `${i + 1}. ${b}`).join('\n')
    : ''
  const sellingText = ctx.all_selling_points || ''
  const complianceText = ctx.compliance_redlines || ''
  const subtemplateText = ctx.subtemplate_content || ''

  // 占位符 → 真实数据（模板里出现的 {{xxx}} 会被替换）
  const data: Record<string, string> = {
    '图片数量': String(ctx.image_count),
    '竞品图片': imageText,
    '竞品标题': ctx.title || '',
    '竞品品牌名': ctx.brand_name || '',
    '竞品五点描述': bulletText,
    '竞品卖点补充': sellingText,
    '竞品资料': `【竞品图片】\n${imageText}\n【竞品标题】\n${ctx.title || ''}\n【竞品品牌名】\n${ctx.brand_name || ''}\n【竞品五点描述】\n${bulletText}\n【竞品卖点补充】\n${sellingText}`,
    '子模板内容': subtemplateText,
    '指定子模版': subtemplateText,
    '指定子模板': subtemplateText,
    '违禁词合规红线': complianceText,
    '自定义要求': ctx.custom_note ?? '',
    '纠正参考图': ctx.correction_image ?? '',
    'ASIN': ctx.asin,
    '站点': ctx.marketplace
  }

  const variablePattern = /\{\{(图片数量|竞品图片|竞品标题|竞品品牌名|竞品五点描述|竞品卖点补充|竞品资料|子模板内容|指定子模版|指定子模板|违禁词合规红线|自定义要求|纠正参考图|ASIN|站点)\}\}/g
  let resolved = template
  // 多轮替换：支持“违禁词合规红线”字段内部再引用竞品品牌名等变量。
  for (let pass = 0; pass < 4; pass++) {
    const next = resolved.replace(variablePattern, (_, key: string) => data[key] ?? '')
    if (next === resolved) break
    resolved = next
  }
  return resolved
}
// ---------- 抓取亚马逊资料（自动优先，失败抛错转兜底） ----------
async function fetchAmazonListing(
  asin: string,
  marketplace: string,
  maxCompetitorImages: number
): Promise<{ title: string; brand: string; bullets: string[]; images: string[] }> {
  const domain = marketplaceToDomain(marketplace)
  // 多候选 URL：PC 主图页 / gp/product / 移动版，任一成功即可
  const urls = [
    `https://www.${domain}/dp/${asin}`,
    `https://www.${domain}/gp/product/${asin}`,
    `https://www.${domain}/gp/aw/d/${asin}`
  ]

  let lastError = ''
  for (const url of urls) {
    try {
      const html = await fetchAmazonHtml(url)
      const parsed = parseAmazonHtml(html, maxCompetitorImages)
      if (parsed.title) {
        console.log(`[抓取] 成功 ${url}，品牌=${parsed.brand || '未识别'}，标题 ${parsed.title.length} 字，五点 ${parsed.bullets.length} 条，图片 ${parsed.images.length} 张`)
        return parsed
      }
      lastError = '未解析到竞品标题'
      console.log(`[抓取] ${url} 返回 ${html.length} 字节但无标题`)
    } catch (e) {
      lastError = String(e).slice(0, 200)
      console.log(`[抓取] ${url} 失败: ${lastError}`)
    }
  }
  throw new Error(lastError || '亚马逊抓取失败')
}

// 抓取单个 URL 的 HTML（带更完整的浏览器请求头）
async function fetchAmazonHtml(url: string): Promise<string> {
  const resp = await fetchWithTimeout(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
      'Upgrade-Insecure-Requests': '1',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Sec-Fetch-User': '?1'
    }
  }, 15000)

  if (!resp.ok) {
    throw new Error(`亚马逊返回 ${resp.status}`)
  }
  const html = await resp.text()

  // 机器人验证页特征
  if (/Robot Check|api-services-support|Type the characters|Enter the characters|captcha|validateCaptcha/i.test(html)) {
    console.log(`[抓取] 疑似机器人验证页，长度 ${html.length}`)
    throw new Error('亚马逊反爬拦截（机器人验证页）')
  }
  return html
}

// 从 HTML 解析品牌 / 标题 / 五点 / 图片
function parseAmazonHtml(
  html: string,
  maxCompetitorImages: number
): { title: string; brand: string; bullets: string[]; images: string[] } {
  // 标题：优先 #productTitle
  let title = ''
  const titleMatch = html.match(/id="productTitle"[^>]*>([\s\S]*?)<\/span>/)
  if (titleMatch) {
    title = titleMatch[1].trim()
  }
  // 兜底：og:title 或 <title>
  if (!title) {
    const og = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i)
      || html.match(/<title>([\s\S]*?)<\/title>/i)
    if (og) {
      title = og[1].replace(/<[^>]+>/g, '').replace(/^Amazon(\.com|\.co\.uk|\.de|\.co\.jp|\.ca|\.fr|\.it|\.es|\.com\.au)?\s*:\s*/i, '').trim()
    }
  }

  // 品牌：常见于 bylineInfo、po-brand 或页面 JSON
  let brand = ''
  const brandPatterns = [
    /<a[^>]*id="bylineInfo"[^>]*>([\s\S]*?)<\/a>/i,
    /<[^>]+id="brand"[^>]*>([\s\S]*?)<\/[^>]+>/i,
    /id="brand"[\s\S]{0,600}?<span[^>]*>([\s\S]*?)<\/span>/i,
    /po-brand[\s\S]{0,1200}?po-break-word[^>]*>([\s\S]*?)<\/span>/i,
    /"brand"\s*:\s*"([^"]+)"/i
  ]
  for (const pattern of brandPatterns) {
    const match = html.match(pattern)
    const cleaned = cleanBrandText(match?.[1] ?? '')
    if (cleaned) {
      brand = cleaned
      break
    }
  }

  // 五点
  const bullets: string[] = []
  const bulletsMatch = html.match(/id="feature-bullets"[\s\S]*?<ul[^>]*>([\s\S]*?)<\/ul>/)
  if (bulletsMatch) {
    for (const m of bulletsMatch[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)) {
      bullets.push(m[1].replace(/<[^>]+>/g, '').trim())
    }
  }

  // 图片
  const images: string[] = []
  // 只解析当前颜色/变体的 initial 图库，避免混入其他变体图片
  const initialGallery = html.match(
    /'initial'\s*:\s*A\.\$\.parseJSON\(\s*'([\s\S]*?)'\s*\)/
  )?.[1] ?? ''
  for (const m of initialGallery.matchAll(/"hiRes"\s*:\s*"(https:\/\/m\.media-amazon\.com\/images\/[^"]+)"/g)) {
    if (!images.includes(m[1])) images.push(m[1])
  }
  if (!images.length) {
    for (const m of html.matchAll(/data-old-hires="([^"]+\.jpg)"/g)) {
      if (!images.includes(m[1])) images.push(m[1])
    }
  }
  if (!images.length) {
    for (const m of html.matchAll(/<img[^>]+src="(https:\/\/m\.media-amazon\.com\/images\/[^"]+\.jpg)"/g)) {
      if (!images.includes(m[1])) images.push(m[1])
    }
  }

  // 按运行配置保存竞品图；纠正图不占用竞品图来源名额。
  return {
    title,
    brand,
    bullets: bullets.slice(0, 5),
    images: images.slice(0, maxCompetitorImages)
  }
}

function cleanBrandText(value: string): string {
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^Visit the\s+/i, '')
    .replace(/\s+Store$/i, '')
    .replace(/^Brand\s*:\s*/i, '')
    .trim()
}
function marketplaceToDomain(marketplace: string): string {
  const map: Record<string, string> = {
    US: 'amazon.com',
    UK: 'amazon.co.uk',
    DE: 'amazon.de',
    JP: 'amazon.co.jp',
    CA: 'amazon.ca',
    FR: 'amazon.fr',
    IT: 'amazon.it',
    ES: 'amazon.es',
    AU: 'amazon.com.au',
    AE: 'amazon.ae',
    SA: 'amazon.sa'
  }
  return map[marketplace] ?? 'amazon.com'
}

// ---------- 调用豆包 API ----------
async function callDoubao(
  prompt: string,
  referenceImages: string[] | null,
  model: string,
  timeoutMs: number,
  outputSize: string
): Promise<{ b64: string | null; url: string | null }> {
  const body: Record<string, unknown> = {
    model,
    prompt,
    size: outputSize,
    response_format: 'b64_json',
    watermark: false
  }
  if (referenceImages && referenceImages.length) {
    body.image = referenceImages
  }

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`请求超时（${timeoutMs}ms）`))
    }, timeoutMs)
  })
  try {
    const resp = await Promise.race([
      fetch(`${ARK_BASE_URL}/images/generations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ARK_API_KEY}`
        },
        body: JSON.stringify(body),
        signal: controller.signal
      }),
      timeoutPromise
    ])

    // 响应头返回后模型仍可能长时间不结束 JSON 响应体；同一条超时控制
    // 必须持续到响应体读取完成，确保能在平台硬时限前写回失败结果。
    if (!resp.ok) {
      const errText = await Promise.race([resp.text(), timeoutPromise])
      throw new Error(`豆包 API ${resp.status}: ${errText.slice(0, 200)}`)
    }

    const json = await Promise.race([resp.json(), timeoutPromise])
    const generated = json?.data?.[0]
    const b64 = typeof generated?.b64_json === 'string' ? generated.b64_json : null
    const url = typeof generated?.url === 'string' ? generated.url : null
    if (!b64 && !url) {
      throw new Error('豆包 API 未返回图片链接')
    }
    return { b64, url }
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new Error(`请求超时（${timeoutMs}ms）`)
    }
    throw e
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function isFoursApiImageModel(model: string): boolean {
  return FOURS_API_OPENAI_IMAGE_MODELS.has(model) || isGeminiImageModel(model)
}

function isGeminiImageModel(model: string): boolean {
  return FOURS_API_GEMINI_IMAGE_MODELS.has(model)
}

function foursApiEndpoint(path: string): string {
  const base = FOURS_API_BASE_URL.replace(/\/+$/, '').replace(/\/v1$/, '')
  return `${base}/v1${path}`
}

function dataUrlToBlob(dataUrl: string, index: number): { blob: Blob; filename: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
  if (!match) throw new Error(`第 ${index + 1} 张参考图格式无效`)
  const mimeType = match[1] || 'image/jpeg'
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  const extension = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg'
  return {
    blob: new Blob([bytes], { type: mimeType }),
    filename: `reference-${String(index + 1).padStart(2, '0')}.${extension}`
  }
}

async function callFoursApiOpenAIImage(
  prompt: string,
  referenceImages: string[] | null,
  model: string,
  timeoutMs: number,
  outputSize: string
): Promise<GeneratedImage> {
  if (!FOURS_API_KEY) {
    throw new Error('未配置 FOURS_API_KEY，无法调用 4SAPI 图片模型')
  }

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`请求超时（${timeoutMs}ms）`))
    }, timeoutMs)
  })

  try {
    let resp: Response
    if (referenceImages?.length) {
      const form = new FormData()
      form.append('model', model)
      form.append('prompt', prompt)
      form.append('size', outputSize)
      form.append('n', '1')
      referenceImages.forEach((image, index) => {
        const file = dataUrlToBlob(image, index)
        form.append('image[]', file.blob, file.filename)
      })
      resp = await Promise.race([
        fetch(foursApiEndpoint('/images/edits'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${FOURS_API_KEY}` },
          body: form,
          signal: controller.signal
        }),
        timeoutPromise
      ])
    } else {
      resp = await Promise.race([
        fetch(foursApiEndpoint('/images/generations'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${FOURS_API_KEY}`
          },
          body: JSON.stringify({
            model,
            prompt,
            size: outputSize,
            n: 1
          }),
          signal: controller.signal
        }),
        timeoutPromise
      ])
    }

    if (!resp.ok) {
      const errText = await Promise.race([resp.text(), timeoutPromise])
      throw new Error(`4SAPI ${resp.status}: ${errText.slice(0, 300)}`)
    }

    const json = await Promise.race([resp.json(), timeoutPromise])
    const generated = json?.data?.[0]
    const b64 =
      typeof generated?.b64_json === 'string' ? generated.b64_json :
      typeof generated?.base64 === 'string' ? generated.base64 : null
    const url =
      typeof generated?.url === 'string' ? generated.url :
      typeof json?.url === 'string' ? json.url : null
    if (!b64 && !url) throw new Error('4SAPI 未返回图片')
    return { b64, url }
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new Error(`请求超时（${timeoutMs}ms）`)
    }
    throw e
  } finally {
    if (timer) clearTimeout(timer)
  }
}

interface GeminiImageConfig {
  aspectRatio: string
  imageSize: '1K' | '2K' | '4K'
}

const GEMINI_ASPECT_RATIOS: Array<{ label: string; value: number }> = [
  { label: '1:1', value: 1 },
  { label: '4:5', value: 4 / 5 },
  { label: '5:4', value: 5 / 4 },
  { label: '3:4', value: 3 / 4 },
  { label: '4:3', value: 4 / 3 },
  { label: '2:3', value: 2 / 3 },
  { label: '3:2', value: 3 / 2 },
  { label: '9:16', value: 9 / 16 },
  { label: '16:9', value: 16 / 9 },
  { label: '1:4', value: 1 / 4 },
  { label: '4:1', value: 4 },
  { label: '1:8', value: 1 / 8 },
  { label: '8:1', value: 8 }
]

function resolveGeminiImageConfig(outputWidth: number, outputHeight: number): GeminiImageConfig {
  const safeWidth = Math.max(1, outputWidth)
  const safeHeight = Math.max(1, outputHeight)
  const targetRatio = safeWidth / safeHeight
  const aspectRatio = GEMINI_ASPECT_RATIOS.reduce((best, current) => {
    const currentDistance = Math.abs(Math.log(targetRatio / current.value))
    const bestDistance = Math.abs(Math.log(targetRatio / best.value))
    return currentDistance < bestDistance ? current : best
  }).label
  const maxEdge = Math.max(safeWidth, safeHeight)
  const imageSize = maxEdge > 2048 ? '4K' : maxEdge > 1024 ? '2K' : '1K'
  return { aspectRatio, imageSize }
}

function parseImageDataUrl(value: string): GeneratedImage | null {
  const match = value.match(
    /data:(image\/[a-zA-Z0-9.+-]+);base64,([a-zA-Z0-9+/=\r\n]+)/i
  )
  if (!match) return null
  return {
    b64: match[2].replace(/\s+/g, ''),
    url: null,
    mimeType: match[1].toLowerCase()
  }
}

function extractGeminiGeneratedImage(payload: unknown): GeneratedImage | null {
  const choice = (payload as { choices?: Array<{ message?: unknown }> } | null)
    ?.choices?.[0]
  const root = (choice?.message ?? choice ?? (payload as { data?: unknown } | null)?.data)
  const queue: Array<{ value: unknown; key: string; depth: number }> = [
    { value: root, key: '', depth: 0 }
  ]

  while (queue.length) {
    const current = queue.shift()!
    if (current.depth > 10) continue
    if (typeof current.value === 'string') {
      const dataUrl = parseImageDataUrl(current.value)
      if (dataUrl) return dataUrl

      const key = current.key.toLowerCase()
      const rawBase64 = current.value.replace(/\s+/g, '')
      if (
        (key.includes('b64') || key.includes('base64') || key.includes('content')) &&
        rawBase64.length > 1024 &&
        /^[a-zA-Z0-9+/=]+$/.test(rawBase64)
      ) {
        return { b64: rawBase64, url: null, mimeType: 'image/png' }
      }
      const markdownImageUrl = current.value.match(
        /!\[[^\]]*]\((https?:\/\/[^)\s]+\.(?:png|jpe?g|webp)(?:\?[^)\s]*)?)\)/i
      )
      if (markdownImageUrl) {
        return { b64: null, url: markdownImageUrl[1] }
      }
      if (
        (key.includes('image') || key.includes('url') || key === 'content') &&
        /^https?:\/\/\S+\.(?:png|jpe?g|webp)(?:\?\S*)?$/i.test(current.value.trim())
      ) {
        return { b64: null, url: current.value.trim() }
      }
      continue
    }
    if (Array.isArray(current.value)) {
      current.value.forEach((value, index) => {
        queue.push({ value, key: `${current.key}[${index}]`, depth: current.depth + 1 })
      })
      continue
    }
    if (current.value && typeof current.value === 'object') {
      for (const [key, value] of Object.entries(current.value)) {
        queue.push({
          value,
          key: current.key ? `${current.key}.${key}` : key,
          depth: current.depth + 1
        })
      }
    }
  }
  return null
}

async function callFoursApiGeminiImage(
  prompt: string,
  referenceImages: string[] | null,
  model: string,
  timeoutMs: number,
  outputWidth: number,
  outputHeight: number
): Promise<GeneratedImage> {
  if (!FOURS_API_KEY) {
    throw new Error('未配置 FOURS_API_KEY，无法调用 4SAPI Gemini 图片模型')
  }

  const imageConfig = resolveGeminiImageConfig(outputWidth, outputHeight)
  const content: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }]
  for (const image of referenceImages ?? []) {
    content.push({
      type: 'image_url',
      image_url: { url: image, detail: 'high' }
    })
  }

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error(`请求超时（${timeoutMs}ms）`))
    }, timeoutMs)
  })

  try {
    const resp = await Promise.race([
      fetch(foursApiEndpoint('/chat/completions'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${FOURS_API_KEY}`
        },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [{ role: 'user', content }],
          extra_body: {
            google: {
              image_config: {
                aspect_ratio: imageConfig.aspectRatio,
                image_size: imageConfig.imageSize
              }
            }
          }
        }),
        signal: controller.signal
      }),
      timeoutPromise
    ])

    if (!resp.ok) {
      const errText = await Promise.race([resp.text(), timeoutPromise])
      throw new Error(`4SAPI Gemini ${resp.status}: ${errText.slice(0, 300)}`)
    }

    const json = await Promise.race([resp.json(), timeoutPromise])
    const generated = extractGeminiGeneratedImage(json)
    if (!generated) {
      throw new Error('4SAPI Gemini 未返回图片数据')
    }
    console.log(
      `[Gemini] ${model} 请求成功，画幅=${imageConfig.aspectRatio}，` +
      `档位=${imageConfig.imageSize}，参考图=${referenceImages?.length ?? 0} 张`
    )
    return generated
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new Error(`请求超时（${timeoutMs}ms）`)
    }
    throw e
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

// Amazon 图片 CDN 支持通过文件名尺寸段直接取缩略版本。
// 优先请求远端小图，避免在 Edge Function 内解码/重编码大图造成 CPU 超限。
function amazonImageVariantUrl(url: string, maxEdge: number): string {
  let hostname = ''
  try {
    hostname = new URL(url).hostname.toLowerCase()
  } catch {
    return url
  }
  if (!hostname.endsWith('.media-amazon.com') && !hostname.endsWith('.images-amazon.com')) {
    return url
  }

  const edge = Math.max(100, Math.min(2000, Math.round(maxEdge)))
  return url
    .replace(/(\._AC_)SL\d+(_)/i, `$1SL${edge}$2`)
    .replace(/(\._AC_)(?:SX|SY|UL|UY)\d+(_)/i, `$1SL${edge}$2`)
    .replace(/(\._)(?:SX|SY|UL|UY)\d+(_)/i, `$1SL${edge}$2`)
    .replace(/(\._)SL\d+(_)/i, `$1SL${edge}$2`)
}

async function allSettledWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  task: (item: T, index: number) => Promise<R>
): Promise<Array<PromiseSettledResult<R>>> {
  const results = new Array<PromiseSettledResult<R>>(items.length)
  let nextIndex = 0
  async function worker() {
    while (true) {
      const index = nextIndex++
      if (index >= items.length) return
      try {
        results[index] = {
          status: 'fulfilled',
          value: await task(items[index], index)
        }
      } catch (reason) {
        results[index] = { status: 'rejected', reason }
      }
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(Math.max(1, concurrency), items.length) },
      () => worker()
    )
  )
  return results
}

// 下载全部竞品参考图，按配置缩放并转为 JPEG Base64；数量与尺寸均由运行设置控制
async function prepareReferenceImages(
  urls: string[] | null,
  taskId: string,
  maxEdge: number,
  jpegQuality: number,
  maxTotalBytes: number,
  maxImages: number
): Promise<string[]> {
  const candidates = (urls ?? [])
    .filter(Boolean)
    .slice(0, maxImages)
    .map((url) => ({
      sourceUrl: url,
      fetchUrl: referenceStoragePath(url) ? '' : amazonImageVariantUrl(url, maxEdge),
      storedPath: referenceStoragePath(url)
    }))
  const prepared: string[] = []
  let totalBytes = 0
  const maxImageBytes = 10 * 1024 * 1024

  const results = await allSettledWithConcurrency(
    candidates,
    2,
    async ({ sourceUrl, fetchUrl, storedPath }, index) => {
      if (!storedPath && fetchUrl !== sourceUrl) {
        console.log(`[task ${taskId}] 使用 Amazon ${maxEdge}px 参考图变体`)
      }
      let buf: Uint8Array
      let contentType: string
      if (storedPath) {
        const object = await s3.send(new GetObjectCommand({
          Bucket: 'task-references',
          Key: storedPath
        }))
        if (!object.Body) throw new Error('参考图不存在')
        buf = await object.Body.transformToByteArray()
        contentType = (object.ContentType || 'image/jpeg').split(';')[0]
      } else {
        const resp = await fetchWithTimeout(fetchUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            'Referer': 'https://www.amazon.com/'
          }
        }, 15000)
        if (!resp.ok) throw new Error(`参考图返回 ${resp.status}`)

        // fetch 只等到响应头，图片响应体也可能无限挂起，必须单独限时读取。
        buf = await readBodyWithTimeout(resp, 15000)
        contentType = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0]
      }
      if (buf.byteLength > maxImageBytes) {
        throw new Error(`参考图超过 ${Math.round(maxImageBytes / 1024 / 1024)}MB`)
      }
      if (!contentType.startsWith('image/')) throw new Error('参考图类型无效')
      // 只有成功改写成 Amazon CDN 尺寸变体的 JPEG 才可跳过重编码。
      // 手动 URL、本地上传等普通 JPEG 也必须归一化，避免原图直接进入模型请求。
      const isAmazonCdnVariant = !storedPath && fetchUrl !== sourceUrl
      if (contentType === 'image/jpeg' && isAmazonCdnVariant) {
        return {
          bytes: buf.byteLength,
          width: 0,
          height: 0,
          dataUrl: `data:image/jpeg;base64,${bytesToBase64(buf)}`
        }
      }
      const image = await Image.decode(buf)
      if (Math.max(image.width, image.height) > maxEdge) {
        image.resize({
          width: maxEdge,
          height: maxEdge,
          fit: 'inside',
          mode: 'bicubic'
        })
      }
      console.log(
        `[task ${taskId}] 参考图第 ${index + 1} 张已归一化：` +
        `${image.width}x${image.height}`
      )
      const jpeg = await image.encodeJPEG({
        quality: jpegQuality,
        subsampling: '4:2:0',
        background: 0xffffffff,
        gainMap: false
      })
      return {
        bytes: jpeg.byteLength,
        width: image.width,
        height: image.height,
        dataUrl: `data:image/jpeg;base64,${bytesToBase64(jpeg)}`
      }
    }
  )

  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') {
      throw new Error(
        `竞品参考图第 ${index + 1} 张下载失败：${String(result.reason).slice(0, 200)}`
      )
    }
    if (totalBytes + result.value.bytes > maxTotalBytes) {
      console.log(
        `[task ${taskId}] 参考图第 ${index + 1} 张超过总大小限制，已跳过`
      )
      continue
    }
    totalBytes += result.value.bytes
    prepared.push(result.value.dataUrl)
  }

  if (candidates.length > 0 && prepared.length === 0) {
    throw new Error('竞品参考图均超过总大小限制，无法发送，请检查图片地址后重做任务')
  }
  console.log(
    `[task ${taskId}] 参考图准备完成：${prepared.length}/${candidates.length} 张，` +
    `最长边 ${maxEdge}px，约 ${(totalBytes / 1024 / 1024).toFixed(2)}MB`
  )
  return prepared
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

// 带超时的 fetch，防止网络请求无限挂起
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new Error(`请求超时（${timeoutMs}ms）`)
    }
    throw e
  } finally {
    clearTimeout(timer)
  }
}

// 带超时地读取完整响应体：fetch() 只保证到“收到响应头”，
// 响应体读取（尤其大图片下载）可能无限挂起，必须单独限制。
async function readBodyWithTimeout(resp: Response, timeoutMs: number): Promise<Uint8Array> {
  if (!resp.body) {
    return new Uint8Array(await resp.arrayBuffer())
  }

  const reader = resp.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  let settled = false

  return await new Promise<Uint8Array>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      void reader.cancel().catch(() => {})
      reject(new Error(`请求超时（${timeoutMs}ms）`))
    }, timeoutMs)

    void (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) {
            chunks.push(value)
            totalBytes += value.byteLength
          }
        }
        if (settled) return
        settled = true
        clearTimeout(timer)

        const merged = new Uint8Array(totalBytes)
        let offset = 0
        for (const chunk of chunks) {
          merged.set(chunk, offset)
          offset += chunk.byteLength
        }
        resolve(merged)
      } catch (e) {
        clearTimeout(timer)
        if (!settled) {
          settled = true
          reject(e)
        }
      }
    })()
  })
}

interface InsertResultOptions {
  taskId: string
  savedPath: string
  thumbnailPath: string
  downloadBytes?: Uint8Array
  model: string
  referenceCount: number
  subtemplateId: string | null
  outputWidth: number
  outputHeight: number
}

async function storeDownloadBlob(
  resultId: string,
  taskId: string,
  savedPath: string,
  bytes: Uint8Array
): Promise<void> {
  if (!savedPath.startsWith('neon://task-results/')) return
  try {
    await downloadDb.query(
      `insert into public.task_download_blobs(result_id, task_id, content_type, data)
       values ($1, $2, $3, $4)
       on conflict (result_id) do update
         set content_type = excluded.content_type, data = excluded.data`,
      [resultId, taskId, 'image/jpeg', Buffer.from(bytes)]
    )
  } catch (error) {
    console.error(`[task ${taskId}] 保存下载用图片副本失败:`, error)
  }
}

async function insertResultAndCost(options: InsertResultOptions): Promise<string> {
  const {
    taskId,
    savedPath,
    thumbnailPath,
    downloadBytes,
    model,
    referenceCount,
    subtemplateId,
    outputWidth,
    outputHeight
  } = options
  const { data: insertedResult, error: resultInsertError } = await supabase
    .from('task_results')
    .insert({
      task_id: taskId,
      image_path: savedPath,
      thumbnail_path: thumbnailPath,
      model,
      reference_count: referenceCount,
      subtemplate_id: subtemplateId,
      status: 'succeeded'
    })
    .select('id')
    .single()
  if (resultInsertError || !insertedResult) {
    throw new Error(`保存结果图记录失败：${resultInsertError?.message ?? '未知'}`)
  }
  await storeDownloadBlob(insertedResult.id, taskId, savedPath, downloadBytes ?? new Uint8Array(0))

  const amount = calculateGenerationCost(model, referenceCount, outputWidth, outputHeight)
  const { error: costInsertError } = await supabase
    .from('task_cost_events')
    .insert({
      task_id: taskId,
      result_id: insertedResult.id,
      subtemplate_id: subtemplateId,
      model,
      reference_count: referenceCount,
      amount
    })
  if (costInsertError) {
    console.error(`[task ${taskId}] 写入成本流水失败:`, costInsertError)
    // 结果已经成功保存，成本流水失败不应再抛错，否则会在上层插入第二条失败结果。
    // 先保留成功结果并记录日志，成本流水可后续补录。
  }
  return insertedResult.id
}

interface PersistGeminiImageOptions {
  generatedImage: GeneratedImage
  taskId: string
  model: string
  referenceCount: number
  subtemplateId: string | null
  outputFormat: 'jpeg' | 'png'
  outputMaxBytes: number
  outputWidth: number
  outputHeight: number
  downloadTimeoutMs: number
}

async function persistGeminiImageWithFallback(
  options: PersistGeminiImageOptions
): Promise<string> {
  const {
    generatedImage,
    taskId,
    model,
    referenceCount,
    subtemplateId,
    outputFormat,
    outputMaxBytes,
    outputWidth,
    outputHeight,
    downloadTimeoutMs
  } = options

  let source: Uint8Array
  let mimeType = generatedImage.mimeType ?? 'image/png'
  if (generatedImage.b64) {
    source = decodeBase64ToBytes(generatedImage.b64)
  } else if (generatedImage.url) {
    const deadline = Date.now() + downloadTimeoutMs
    const remainingMs = () => Math.max(1_000, deadline - Date.now())
    const resp = await fetchWithTimeout(generatedImage.url, {}, remainingMs())
    if (!resp.ok) throw new Error(`下载 Gemini 图片失败：${resp.status}`)
    source = await readBodyWithTimeout(resp, remainingMs())
    mimeType = (resp.headers.get('content-type') || mimeType).split(';')[0]
  } else {
    throw new Error('Gemini 图片模型未返回图片')
  }

  const raw = await saveRawImageBytesToStorage(source, taskId, mimeType)
  const resultId = await insertResultAndCost({
    taskId,
    savedPath: raw.url,
    thumbnailPath: raw.url,
    downloadBytes: source,
    model,
    referenceCount,
    subtemplateId,
    outputWidth,
    outputHeight
  })

  try {
    const normalized = await saveImageBytesToStorage(
      source,
      taskId,
      outputFormat,
      outputMaxBytes,
      { width: outputWidth, height: outputHeight }
    )
    const { error: updateError } = await supabase
      .from('task_results')
      .update({
        image_path: normalized.imagePath,
        thumbnail_path: normalized.thumbnailPath
      })
      .eq('id', resultId)
    if (updateError) throw updateError
    await storeDownloadBlob(resultId, taskId, normalized.imagePath, normalized.downloadBytes)

    const { error: removeError } = await storage
      .from('task-results')
      .remove([raw.path])
    if (removeError) {
      console.error(`[task ${taskId}] 删除 Gemini 原始暂存图失败:`, removeError)
    }
    console.log(`[task ${taskId}] Gemini 原图已缩放并替换为 ${outputWidth}x${outputHeight}`)
    return normalized.imagePath
  } catch (e) {
    console.error(
      `[task ${taskId}] Gemini 原图缩放失败，保留原始图片作为结果:`,
      e
    )
    return raw.url
  }
}

async function saveRawImageBytesToStorage(
  source: Uint8Array,
  taskId: string,
  mimeType: string
): Promise<{ path: string; url: string }> {
  const normalizedMime = /^image\/[a-zA-Z0-9.+-]+$/.test(mimeType)
    ? mimeType.toLowerCase()
    : 'image/png'
  const extension = normalizedMime.includes('jpeg') || normalizedMime.includes('jpg')
    ? 'jpg'
    : normalizedMime.includes('webp')
      ? 'webp'
      : normalizedMime.includes('svg')
        ? 'svg'
        : 'png'
  const path = `results/${taskId}/${crypto.randomUUID()}-source.${extension}`
  const { error } = await storage.from('task-results').upload(path, source, {
    contentType: normalizedMime,
    cacheControl: '31536000',
    upsert: false
  })
  if (error) throw new Error(`保存 Gemini 原始图片失败：${error.message}`)
  const { data } = storage.from('task-results').getPublicUrl(path)
  console.log(
    `[task ${taskId}] Gemini 原始图片已保存：${normalizedMime}，` +
    `${(source.byteLength / 1024 / 1024).toFixed(2)}MB`
  )
  return { path, url: data.publicUrl }
}

// ---------- 图片转存到 storage（豆包 URL 24h 失效，需转存） ----------
async function saveImageToStorage(
  imageUrl: string,
  taskId: string,
  outputFormat: 'jpeg' | 'png',
  maxBytes: number,
  timeoutMs: number
): Promise<SavedImageResult> {
  const deadline = Date.now() + timeoutMs
  const remainingMs = () => Math.max(1_000, deadline - Date.now())

  const resp = await fetchWithTimeout(imageUrl, {}, remainingMs())
  if (!resp.ok) throw new Error('下载豆包图片失败')
  const source = await readBodyWithTimeout(resp, remainingMs())
  return await saveImageBytesToStorage(source, taskId, outputFormat, maxBytes)
}

// ---------- 图片字节转码并写入 storage ----------
async function saveImageBytesToStorage(
  source: Uint8Array,
  taskId: string,
  outputFormat: 'jpeg' | 'png',
  maxBytes: number,
  targetSize?: { width: number; height: number }
): Promise<SavedImageResult> {
  const image = await Image.decode(source)
  if (
    targetSize &&
    targetSize.width > 0 &&
    targetSize.height > 0 &&
    (image.width !== targetSize.width || image.height !== targetSize.height)
  ) {
    image.resize({
      width: targetSize.width,
      height: targetSize.height,
      fit: 'cover',
      mode: 'bicubic'
    })
    console.log(
      `[task ${taskId}] 结果图已缩放到 ${image.width}x${image.height}`
    )
  }
  const encoded = outputFormat === 'png'
    ? await image.encodePNG()
    : await encodeJpegWithinSizeLimit(image, maxBytes)
  if (encoded.byteLength > maxBytes) {
    throw new Error(
      `${outputFormat.toUpperCase()} 结果图超过 ${Math.round(maxBytes / 1024 / 1024)}MB，请切换到 JPEG 或提高结果体积上限`
    )
  }

  const extension = outputFormat === 'jpeg' ? 'jpg' : 'png'
  const resultId = crypto.randomUUID()
  const path = `results/${taskId}/${resultId}.${extension}`
  const { error } = await storage.from('task-results').upload(path, encoded, {
    contentType: outputFormat === 'jpeg' ? 'image/jpeg' : 'image/png',
    cacheControl: '31536000',
    upsert: false
  })
  if (error) throw new Error(`保存图片失败：${error.message}`)
  console.log(
    `[task ${taskId}] 结果图已转为 ${outputFormat.toUpperCase()}：` +
    `${(encoded.byteLength / 1024 / 1024).toFixed(2)}MB`
  )

  // 缩略图单独保存，列表与相册不再下载 1600px 原图。
  if (Math.max(image.width, image.height) > 320) {
    image.resize({
      width: 320,
      height: 320,
      fit: 'inside',
      mode: 'bicubic'
    })
  }
  const thumbnail = await image.encodeJPEG({
    quality: 82,
    subsampling: '4:2:0',
    background: 0xffffffff,
    gainMap: false
  })
  const thumbnailPath = `results/${taskId}/${resultId}-thumb.jpg`
  const { error: thumbnailError } = await storage
    .from('task-results')
    .upload(thumbnailPath, thumbnail, {
      contentType: 'image/jpeg',
      cacheControl: '31536000',
      upsert: false
    })
  if (thumbnailError) {
    console.error(`[task ${taskId}] 缩略图保存失败，回退到原图:`, thumbnailError)
  }

  const { data: urlData } = storage.from('task-results').getPublicUrl(path)
  const { data: thumbnailUrlData } = storage
    .from('task-results')
    .getPublicUrl(thumbnailPath)
  return {
    imagePath: urlData.publicUrl,
    thumbnailPath: thumbnailError ? urlData.publicUrl : thumbnailUrlData.publicUrl,
    downloadBytes: encoded
  }
}

async function encodeJpegWithinSizeLimit(image: Image, maxBytes: number): Promise<Uint8Array> {
  // 优先保持画质；只有实际超过配置的体积上限时才逐档降低 JPEG 质量。
  for (const quality of [92, 88, 84, 80, 76, 72, 68, 64, 60, 55, 50, 45, 40]) {
    const encoded = await image.encodeJPEG({
      quality,
      subsampling: '4:2:0',
      background: 0xffffffff,
      gainMap: false
    })
    if (encoded.byteLength <= maxBytes) return encoded
  }
  throw new Error(`结果图压缩后仍超过 ${Math.round(maxBytes / 1024 / 1024)}MB`)
}

// ---------- 标记失败 ----------
async function failTask(taskId: string, message: string): Promise<void> {
  const { error } = await supabase.from('tasks').update({
    status: 'failed',
    error_message: message
  }).eq('id', taskId)
  if (error) {
    console.error(`[task ${taskId}] 标记失败时写库也失败（可能仍缺权限）:`, error)
  }
}
