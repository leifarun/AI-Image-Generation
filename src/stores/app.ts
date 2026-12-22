import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchPublicAppSettings, type PublicAppSettings } from '@/api/settings'

export const DEFAULT_PUBLIC_APP_SETTINGS: PublicAppSettings = {
  site_name: 'AI 图片工场',
  site_logo_url: '',
  relogin_timeout_hours: 12
}

const PUBLIC_APP_SETTINGS_CACHE_KEY = 'app-public-settings-v1'
const PUBLIC_APP_SETTINGS_CACHE_AT_KEY = 'app-public-settings-v1-at'
const PUBLIC_SETTINGS_CACHE_TTL_MS = 6 * 60 * 60 * 1000

export const useAppStore = defineStore('app', () => {
  const publicSettings = ref<PublicAppSettings>(
    readCachedPublicSettings() ?? { ...DEFAULT_PUBLIC_APP_SETTINGS }
  )
  const siteName = computed(() => publicSettings.value.site_name || DEFAULT_PUBLIC_APP_SETTINGS.site_name)
  const siteTabTitle = computed(() => siteName.value)
  const siteLogoText = computed(() => siteName.value.trim().slice(0, 2) || 'AI')
  const siteLogoUrl = computed(() => publicSettings.value.site_logo_url?.trim() ?? '')
  const reloginTimeoutHours = computed(
    () => Number(publicSettings.value.relogin_timeout_hours || DEFAULT_PUBLIC_APP_SETTINGS.relogin_timeout_hours)
  )

  async function loadPublicSettings(force = false): Promise<void> {
    const cached = readCachedPublicSettings()
    const cachedAt = Number(localStorage.getItem(PUBLIC_APP_SETTINGS_CACHE_AT_KEY) || 0)
    if (!force && cached && cachedAt > 0 && Date.now() - cachedAt < PUBLIC_SETTINGS_CACHE_TTL_MS) {
      publicSettings.value = cached
      applyTabTitle()
      applyFavicon()
      return
    }
    try {
      const settings = await fetchPublicAppSettings()
      publicSettings.value = settings
      writeCachedPublicSettings(settings)
    } catch {
      // 网络暂时失败时保留上次成功加载的品牌配置，避免 Logo 和名称回退闪烁。
    }
    applyTabTitle()
    applyFavicon()
  }

  function applyTabTitle(pageTitle?: string): void {
    document.title = pageTitle ? `${pageTitle} - ${siteTabTitle.value}` : siteTabTitle.value
  }

  function applyFavicon(): void {
    let link = document.querySelector<HTMLLinkElement>('#app-favicon')
    if (!link) {
      link = document.createElement('link')
      link.id = 'app-favicon'
      link.rel = 'icon'
      document.head.appendChild(link)
    }

    if (siteLogoUrl.value) {
      link.removeAttribute('type')
      link.href = new URL(siteLogoUrl.value, window.location.href).href
      return
    }

    const text = siteLogoText.value.trim().slice(0, 2) || 'AI'
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop stop-color="#0B55C4"/><stop offset="1" stop-color="#12A3AA"/>
      </linearGradient></defs>
      <rect width="64" height="64" rx="15" fill="url(#g)"/>
      <text x="32" y="41" text-anchor="middle" fill="#fff"
        font-family="Arial, sans-serif" font-size="${text.length > 1 ? 23 : 29}"
        font-weight="700">${escapeXml(text)}</text>
    </svg>`
    link.type = 'image/svg+xml'
    link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`
  }

  return {
    publicSettings,
    siteName,
    siteTabTitle,
    siteLogoText,
    siteLogoUrl,
    reloginTimeoutHours,
    loadPublicSettings,
    applyTabTitle,
    applyFavicon
  }
})

function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (character) => {
    const entities: Record<string, string> = {
      '<': '&lt;',
      '>': '&gt;',
      '&': '&amp;',
      '"': '&quot;',
      "'": '&apos;'
    }
    return entities[character] ?? character
  })
}

function readCachedPublicSettings(): PublicAppSettings | null {
  try {
    const raw = localStorage.getItem(PUBLIC_APP_SETTINGS_CACHE_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<PublicAppSettings>
    if (typeof value.site_name !== 'string' || !value.site_name.trim()) return null
    return {
      site_name: value.site_name.trim(),
      site_logo_url: typeof value.site_logo_url === 'string' ? value.site_logo_url.trim() : '',
      relogin_timeout_hours:
        typeof value.relogin_timeout_hours === 'number' && value.relogin_timeout_hours > 0
          ? value.relogin_timeout_hours
          : DEFAULT_PUBLIC_APP_SETTINGS.relogin_timeout_hours
    }
  } catch {
    return null
  }
}

function writeCachedPublicSettings(settings: PublicAppSettings): void {
  try {
    localStorage.setItem(PUBLIC_APP_SETTINGS_CACHE_KEY, JSON.stringify(settings))
    localStorage.setItem(PUBLIC_APP_SETTINGS_CACHE_AT_KEY, String(Date.now()))
  } catch {
    // 隐私模式或配额不足时忽略缓存，不影响线上配置。
  }
}
