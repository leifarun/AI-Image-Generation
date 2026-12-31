import {
  GetObjectCommand,
  ListObjectsV2Command,
  S3Client
} from '@aws-sdk/client-s3'
import { NodeHttpHandler } from '@smithy/node-http-handler'
import { HttpsProxyAgent } from 'https-proxy-agent'
import { promises as fs } from 'node:fs'
import path from 'node:path'

const root = process.env.IMAGE_STORAGE_DIR || '/data/images'
const endpoint = process.env.AWS_ENDPOINT_URL_S3 || process.env.NEON_OBJECT_STORAGE_ENDPOINT || ''
const accessKeyId = process.env.AWS_ACCESS_KEY_ID || ''
const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY || ''
const region = process.env.AWS_REGION || 'ap-southeast-1'
const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy || ''
const concurrency = Math.max(1, Number(process.env.STORAGE_COPY_CONCURRENCY || 8))

if (!endpoint || !accessKeyId || !secretAccessKey) {
  console.error('缺少 Neon Object Storage 凭据：AWS_ENDPOINT_URL_S3 / AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY')
  process.exit(1)
}

const s3 = new S3Client({
  region,
  endpoint,
  forcePathStyle: true,
  requestHandler: proxyUrl
    ? new NodeHttpHandler({
        httpAgent: new HttpsProxyAgent(proxyUrl),
        httpsAgent: new HttpsProxyAgent(proxyUrl)
      })
    : undefined,
  credentials: { accessKeyId, secretAccessKey }
})

let copied = 0
let skipped = 0
let bytes = 0

for (const bucket of ['task-results', 'task-references']) {
  let token
  const objects = []
  do {
    const listed = await s3.send(new ListObjectsV2Command({
      Bucket: bucket,
      ContinuationToken: token,
      MaxKeys: 1000
    }))
    objects.push(...(listed.Contents || []))
    token = listed.IsTruncated ? listed.NextContinuationToken : undefined
  } while (token)

  let nextIndex = 0
  let processed = 0
  const copyOne = async (item, index) => {
    const key = item.Key || ''
    if (!key || key.endsWith('/')) {
      skipped++
      return
    }
    // 队列标记是 Neon 调度器的内部状态，不迁入自托管目录，避免误触发新 Worker。
    if (bucket === 'task-references' && key === 'queue/pending') {
      skipped++
      return
    }
    const safeParts = key.split('/')
    if (safeParts.some((part) => !part || part === '.' || part === '..')) {
      console.warn(`跳过非法路径：${bucket}/${key}`)
      skipped++
      return
    }
    const destination = path.resolve(root, bucket, ...safeParts)
    const existing = await fs.stat(destination).catch(() => null)
    if (existing?.isFile() && typeof item.Size === 'number' && existing.size === item.Size) {
      copied++
      bytes += existing.size
      skipped++
      return
    }
    await fs.mkdir(path.dirname(destination), { recursive: true })
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    if (!object.Body) {
      console.warn(`跳过空对象：${bucket}/${key}`)
      skipped++
      return
    }
    const data = Buffer.from(await object.Body.transformToByteArray())
    const temporary = `${destination}.${process.pid}.${index}.tmp`
    await fs.writeFile(temporary, data)
    await fs.rename(temporary, destination)
    copied++
    bytes += data.byteLength
  }

  const worker = async () => {
    while (true) {
      const index = nextIndex++
      if (index >= objects.length) return
      await copyOne(objects[index], index)
      processed++
      if (processed % 100 === 0 || processed === objects.length) {
        console.log(`[${bucket}] ${processed}/${objects.length}，累计 ${(bytes / 1024 / 1024).toFixed(1)} MB`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, objects.length) }, () => worker()))
}

console.log(`对象迁移完成：${copied} 个对象，${(bytes / 1024 / 1024).toFixed(2)} MB，跳过 ${skipped} 项`)
