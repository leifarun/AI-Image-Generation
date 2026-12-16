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
  _email: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const auth = requireSupabase().auth as unknown as {
    getBetterAuthInstance(): {
      changePassword(input: {
        currentPassword: string
        newPassword: string
        revokeOtherSessions: boolean
      }): Promise<{ error?: { message?: string } | null }>
    }
  }
  const result = await auth.getBetterAuthInstance().changePassword({
    currentPassword,
    newPassword,
    revokeOtherSessions: true
  })
  if (result.error) {
    const message = result.error.message || ''
    throw new Error(/password|密码/i.test(message) ? '当前密码不正确' : `修改密码失败：${message}`)
  }
}

async function rpcAccount<T = unknown>(
  functionName: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const { data, error } = await requireSupabase().rpc(functionName, args)
  if (error) throw new Error(error.message || '账号接口请求失败')
  return data as T
}
