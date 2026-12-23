import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { attachDatabasePool } from '@neon/functions'
import { parseTriggerDelivery } from '@neon/functions/triggers'
import { NodeHttpHandler } from '@smithy/node-http-handler'
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { HttpsProxyAgent } from 'https-proxy-agent'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { Pool } from 'pg'
import { processQueue } from './worker'

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
  ssl: { rejectUnauthorized: false }
})
attachDatabasePool(pool)

const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy
const proxyAgent = proxyUrl ? new HttpsProxyAgent(proxyUrl) : undefined
const s3 = new S3Client({
  forcePathStyle: true,
  requestHandler: proxyAgent
    ? new NodeHttpHandler({ httpAgent: proxyAgent, httpsAgent: proxyAgent })
    : undefined
})
const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL || ''))
const issuer = new URL(process.env.NEON_AUTH_BASE_URL || '').origin
const allowedBuckets = new Set(['task-results', 'task-references'])
const app = new Hono()

app.use('*', cors({
  origin: [
    'https://leifarun.github.io',
    'http://localhost:4173',
    'http://localhost:5173',
    'http://127.0.0.1:5173'
  ],
  allowHeaders: ['Authorization', 'Content-Type'],
  allowMethods: ['GET', 'POST', 'PUT', 'OPTIONS']
}))

app.get('/', (c) => c.json({ ok: true, service: 'neon-api' }))
app.get('/health', (c) => c.json({ ok: true, service: 'neon-api' }))

async function authenticate(request: Request): Promise<{ userId: string; profileId: string }> {
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim()
  if (!token) throw new Response('Unauthorized', { status: 401 })
  const verified = await jwtVerify(token, jwks, { issuer }).catch(() => null)
  const userId = typeof verified?.payload.sub === 'string' ? verified.payload.sub : ''
  if (!userId) throw new Response('Unauthorized', { status: 401 })
  const profile = await pool.query(
    `select id from public.profiles
      where auth_user_id = $1 and status = 'active'
      limit 1`,
    [userId]
  )
  if (!profile.rows[0]) throw new Response('Forbidden', { status: 403 })
  return { userId, profileId: profile.rows[0].id }
}

async function consumeTicket(ticket: string, purpose: 'sign' | 'download' | 'task_zip') {
  if (!/^[0-9a-f-]{36}$/i.test(ticket)) throw new Response('Invalid ticket', { status: 401 })
  const result = await pool.query(
    `update public.storage_access_tickets
        set used_at = now()
      where ticket = $1 and purpose = $2 and used_at is null and expires_at > now()
      returning bucket, paths, task_id`,
    [ticket, purpose]
  )
  if (!result.rows[0]) throw new Response('Ticket expired', { status: 401 })
  return result.rows[0] as {
    bucket: string | null
    paths: unknown[] | null
    task_id: string | null
  }
}

async function consumeWakeTicket(ticket: string): Promise<string> {
  if (!/^[0-9a-f-]{36}$/i.test(ticket)) throw new Response('Invalid ticket', { status: 401 })
  const result = await pool.query(
    `update public.storage_access_tickets
        set used_at = now()
      where ticket = $1
        and purpose = 'wake'
        and used_at is null
        and expires_at > now()
      returning auth_user_id`,
    [ticket]
  )
  if (!result.rows[0]) throw new Response('Ticket expired', { status: 401 })
  return String(result.rows[0].auth_user_id)
}

function cleanPath(value: unknown): string {
  const path = String(value || '').replace(/^\/+/, '')
  if (!path || path.includes('..') || path.includes('\\')) {
    throw new Response('Invalid object path', { status: 400 })
  }
  return path
}

app.put('/storage/upload', async (c) => {
  try {
    const caller = await authenticate(c.req.raw)
    const bucket = c.req.query('bucket') || ''
    const path = cleanPath(c.req.query('path'))
    if (bucket !== 'task-references' || !path.startsWith(`${caller.userId}/`)) {
      return c.json({ error: '无权上传到该位置' }, 403)
    }
    const bytes = new Uint8Array(await c.req.raw.arrayBuffer())
    if (!bytes.length || bytes.byteLength > 25 * 1024 * 1024) {
      return c.json({ error: '图片大小必须在 25MB 以内' }, 400)
    }
    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: path,
      Body: bytes,
      ContentType: c.req.header('Content-Type') || 'application/octet-stream',
      CacheControl: 'private, max-age=31536000'
    }))
    return c.json({ ok: true, path })
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[storage/upload]', error)
    return c.json({ error: '图片上传失败' }, 500)
  }
})

async function signDownloads(c: Context) {
  try {
    const access = await consumeTicket(c.req.query('ticket') || '', 'sign')
    const bucket = access.bucket || ''
    if (!allowedBuckets.has(bucket)) return c.json({ error: '不允许访问该存储桶' }, 400)
    const paths = (access.paths || []).slice(0, 200).map(cleanPath)
    const expiresIn = 3600
    const urls = await Promise.all(paths.map((Key) => getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket: bucket, Key }),
      { expiresIn }
    )))
    const callback = c.req.method === 'GET' ? c.req.query('callback') : ''
    if (callback) {
      if (!/^[A-Za-z_$][\w$]*$/.test(callback)) return c.text('invalid callback', 400)
      return c.body(`${callback}(${JSON.stringify({ urls })})`, 200, {
        'Content-Type': 'application/javascript; charset=utf-8'
      })
    }
    return c.json({ urls })
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[storage/sign-download]', error)
    return c.json({ error: '生成图片地址失败' }, 500)
  }
}

app.get('/storage/sign-download', signDownloads)

async function runWorker(c: Context) {
  try {
    if (c.req.method === 'GET') {
      await consumeWakeTicket(c.req.query('ticket') || '')
    } else {
      await authenticate(c.req.raw)
    }
    // 一次性票据/登录态已证明这是用户主动唤醒；服务端负责补队列标记，避免浏览器预检。
    const processed = await processQueue({ force: true })
    return c.json({ ok: true, processed })
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[run]', error)
    return c.json({ ok: false, error: String(error) }, 500)
  }
}

app.get('/run', runWorker)
app.post('/run', runWorker)

app.post('/trigger/process', async (c) => {
  const parsed = await parseTriggerDelivery(c.req.raw)
  if (!parsed.ok) return c.text(parsed.error, parsed.error === 'invalid_body' ? 400 : 401)
  try {
    // 每小时兜底即使缺少标记也做一次轻量自愈检查，避免唤醒异常导致任务永久滞留。
    const processed = await processQueue({ scanWithoutMarker: true })
    return c.json({ ok: true, processed })
  } catch (error) {
    console.error('[trigger/process]', error)
    return c.json({ ok: false, error: String(error) }, 500)
  }
})

export default app
