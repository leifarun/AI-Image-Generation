import { requireSupabase } from '@/api/supabase'
import type { StaffPosition } from '@/constants/account'

export interface AccountCenterInfo {
  id: string
  login_id: string
  name: string
  department: string | null
  work_group: string | null
  position: StaffPosition
  status: 'active' | 'disabled'
  period_month: string
  monthly_quota: number
  extra_quota: number
  used_quota: number
  remaining_quota: number
  pending_request_count: number
}

export type QuotaRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

export interface QuotaRequestRow {
  id: string
  user_id: string
  requester_name: string
  amount: number
  reason: string
  status: QuotaRequestStatus
  period_month: string
  approver_id: string | null
  approver_name: string | null
  reviewed_by: string | null
  reviewer_name: string | null
  reviewed_at: string | null
  review_note: string | null
  created_at: string
  can_review: boolean
}

export async function fetchAccountCenter(): Promise<AccountCenterInfo> {
  const data = await rpcAccount<AccountCenterInfo | AccountCenterInfo[]>(
    'get_my_account_center'
  )
  const row = Array.isArray(data) ? data[0] : data
  if (!row) throw new Error('账号资料不存在')
  return row as AccountCenterInfo
}

export async function fetchQuotaRequests(): Promise<QuotaRequestRow[]> {
  return rpcAccount<QuotaRequestRow[]>('get_my_quota_requests')
}

export async function submitQuotaRequest(amount: number, reason: string): Promise<string> {
  const data = await rpcAccount<string>('submit_quota_request', {
    p_amount: amount,
    p_reason: reason.trim()
  })
  return String(data)
}

export async function reviewQuotaRequest(
  requestId: string,
  approved: boolean,
  note: string
): Promise<void> {
  await rpcAccount('review_quota_request', {
    p_request_id: requestId,
    p_approve: approved,
    p_review_note: note.trim()
  })
}

export async function changeOwnPassword(
  email: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const supabase = requireSupabase()
  const verify = await supabase.auth.signInWithPassword({
    email,
    password: currentPassword
  })
  if (verify.error) throw new Error('当前密码不正确')

  const { error } = await supabase.auth.updateUser({ password: newPassword })
  if (error) throw new Error(`修改密码失败：${error.message}`)
}

async function rpcAccount<T = unknown>(
  functionName: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const { url, key, accessToken } = await requireAccountRpcContext()
  const response = await fetch(`${url}/rest/v1/rpc/${functionName}`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args)
  })
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { message?: string; error_description?: string }
      | null
    throw new Error(
      payload?.message ?? payload?.error_description ?? `账号接口请求失败（${response.status}）`
    )
  }
  return (await response.json()) as T
}

async function requireAccountRpcContext(): Promise<{
  url: string
  key: string
  accessToken: string
}> {
  const supabase = requireSupabase()
  const url = import.meta.env.VITE_SUPABASE_URL as string
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string
  const deadline = Date.now() + 2500
  while (true) {
    const { data, error } = await supabase.auth.getSession()
    const accessToken = data.session?.access_token
    if (!error && accessToken) {
      return {
        url,
        key,
        accessToken
      }
    }
    if (Date.now() >= deadline) {
      throw new Error('登录状态已失效，请重新登录')
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}
