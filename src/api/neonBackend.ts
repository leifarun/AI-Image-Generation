import { requireSupabase } from '@/api/supabase'
import JSZip from 'jszip'

const selfhostBaseUrl = ((import.meta.env.VITE_SELFHOST_BASE_URL as string | undefined) || '')
  .replace(/\/+$/, '')
const apiBase = (
  selfhostBaseUrl
    ? `${selfhostBaseUrl}/api`
    : ((import.meta.env.VITE_NEON_API_FUNCTION_URL as string | undefined) || '')
).replace(/\/+$/, '')

function requireApiBase(): string {
  if (!apiBase) {
    throw new Error('后端地址未配置：请设置 VITE_SELFHOST_BASE_URL 或 VITE_NEON_API_FUNCTION_URL')
  }
  return apiBase
}

async function accessToken(): Promise<string> {
  const { data, error } = await requireSupabase().auth.getSession()
  const token = data.session?.access_token
  if (error || !token) throw new Error('登录状态已失效，请重新登录')
  return token
}

async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await accessToken()
  const response = await fetch(`${requireApiBase()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init.headers || {})
    }
  })
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: string; message?: string })
    | null
  if (!response.ok) {
    throw new Error(payload?.error || payload?.message || `Neon 后端请求失败（${response.status}）`)
  }
  return payload as T
}

export async function signNeonStorageUrls(
  bucket: 'task-results' | 'task-references',
  paths: string[],
  expiresIn: number
): Promise<string[]> {
  if (!paths.length) return []
  const { data: ticket, error } = await requireSupabase().rpc('create_storage_sign_ticket', {
    p_bucket: bucket,
    p_paths: paths,
    p_expires: expiresIn
  })
  if (error || !ticket) throw new Error(error?.message || '创建图片访问票据失败')
  return new Promise((resolve, reject) => {
    const callback = `__neonSign_${Date.now()}_${Math.random().toString(36).slice(2)}`
    const query = new URLSearchParams({
      ticket: String(ticket),
      callback
    })
    const script = document.createElement('script')
    const cleanup = () => {
      delete (window as unknown as Record<string, unknown>)[callback]
      script.remove()
    }
    ;(window as unknown as Record<string, unknown>)[callback] = (payload: { urls?: string[] }) => {
      cleanup()
      resolve(payload.urls || [])
    }
    script.async = true
    script.src = `${requireApiBase()}/storage/sign-download?${query}`
    script.onerror = () => {
      cleanup()
      reject(new Error('图片签名失败'))
    }
    document.head.appendChild(script)
  })
}

export async function uploadNeonObject(
  bucket: 'task-references',
  path: string,
  body: Blob,
  contentType: string
): Promise<void> {
  const token = await accessToken()
  const response = await fetch(
    `${requireApiBase()}/storage/upload?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(path)}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': contentType
      },
      body
    }
  )
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null
    throw new Error(payload?.error || `图片上传失败（${response.status}）`)
  }
}

export async function wakeNeonWorker(): Promise<void> {
  const { data: ticket, error } = await requireSupabase().rpc('create_worker_wake_ticket')
  if (error || !ticket) throw new Error(error?.message || '创建任务唤醒票据失败')
  // 使用无自定义请求头的 GET + 一次性票据，避免浏览器 OPTIONS 预检被网关拒绝。
  // 队列标记由服务端在验票后写入，浏览器不再直接上传 queue/pending。
  const image = new Image()
  image.src = `${requireApiBase()}/run?ticket=${encodeURIComponent(String(ticket))}`
}

function clickBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  setTimeout(() => {
    link.remove()
    URL.revokeObjectURL(objectUrl)
  }, 1000)
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

/** 通过 Neon Data API RPC 取回下载副本，不访问 Neon Compute/Object Storage 跨域端点。 */
export async function startNeonStoredObjectDownload(stored: string): Promise<void> {
  const match = stored.match(/^neon:\/\/(task-results|task-references)\/(.+)$/)
  if (!match) throw new Error('图片地址格式无效')
  const bucket = match[1]
  const path = match[2]
  const { data: ticket, error } = await requireSupabase().rpc('create_object_download_ticket', {
    p_bucket: bucket,
    p_path: path
  })
  if (error || !ticket) throw new Error(error?.message || '创建图片下载票据失败')
  const payload = await requireSupabase().rpc('get_object_download_payload', {
    p_ticket: ticket
  })
  if (payload.error) throw new Error(payload.error.message)
  const row = Array.isArray(payload.data) ? payload.data[0] : null
  if (!row?.data_b64) throw new Error('图片下载副本不存在')
  clickBlobDownload(
    new Blob([decodeBase64(row.data_b64)], { type: row.content_type || 'image/jpeg' }),
    row.filename || path.split('/').pop() || 'image.jpg'
  )
}

/** 通过 Data API 取回原图下载副本并在浏览器内打包。 */
export async function startNeonTaskZipDownload(taskId: string): Promise<void> {
  const { data: ticket, error } = await requireSupabase().rpc('create_task_zip_ticket', {
    p_task_id: taskId
  })
  if (error || !ticket) throw new Error(error?.message || '创建批量下载票据失败')
  const payload = await requireSupabase().rpc('get_task_zip_payload', {
    p_ticket: ticket
  })
  if (payload.error) throw new Error(payload.error.message)
  const rows = Array.isArray(payload.data) ? payload.data : []
  if (!rows.length) throw new Error('图片下载副本不存在')
  const zip = new JSZip()
  for (const row of rows) {
    zip.file(row.filename, decodeBase64(row.data_b64), { binary: true })
  }
  clickBlobDownload(
    await zip.generateAsync({ type: 'blob' }),
    `task-${taskId}-images.zip`
  )
}
