import { requireSupabase } from '@/api/supabase'
import type { StaffPosition } from '@/constants/account'

export type StaffRole = 'admin' | 'operator'
export type StaffStatus = 'active' | 'disabled'

export interface StaffRow {
  id: string
  name: string
  login_id: string
  role: StaffRole
  position?: StaffPosition
  department: string | null
  work_group: string | null
  status: StaffStatus
  created_at: string
  updated_at: string
  last_sign_in_at: string | null
  monthly_quota?: number
  extra_quota?: number
  used_quota?: number
  remaining_quota?: number
}

export interface CreateStaffInput {
  name: string
  loginId: string
  password: string
  position: StaffPosition
  department: string | null
  workGroup: string | null
}

export interface UpdateStaffInput {
  userId: string
  name: string
  loginId: string
  position: StaffPosition
  department: string | null
  workGroup: string | null
  status: StaffStatus
}

/** 管理员读取员工列表（RLS 会在数据库层再次校验管理员身份） */
export async function fetchStaff(): Promise<StaffRow[]> {
  const supabase = requireSupabase()
  const { data, error } = await supabase
    .rpc('list_staff')

  if (error) throw new Error(error.message)
  return (data ?? []) as StaffRow[]
}

interface AdminResult<T = unknown> {
  data?: T
  error?: { message?: string } | null
}

interface NeonAdminAuth {
  createUser(input: {
    email: string
    password: string
    name: string
    role?: 'user' | 'admin'
  }): Promise<AdminResult<{ user?: { id: string } }>>
  removeUser(input: { userId: string }): Promise<AdminResult>
  updateUser(input: { userId: string; data?: Record<string, unknown> }): Promise<AdminResult>
  setUserPassword(input: { userId: string; newPassword: string }): Promise<AdminResult>
  setRole(input: { userId: string; role: 'user' | 'admin' }): Promise<AdminResult>
  banUser(input: { userId: string }): Promise<AdminResult>
  unbanUser(input: { userId: string }): Promise<AdminResult>
}

function adminAuth(): NeonAdminAuth {
  const auth = requireSupabase().auth as unknown as {
    getBetterAuthInstance(): { admin: NeonAdminAuth }
  }
  return auth.getBetterAuthInstance().admin
}

function unwrap<T>(result: AdminResult<T>, fallback: string): T | undefined {
  if (result.error) throw new Error(result.error.message || fallback)
  return result.data
}

function roleFor(position: StaffPosition): StaffRole {
  return position === 'super_admin' ? 'admin' : 'operator'
}

export async function createStaff(input: CreateStaffInput): Promise<{ userId: string }> {
  const supabase = requireSupabase()
  const internalEmail = `login-${crypto.randomUUID()}@aipic.local`
  const created = unwrap(
    await adminAuth().createUser({
      email: internalEmail,
      password: input.password,
      name: input.name,
      role: input.position === 'super_admin' ? 'admin' : 'user'
    }),
    '创建登录账号失败'
  )
  const authUserId = created?.user?.id
  if (!authUserId) throw new Error('创建登录账号失败：未返回用户 ID')

  const { error } = await supabase.from('profiles').insert({
    id: authUserId,
    auth_user_id: authUserId,
    auth_email: internalEmail,
    name: input.name,
    login_id: input.loginId,
    role: roleFor(input.position),
    job_position: input.position,
    department: input.department,
    work_group: input.workGroup,
    status: 'active'
  })
  if (error) {
    await adminAuth().removeUser({ userId: authUserId }).catch(() => undefined)
    throw new Error(
      /duplicate|unique/i.test(error.message) ? '登录 ID 已被使用' : `创建员工资料失败：${error.message}`
    )
  }
  return { userId: authUserId }
}

export async function updateStaff(input: UpdateStaffInput): Promise<{ userId: string }> {
  const supabase = requireSupabase()
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('auth_user_id')
    .eq('id', input.userId)
    .single()
  if (profileError || !profile) throw new Error('员工账号不存在')

  const { error } = await supabase
    .from('profiles')
    .update({
      name: input.name,
      login_id: input.loginId,
      role: roleFor(input.position),
      job_position: input.position,
      department: input.department,
      work_group: input.workGroup,
      status: input.status
    })
    .eq('id', input.userId)
  if (error) {
    throw new Error(
      /duplicate|unique/i.test(error.message) ? '登录 ID 已被使用' : `更新员工资料失败：${error.message}`
    )
  }

  const authUserId = (profile as { auth_user_id?: string | null }).auth_user_id
  if (authUserId) {
    unwrap(
      await adminAuth().updateUser({ userId: authUserId, data: { name: input.name } }),
      '同步员工姓名失败'
    )
    const result = input.status === 'active'
      ? await adminAuth().unbanUser({ userId: authUserId })
      : await adminAuth().banUser({ userId: authUserId })
    unwrap(result, '同步登录账号状态失败')
    unwrap(
      await adminAuth().setRole({
        userId: authUserId,
        role: input.position === 'super_admin' ? 'admin' : 'user'
      }),
      '同步管理员权限失败'
    )
  }
  return { userId: input.userId }
}

export async function resetStaffPassword(userId: string, password: string): Promise<{ userId: string }> {
  const supabase = requireSupabase()
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('auth_user_id')
    .eq('id', userId)
    .single()
  if (error || !profile) throw new Error('员工账号不存在')
  const authUserId = (profile as { auth_user_id?: string | null }).auth_user_id
  if (!authUserId) throw new Error('该员工尚未激活 Neon 登录账号')
  unwrap(
    await adminAuth().setUserPassword({ userId: authUserId, newPassword: password }),
    '重置密码失败'
  )
  return { userId }
}
