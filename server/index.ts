import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { auth } from './auth'
import neonApi from '../neon/functions/api'
import { processQueue } from '../neon/functions/worker'

const port = Number(process.env.PORT || 3000)

const authOrigins = [
  'https://leifarun.github.io',
  'http://localhost:4173',
  'http://localhost:5173',
  'http://127.0.0.1:5173'
]
for (const value of (process.env.TRUSTED_ORIGINS || '').split(',')) {
  const trimmed = value.trim().replace(/\/+$/, '')
  if (trimmed && !authOrigins.includes(trimmed)) authOrigins.push(trimmed)
}

const app = new Hono()
app.use('/auth/*', cors({
  origin: authOrigins,
  credentials: true,
  allowHeaders: [
    'Authorization',
    'Content-Type',
    'Accept',
    'X-Client-Info',
    'X-Force-Fetch',
    'X-Neon-Client-Info'
  ],
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
}))
app.get('/auth/token/anonymous', async (c) => {
  try {
    const now = Math.floor(Date.now() / 1000)
    const signed = await auth.api.signJWT({
      body: {
        payload: {
          role: 'anonymous',
          iat: now
        }
      }
    })
    const payload = JSON.parse(Buffer.from(signed.token.split('.')[1], 'base64url').toString('utf8')) as {
      exp?: number
    }
    return c.json({
      token: signed.token,
      expires_at: typeof payload.exp === 'number' ? payload.exp : now + 900
    })
  } catch (error) {
    console.error('[auth] anonymous token failed:', error)
    return c.json({ error: 'anonymous token unavailable' }, 500)
  }
})
app.on(['GET', 'POST'], '/auth/*', (c) => auth.handler(c.req.raw))
app.route('/', neonApi)

async function publishJwks(): Promise<void> {
  const target = process.env.AUTH_JWKS_SHARED_PATH
  if (!target) return
  let lastError: unknown = null
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/auth/jwks`)
      if (!response.ok) throw new Error(`JWKS HTTP ${response.status}`)
      const jwks = await response.json() as { keys?: unknown[] }
      if (!jwks.keys?.length) throw new Error('JWKS 暂无密钥')
      await fs.mkdir(path.dirname(target), { recursive: true })
      const temporary = `${target}.${process.pid}.tmp`
      await fs.writeFile(temporary, JSON.stringify(jwks))
      await fs.rename(temporary, target)
      console.log(`[auth] JWKS 已写入 ${target}`)
      return
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
  console.error('[auth] JWKS 发布失败:', lastError)
}

const server = serve({
  fetch: app.fetch,
  hostname: '0.0.0.0',
  port
}, () => {
  console.log(`[server] listening on ${port}`)
  void publishJwks()
})

const workerEnabled = process.env.WORKER_ENABLED !== 'false'
const workerPollMs = Math.max(1000, Number(process.env.WORKER_POLL_MS || 10000))
const pollTimer = workerEnabled
  ? setInterval(() => {
      void processQueue().catch((error) => console.error('[worker-poll]', error))
    }, workerPollMs)
  : null

const selfHealTimer = workerEnabled
  ? setInterval(() => {
      void processQueue({ scanWithoutMarker: true }).catch((error) => console.error('[worker-self-heal]', error))
    }, 120000)
  : null

if (workerEnabled) {
  // 启动后立即做一次自愈检查，避免重启期间遗留的 queued 任务一直等待。
  setTimeout(() => {
    void processQueue({ scanWithoutMarker: true }).catch((error) => console.error('[worker-startup]', error))
  }, 3000)
}

function shutdown(): void {
  if (pollTimer) clearInterval(pollTimer)
  if (selfHealTimer) clearInterval(selfHealTimer)
  server.close(() => process.exit(0))
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
