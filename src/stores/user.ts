import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { isSupabaseConfigured, requireSupabase } from '@/api/supabase'
import type { StaffPosition } from '@/constants/account'
import { clearSessionTopTabs } from '@/utils/topTabs'

export type Role = 'admin' | 'operator'

export interface SessionUser {
  id: string
  email: string
  name: string
  role: Role
  position: StaffPosition
  department: string | null
  work_group: string | null
}

interface AuthUser {
  id: string
  email?: string | null
}

interface ProfileRow {
  id: string
  name: string
  role: Role
  job_position: StaffPosition
  department: string | null
  work_group: string | null
  status: 'active' | 'disabled'
}

const LOGIN_STARTED_AT_KEY = 'app-login-started-at'

export const useUserStore = defineStore(
  'user',
  () => {
    const user = ref<SessionUser | null>(null)
    let authSyncVersion = 0
    let loginCompletedAt = 0

    const isAuthenticated = computed(() => user.value !== null)
    const role = computed<Role | null>(() => user.value?.role ?? null)
    const name = computed(() => user.value?.name ?? '')

    /** 从 profiles 表读取员工资料；校验状态与建档 */
    async function fetchProfile(authUser: AuthUser): Promise<SessionUser> {
      const supabase = requireSupabase()
      const { data, error } = await supabase
        .from('profiles')
        .select('id, name, role, job_position, department, work_group, status')
        .eq('auth_user_id', authUser.id)
        .single()

      if (error || !data) {
        if (error) {
          throw new Error(`员工资料读取失败：${error.message}`)
        }
        await supabase.auth.signOut({ scope: 'local' })
        throw new Error('账号尚未建档，请联系管理员在后台创建账号')
      }
      const profile = data as ProfileRow
      if (profile.status === 'disabled') {
        await supabase.auth.signOut({ scope: 'local' })
        throw new Error('账号已被停用，请联系管理员')
      }
      return {
        id: profile.id,
        email: authUser.email ?? '',
        name: profile.name || authUser.email?.split('@')[0] || '',
        role: profile.role,
        position: profile.job_position,
        department: profile.department,
        work_group: profile.work_group
      }
    }

    async function syncProfile(authUser: AuthUser): Promise<SessionUser> {
      const version = ++authSyncVersion
      const profile = await fetchProfile(authUser)
      if (version === authSyncVersion) {
        user.value = profile
      }
      return profile
    }

    /** 登录：登录名 + 密码 → 系统定位真实账号 → 认证 → 拉取角色资料 */
    async function login(loginId: string, password: string): Promise<void> {
      if (!isSupabaseConfigured) {
        throw new Error('Supabase 尚未接通：请检查 .env 配置')
      }
      const supabase = requireSupabase()

      // 第 1 步：用登录名反查真实账号邮箱（ID 全局唯一，登录名不区分大小写）
      const { data: emailData, error: lookupError } = await supabase
        .rpc('get_user_email_by_login_id', { p_login_id: loginId })

      if (lookupError || !emailData) {
        throw new Error('登录名或密码错误')
      }

      // 第 2 步：用真实邮箱 + 密码认证
      const { data, error } = await supabase.auth.signInWithPassword({
        email: emailData as string,
        password
      })
      if (error) throw new Error('登录名或密码错误')
      if (data.user && data.session) {
        let authUser = data.user
        // 快速切换账号时可能收到旧退出事件的延迟回调。
        // 等待事件落定后，如果本次会话被旧事件清掉，就用同一凭据重新登录一次。
        await new Promise((resolve) => setTimeout(resolve, 150))
        const current = await supabase.auth.getSession()
        if (
          current.error ||
          !current.data.session ||
          current.data.session.user.id !== authUser.id
        ) {
          await new Promise((resolve) => setTimeout(resolve, 200))
          const retry = await supabase.auth.signInWithPassword({
            email: emailData as string,
            password
          })
          if (retry.error || !retry.data.user || !retry.data.session) {
            throw new Error('登录会话建立失败，请重试')
          }
          authUser = retry.data.user
        }
        const profile = await syncProfile(authUser)
        user.value = profile
        loginCompletedAt = Date.now()
        localStorage.setItem(LOGIN_STARTED_AT_KEY, String(Date.now()))
      }
    }

    /** 应用启动时恢复已有会话（避免刷新后掉登录） */
    async function restoreSession(): Promise<void> {
      if (!isSupabaseConfigured) return
      const supabase = requireSupabase()
      // 给会话恢复加超时保护：极端情况下浏览器存储/网络卡住也不应导致白屏
      const result = await Promise.race([
        supabase.auth.getSession(),
        new Promise<{ data: { session: null } }>((resolve) => {
          setTimeout(() => resolve({ data: { session: null } }), 5000)
        })
      ])
      if (result.data.session?.user) {
        try {
          const profile = await syncProfile(result.data.session.user)
          user.value = profile
          if (!localStorage.getItem(LOGIN_STARTED_AT_KEY)) {
            localStorage.setItem(LOGIN_STARTED_AT_KEY, String(Date.now()))
          }
        } catch (e) {
          // 资料异常时清理本地残留会话
          user.value = null
          // eslint-disable-next-line no-console
          console.warn('[restoreSession] 恢复会话失败:', e)
        }
      } else {
        user.value = null
      }
    }

    /** 订阅认证状态变化（登录/登出/Token 刷新） */
    function applySession(session: { user: AuthUser | null } | null): void {
      if (session?.user) {
        void syncProfile(session.user)
          .then(() => undefined)
          .catch((e) => {
            // eslint-disable-next-line no-console
            console.warn('[applySession] 资料获取失败:', e)
          })
      }
    }

    async function logout(): Promise<void> {
      clearUser()
      clearSessionTopTabs()
      if (isSupabaseConfigured) {
        try {
          const { error } = await requireSupabase().auth.signOut({ scope: 'local' })
          if (error) {
            // eslint-disable-next-line no-console
            console.warn('[logout] 清理本地登录会话失败:', error)
          }
        } catch (e) {
          // eslint-disable-next-line no-console
          console.warn('[logout] 清理本地登录会话失败:', e)
        }
      }
    }

    function clearUser(): void {
      authSyncVersion += 1
      loginCompletedAt = 0
      user.value = null
      localStorage.removeItem(LOGIN_STARTED_AT_KEY)
    }

    function wasAuthenticatedRecently(windowMs = 5000): boolean {
      return loginCompletedAt > 0 && Date.now() - loginCompletedAt < windowMs
    }

    /** 校验当前设备是否仍持有 Supabase 登录会话。 */
    async function hasLiveSession(waitMs = 1500): Promise<boolean> {
      if (!isSupabaseConfigured) return false
      const deadline = Date.now() + waitMs
      while (true) {
        try {
          const { data, error } = await requireSupabase().auth.getSession()
          if (!error && data.session?.user) return true
        } catch {
          // 短暂读取失败时继续等待，最终再判定为无效会话。
        }
        if (Date.now() >= deadline) return false
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }

    return {
      user,
      isAuthenticated,
      role,
      name,
      login,
      restoreSession,
      applySession,
      logout,
      clearUser,
      hasLiveSession,
      wasAuthenticatedRecently
    }
  }
)
