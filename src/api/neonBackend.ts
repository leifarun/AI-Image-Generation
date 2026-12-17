import { requireSupabase } from '@/api/supabase'

const apiBase = ((import.meta.env.VITE_NEON_API_FUNCTION_URL as string | undefined) || '')
  .replace(/\/+$/, '')

function requireApiBase(): string {
  if (!apiBase) {
    throw new Error('Neon 后端函数未配置：请设置 VITE_NEON_API_FUNCTION_URL')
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
  const token = await accessToken()
  const image = new Image()
  image.src = `${requireApiBase()}/run?token=${encodeURIComponent(token)}`
}

function clickDownload(url: string): void {
  const link = document.createElement('a')
  link.href = url
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  setTimeout(() => link.remove(), 1000)
}

/** 用顶层下载导航读取私有对象，不经过浏览器跨域 fetch。 */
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
  const query = new URLSearchParams({ ticket: String(ticket), download: '1' })
  clickDownload(`${requireApiBase()}/storage/download?${query}`)
}

/** 服务端读取原图并打包，浏览器只负责接收附件下载。 */
export async function startNeonTaskZipDownload(taskId: string): Promise<void> {
  const { data: ticket, error } = await requireSupabase().rpc('create_task_zip_ticket', {
    p_task_id: taskId
  })
  if (error || !ticket) throw new Error(error?.message || '创建批量下载票据失败')
  const query = new URLSearchParams({ ticket: String(ticket) })
  clickDownload(`${requireApiBase()}/storage/task-zip?${query}`)
}
