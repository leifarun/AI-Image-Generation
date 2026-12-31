import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const STORAGE_ROOT = process.env.IMAGE_STORAGE_DIR || ''

function safeBucket(bucket: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(bucket)) throw new Error('Invalid bucket name')
  return bucket
}

function safeRelativePath(key: string): string {
  const normalized = key.replace(/^\/+/, '').replace(/\\/g, '/')
  if (!normalized || normalized.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Invalid object path')
  }
  return normalized
}

function contentTypeFor(filePath: string): string {
  const extension = path.extname(filePath).toLowerCase()
  if (extension === '.png') return 'image/png'
  if (extension === '.webp') return 'image/webp'
  if (extension === '.gif') return 'image/gif'
  if (extension === '.json') return 'application/json'
  if (extension === '.txt') return 'text/plain; charset=utf-8'
  return 'image/jpeg'
}

export class LocalS3Client {
  constructor(private readonly root: string) {}

  private objectPath(bucket: string, key: string): string {
    const relative = safeRelativePath(key)
    const resolvedRoot = path.resolve(this.root)
    const resolved = path.resolve(resolvedRoot, safeBucket(bucket), relative)
    if (!resolved.startsWith(`${resolvedRoot}${path.sep}`)) throw new Error('Invalid object path')
    return resolved
  }

  async send(command: unknown): Promise<unknown> {
    if (command instanceof PutObjectCommand) {
      const input = command.input
      const bucket = String(input.Bucket || '')
      const key = String(input.Key || '')
      const destination = this.objectPath(bucket, key)
      await fs.mkdir(path.dirname(destination), { recursive: true })
      const temporary = `${destination}.${randomUUID()}.tmp`
      const body = input.Body
      const bytes =
        typeof body === 'string'
          ? Buffer.from(body)
          : body instanceof Uint8Array
            ? Buffer.from(body)
            : body instanceof ArrayBuffer
              ? Buffer.from(body)
              : Buffer.from(await new Response(body as BodyInit).arrayBuffer())
      await fs.writeFile(temporary, bytes)
      await fs.rename(temporary, destination)
      return {}
    }

    if (command instanceof GetObjectCommand) {
      const input = command.input
      const source = this.objectPath(String(input.Bucket || ''), String(input.Key || ''))
      const bytes = await fs.readFile(source)
      return {
        Body: {
          transformToByteArray: async () => new Uint8Array(bytes)
        },
        ContentType: contentTypeFor(source),
        ContentLength: bytes.byteLength
      }
    }

    if (command instanceof DeleteObjectsCommand) {
      const input = command.input
      const bucket = String(input.Bucket || '')
      const objects = input.Delete?.Objects || []
      await Promise.all(
        objects.map(async (object) => {
          if (!object.Key) return
          try {
            await fs.unlink(this.objectPath(bucket, object.Key))
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          }
        })
      )
      return { Deleted: objects.map((object) => ({ Key: object.Key })) }
    }

    if (command instanceof ListObjectsV2Command) {
      const input = command.input
      const bucket = safeBucket(String(input.Bucket || ''))
      const prefix = String(input.Prefix || '').replace(/^\/+/, '')
      const delimiter = input.Delimiter || ''
      const maxKeys = Number(input.MaxKeys || 1000)
      const bucketRoot = path.resolve(this.root, bucket)
      const start = prefix
        ? path.resolve(bucketRoot, ...prefix.replace(/\/$/, '').split('/').filter(Boolean))
        : bucketRoot
      if (!start.startsWith(`${path.resolve(this.root)}${path.sep}`)) {
        throw new Error('Invalid object prefix')
      }

      const contents: Array<{ Key: string; Size: number; LastModified: Date }> = []
      const commonPrefixes: Array<{ Prefix: string }> = []

      const toKey = (absolutePath: string) =>
        path.relative(bucketRoot, absolutePath).split(path.sep).join('/')

      if (delimiter === '/') {
        let entries: import('node:fs').Dirent[] = []
        const prefixDirectory = prefix.endsWith('/') ? start : path.dirname(start)
        try {
          entries = await fs.readdir(prefixDirectory, { withFileTypes: true })
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        const prefixName = prefix.endsWith('/') ? path.basename(start) : ''
        if (prefixName && prefixName !== bucketRoot) {
          // 当 prefix 指向某个具体目录时直接读取该目录，而不是它的父目录。
          entries = await fs.readdir(start, { withFileTypes: true }).catch(() => [])
        }
        for (const entry of entries.slice(0, maxKeys)) {
          const absolute = path.join(prefixName ? start : prefixDirectory, entry.name)
          const key = toKey(absolute)
          if (!key.startsWith(prefix)) continue
          if (entry.isDirectory()) {
            commonPrefixes.push({ Prefix: `${key}/` })
          } else if (entry.isFile()) {
            const stat = await fs.stat(absolute)
            contents.push({ Key: key, Size: stat.size, LastModified: stat.mtime })
          }
        }
        return { Contents: contents, CommonPrefixes: commonPrefixes, KeyCount: contents.length + commonPrefixes.length }
      }

      const walk = async (directory: string): Promise<void> => {
        if (contents.length >= maxKeys) return
        let entries: import('node:fs').Dirent[] = []
        try {
          entries = await fs.readdir(directory, { withFileTypes: true })
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
          throw error
        }
        for (const entry of entries) {
          if (contents.length >= maxKeys) return
          const absolute = path.join(directory, entry.name)
          if (entry.isDirectory()) {
            await walk(absolute)
          } else if (entry.isFile()) {
            const key = toKey(absolute)
            if (!key.startsWith(prefix)) continue
            const stat = await fs.stat(absolute)
            contents.push({ Key: key, Size: stat.size, LastModified: stat.mtime })
          }
        }
      }
      const prefixStat = await fs.stat(start).catch(() => null)
      if (prefixStat?.isFile()) {
        const key = toKey(start)
        if (key.startsWith(prefix) && contents.length < maxKeys) {
          contents.push({ Key: key, Size: prefixStat.size, LastModified: prefixStat.mtime })
        }
      } else if (prefixStat?.isDirectory()) {
        await walk(start)
      }
      return { Contents: contents, CommonPrefixes: [], KeyCount: contents.length }
    }

    throw new Error(`Unsupported storage command: ${(command as { constructor?: { name?: string } })?.constructor?.name || 'unknown'}`)
  }
}

export type StorageClient = Pick<S3Client, 'send'> | LocalS3Client

/** 自托管时使用本地目录；未配置 IMAGE_STORAGE_DIR 时继续使用 S3 兼容存储。 */
export function createStorageClient(): StorageClient {
  if (STORAGE_ROOT) return new LocalS3Client(STORAGE_ROOT)
  return new S3Client({
    forcePathStyle: true,
    requestHandler: undefined
  })
}

export function hasLocalStorage(): boolean {
  return Boolean(STORAGE_ROOT)
}
