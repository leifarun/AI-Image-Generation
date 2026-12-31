import { betterAuth } from 'better-auth'
import { admin, jwt } from 'better-auth/plugins'
import { PostgresDialect } from 'kysely'
import { Pool } from 'pg'

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`缺少服务端环境变量：${name}`)
  return value
}

function normalizeOrigin(value: string): string {
  const url = new URL(value)
  return url.origin
}

const databaseUrl = requiredEnv('DATABASE_URL')
const publicBaseUrl = normalizeOrigin(requiredEnv('PUBLIC_BASE_URL'))
const authSchema = (process.env.BETTER_AUTH_DB_SCHEMA || 'neon_auth').trim()
if (!/^[a-z_][a-z0-9_]*$/i.test(authSchema)) throw new Error('BETTER_AUTH_DB_SCHEMA 非法')

const trustedOrigins = new Set<string>([
  'https://leifarun.github.io',
  'http://localhost:4173',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  publicBaseUrl
])
for (const value of (process.env.TRUSTED_ORIGINS || '').split(',')) {
  const trimmed = value.trim()
  if (trimmed) trustedOrigins.add(normalizeOrigin(trimmed))
}

export const authPool = new Pool({
  connectionString: databaseUrl,
  max: Number(process.env.AUTH_DB_POOL_MAX || 4),
  options: `-c search_path=${authSchema},public`
})

export const authSchemaName = authSchema

export const auth = betterAuth({
  database: new PostgresDialect({ pool: authPool }),
  secret: requiredEnv('BETTER_AUTH_SECRET'),
  baseURL: publicBaseUrl,
  basePath: '/auth',
  trustedOrigins: [...trustedOrigins],
  emailAndPassword: {
    enabled: true,
    disableSignUp: process.env.ALLOW_PUBLIC_SIGNUP !== 'true'
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24
  },
  advanced: {
    useSecureCookies: publicBaseUrl.startsWith('https://'),
    cookiePrefix: 'ai-image',
    database: {
      generateId: 'uuid'
    },
    ipAddress: {
      ipAddressHeaders: ['x-forwarded-for'],
      trustedProxies: ['127.0.0.1', '::1']
    },
    defaultCookieAttributes: {
      sameSite: publicBaseUrl.startsWith('https://') ? 'none' : 'lax',
      secure: publicBaseUrl.startsWith('https://'),
      httpOnly: true,
      path: '/'
    }
  },
  plugins: [
    admin({
      defaultRole: 'user',
      adminRoles: ['admin']
    }),
    jwt({
      jwt: {
        issuer: publicBaseUrl,
        audience: publicBaseUrl,
        expirationTime: '12h',
        definePayload: ({ user }) => ({
          role: 'authenticated',
          email: user.email,
          name: user.name
        })
      }
    })
  ]
})

export function authBaseUrl(): string {
  return `${publicBaseUrl}/auth`
}
