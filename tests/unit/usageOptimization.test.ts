import { describe, expect, it } from 'vitest'
import { ExpiringUrlCache, type UrlCacheStorage } from '@/utils/expiringUrlCache'
import { getResultOriginalPath, getResultThumbnailPath } from '@/utils/taskImage'

class MemoryStorage implements UrlCacheStorage {
  private values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }
}

describe('图片用量优化', () => {
  it('缩略格只返回 thumbnail_path，缺少缩略图时不回退原图', () => {
    expect(
      getResultThumbnailPath({
        image_path: 'results/original.jpg',
        thumbnail_path: 'results/original-thumb.jpg'
      })
    ).toBe('results/original-thumb.jpg')
    expect(getResultThumbnailPath({ image_path: 'results/original.jpg' })).toBeNull()
    expect(getResultOriginalPath({ image_path: 'results/original.jpg' })).toBe(
      'results/original.jpg'
    )
  })

  it('签名地址缓存可跨页面刷新复用并按用户隔离', () => {
    const storage = new MemoryStorage()
    const firstPage = new ExpiringUrlCache('test-cache', () => 1_000)
    firstPage.activate('user-a', storage)
    firstPage.set('results/a-thumb.jpg', 'https://signed/a-thumb.jpg', 10_000)

    const refreshedPage = new ExpiringUrlCache('test-cache', () => 1_000)
    refreshedPage.activate('user-a', storage)
    expect(refreshedPage.get('results/a-thumb.jpg')).toBe(
      'https://signed/a-thumb.jpg'
    )

    refreshedPage.activate('user-b', storage)
    expect(refreshedPage.get('results/a-thumb.jpg')).toBeNull()
  })

  it('签名地址过期后自动移除', () => {
    let now = 1_000
    const storage = new MemoryStorage()
    const cache = new ExpiringUrlCache('test-cache', () => now)
    cache.activate('user-a', storage)
    cache.set('results/a-thumb.jpg', 'https://signed/a-thumb.jpg', 2_000)

    now = 2_001
    expect(cache.get('results/a-thumb.jpg')).toBeNull()
    expect(storage.getItem('test-cache:user-a')).toBeNull()
  })
})
