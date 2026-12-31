import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand
} from '@aws-sdk/client-s3'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LocalS3Client } from '../../server/localS3'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function createClient(): Promise<LocalS3Client> {
  const directory = await mkdtemp(path.join(tmpdir(), 'aipic-local-s3-'))
  directories.push(directory)
  return new LocalS3Client(directory)
}

describe('LocalS3Client', () => {
  it('读写对象并返回正确 MIME 类型', async () => {
    const client = await createClient()
    await client.send(new PutObjectCommand({
      Bucket: 'task-results',
      Key: 'results/task-1/image.jpg',
      Body: new Uint8Array([1, 2, 3])
    }))
    const object = await client.send(new GetObjectCommand({
      Bucket: 'task-results',
      Key: 'results/task-1/image.jpg'
    })) as { Body?: { transformToByteArray(): Promise<Uint8Array> }; ContentType?: string }
    expect(Array.from(await object.Body!.transformToByteArray())).toEqual([1, 2, 3])
    expect(object.ContentType).toBe('image/jpeg')
  })

  it('按目录前缀列出任务文件夹', async () => {
    const client = await createClient()
    await client.send(new PutObjectCommand({
      Bucket: 'task-results',
      Key: 'results/task-1/image.jpg',
      Body: new Uint8Array([1])
    }))
    const listed = await client.send(new ListObjectsV2Command({
      Bucket: 'task-results',
      Prefix: 'results/',
      Delimiter: '/'
    })) as { CommonPrefixes?: Array<{ Prefix: string }> }
    expect(listed.CommonPrefixes).toEqual([{ Prefix: 'results/task-1/' }])
  })

  it('文件前缀可读取队列标记，并支持删除', async () => {
    const client = await createClient()
    await client.send(new PutObjectCommand({
      Bucket: 'task-references',
      Key: 'queue/pending',
      Body: '1'
    }))
    const listed = await client.send(new ListObjectsV2Command({
      Bucket: 'task-references',
      Prefix: 'queue/pending',
      MaxKeys: 1
    })) as { Contents?: Array<{ Key: string }> }
    expect(listed.Contents?.map((item) => item.Key)).toEqual(['queue/pending'])

    await client.send(new DeleteObjectsCommand({
      Bucket: 'task-references',
      Delete: { Objects: [{ Key: 'queue/pending' }] }
    }))
    const after = await client.send(new ListObjectsV2Command({
      Bucket: 'task-references',
      Prefix: 'queue/pending',
      MaxKeys: 1
    })) as { Contents?: Array<{ Key: string }> }
    expect(after.Contents).toEqual([])
  })
})
