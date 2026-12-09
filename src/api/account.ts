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
  const supabase = requireSupabase()
  const { data, error } = await supabase.rpc('get_my_account_center')
  if (error) throw new Error(error.message)
  const row = Array.isArray(data) ? data[0] : data
  if (!row) throw new Error('账号资料不存在')
  return row as AccountCenterInfo
}

export async function fetchQuotaRequests(): Promise<QuotaRequestRow[]> {
  const supabase = requireSupabase()
  const { data, error } = await supabase.rpc('get_my_quota_requests')
  if (error) throw new Error(error.message)
  return (data ?? []) as QuotaRequestRow[]
}

export async function submitQuotaRequest(amount: number, reason: string): Promise<string> {
  const supabase = requireSupabase()
  const { data, error } = await supabase.rpc('submit_quota_request', {
    p_amount: amount,
    p_reason: reason.trim()
  })
  if (error) throw new Error(error.message)
  return String(data)
}

export async function reviewQuotaRequest(
  requestId: string,
  approved: boolean,
  note: string
): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase.rpc('review_quota_request', {
    p_request_id: requestId,
    p_approve: approved,
    p_review_note: note.trim()
  })
  if (error) throw new Error(error.message)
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
