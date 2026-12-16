import { createClient } from '@neon/neon-js/supabase'

const databaseUrl = import.meta.env.VITE_NEON_DATABASE_URL as string | undefined

/**
 * Neon 数据库 HTTPS 地址不包含密码或连接串参数，可安全用于浏览器。
 * 鉴权使用 Neon Managed Better Auth，Data API 使用短期 JWT。
 */
export const isNeonConfigured = Boolean(databaseUrl)

export const neonClient: ReturnType<typeof createClient> | null = isNeonConfigured
  ? createClient(databaseUrl as string, {
      auth: {
        // 登录前需要用匿名 JWT 调用登录 ID → 内部邮箱的安全 RPC。
        allowAnonymous: true
      }
    })
  : null

export function requireNeon() {
  if (!neonClient) {
    throw new Error('Neon 未配置：请在环境文件填写 VITE_NEON_DATABASE_URL')
  }
  return neonClient
}

// 兼容现有调用点，后续可逐步改为 Neon 命名。
export const isSupabaseConfigured = isNeonConfigured
export const supabase = neonClient
export const requireSupabase = requireNeon
