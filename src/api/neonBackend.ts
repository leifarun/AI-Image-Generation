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
  const result = await apiJson<{ urls: string[] }>('/storage/sign-download', {
    method: 'POST',
    body: JSON.stringify({ bucket, paths, expiresIn })
  })
  return result.urls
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
  await apiJson('/run', { method: 'POST', body: '{}' })
}
