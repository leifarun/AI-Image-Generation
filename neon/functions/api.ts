import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { attachDatabasePool } from '@neon/functions'
import { parseTriggerDelivery } from '@neon/functions/triggers'
import { NodeHttpHandler } from '@smithy/node-http-handler'
import { Hono } from 'hono'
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

app.post('/storage/sign-download', async (c) => {
  try {
    await authenticate(c.req.raw)
    const body = await c.req.json<{ bucket?: string; paths?: unknown[]; expiresIn?: number }>()
    const bucket = body.bucket || ''
    if (!allowedBuckets.has(bucket)) return c.json({ error: '不允许访问该存储桶' }, 400)
    const paths = (body.paths || []).slice(0, 200).map(cleanPath)
    const expiresIn = Math.max(60, Math.min(Number(body.expiresIn || 3600), 7 * 24 * 3600))
    const urls = await Promise.all(paths.map((Key) => getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket: bucket, Key }),
      { expiresIn }
    )))
    return c.json({ urls })
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[storage/sign-download]', error)
    return c.json({ error: '生成图片地址失败' }, 500)
  }
})

app.get('/storage/download', async (c) => {
  try {
    await authenticate(c.req.raw)
    const bucket = c.req.query('bucket') || ''
    const path = cleanPath(c.req.query('path'))
    if (!allowedBuckets.has(bucket)) return c.json({ error: '不允许访问该存储桶' }, 400)
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: path }))
    if (!object.Body) return c.json({ error: '图片不存在' }, 404)
    const bytes = await object.Body.transformToByteArray()
    const body = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': object.ContentType || 'application/octet-stream',
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, no-store'
      }
    })
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[storage/download]', error)
    return c.json({ error: '图片下载失败' }, 500)
  }
})

app.post('/run', async (c) => {
  try {
    await authenticate(c.req.raw)
    const processed = await processQueue()
    return c.json({ ok: true, processed })
  } catch (error) {
    if (error instanceof Response) return error
    console.error('[run]', error)
    return c.json({ ok: false, error: String(error) }, 500)
  }
})

app.post('/trigger/process', async (c) => {
  const parsed = await parseTriggerDelivery(c.req.raw)
  if (!parsed.ok) return c.text(parsed.error, parsed.error === 'invalid_body' ? 400 : 401)
  try {
    const processed = await processQueue()
    return c.json({ ok: true, processed })
  } catch (error) {
    console.error('[trigger/process]', error)
    return c.json({ ok: false, error: String(error) }, 500)
  }
})

export default app
