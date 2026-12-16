export interface UrlCacheStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

interface CachedUrl {
  url: string
  expiresAt: number
}

/**
 * 带过期时间的签名地址缓存。
 * 同一标签页会话内写入 sessionStorage，刷新页面后可继续复用原签名地址，
 * 避免重新生成带新 token 的 URL 而绕过浏览器图片缓存。
 */
export class ExpiringUrlCache {
  private entries = new Map<string, CachedUrl>()
  private storage: UrlCacheStorage | null = null
  private storageKey = ''

  constructor(
    private readonly namespace: string,
    private readonly now: () => number = Date.now
  ) {}

  activate(scope: string, storage: UrlCacheStorage | null): void {
    const storageKey = `${this.namespace}:${scope || 'anonymous'}`
    if (storageKey === this.storageKey && storage === this.storage) return

    this.storageKey = storageKey
    this.storage = storage
    this.entries.clear()
    if (!storage) return

    try {
      const raw = storage.getItem(storageKey)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) return
      const current = this.now()
      for (const item of parsed) {
        if (!Array.isArray(item) || item.length !== 2) continue
        const [path, value] = item
        if (typeof path !== 'string' || !value || typeof value !== 'object') continue
        const url = (value as { url?: unknown }).url
        const expiresAt = (value as { expiresAt?: unknown }).expiresAt
        if (typeof url !== 'string' || typeof expiresAt !== 'number' || expiresAt <= current) {
          continue
        }
        this.entries.set(path, { url, expiresAt })
      }
      this.persist()
    } catch {
      this.entries.clear()
    }
  }

  get(path: string): string | null {
    const cached = this.entries.get(path)
    if (!cached) return null
    if (cached.expiresAt <= this.now()) {
      this.entries.delete(path)
      this.persist()
      return null
    }
    return cached.url
  }

  set(path: string, url: string, expiresAt: number): void {
    this.entries.set(path, { url, expiresAt })
    this.persist()
  }

  private persist(): void {
    if (!this.storage || !this.storageKey) return
    try {
      if (!this.entries.size) {
        this.storage.removeItem(this.storageKey)
        return
      }
      this.storage.setItem(this.storageKey, JSON.stringify([...this.entries.entries()]))
    } catch {
      // 隐私模式或存储空间不足时继续使用内存缓存，不影响图片加载。
    }
  }
}
