import { createClient } from '@neon/neon-js/supabase'

const databaseUrl = import.meta.env.VITE_NEON_DATABASE_URL as string | undefined
const selfhostBaseUrl = ((import.meta.env.VITE_SELFHOST_BASE_URL as string | undefined) || '')
  .replace(/\/+$/, '')

/**
 * 自托管模式通过 PostgREST + Better Auth 访问 PostgreSQL；
 * 未配置 VITE_SELFHOST_BASE_URL 时继续兼容原 Neon 地址。
 */
export const isSelfhostMode = Boolean(selfhostBaseUrl)
export const isNeonConfigured = isSelfhostMode || Boolean(databaseUrl)

export const neonClient = (
  isSelfhostMode
    ? createClient({
        auth: {
          url: `${selfhostBaseUrl}/auth`,
          // 登录前需要通过匿名 JWT 调用登录 ID → 内部邮箱的 RPC。
          allowAnonymous: true
        },
        dataApi: {
          url: `${selfhostBaseUrl}/rest/v1`
        }
      })
    : isNeonConfigured
      ? createClient(databaseUrl as string, {
          auth: {
            // 登录前需要用匿名 JWT 调用登录 ID → 内部邮箱的安全 RPC。
            allowAnonymous: true
          }
        })
      : null
) as ReturnType<typeof createClient> | null

export function requireNeon() {
  if (!neonClient) {
    throw new Error('数据库客户端未配置：请填写 VITE_SELFHOST_BASE_URL 或 VITE_NEON_DATABASE_URL')
  }
  return neonClient
}

// 兼容现有调用点，后续可逐步改为 Neon 命名。
export const isSupabaseConfigured = isNeonConfigured
export const supabase = neonClient
export const requireSupabase = requireNeon
