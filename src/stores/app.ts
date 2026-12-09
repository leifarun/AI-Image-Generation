import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchPublicAppSettings, type PublicAppSettings } from '@/api/settings'

export const DEFAULT_PUBLIC_APP_SETTINGS: PublicAppSettings = {
  site_name: 'AI 图片工场',
  site_tab_title: 'AI 图片工场',
  site_logo_url: '',
  site_logo_text: 'AI',
  relogin_timeout_hours: 12
}

export const useAppStore = defineStore('app', () => {
  const publicSettings = ref<PublicAppSettings>({ ...DEFAULT_PUBLIC_APP_SETTINGS })
  const siteName = computed(() => publicSettings.value.site_name || DEFAULT_PUBLIC_APP_SETTINGS.site_name)
  const siteTabTitle = computed(
    () => publicSettings.value.site_tab_title || publicSettings.value.site_name || DEFAULT_PUBLIC_APP_SETTINGS.site_tab_title
  )
  const siteLogoText = computed(
    () => publicSettings.value.site_logo_text || DEFAULT_PUBLIC_APP_SETTINGS.site_logo_text
  )
  const siteLogoUrl = computed(() => publicSettings.value.site_logo_url?.trim() ?? '')
  const reloginTimeoutHours = computed(
    () => Number(publicSettings.value.relogin_timeout_hours || DEFAULT_PUBLIC_APP_SETTINGS.relogin_timeout_hours)
  )

  async function loadPublicSettings(): Promise<void> {
    try {
      publicSettings.value = await fetchPublicAppSettings()
    } catch {
      publicSettings.value = { ...DEFAULT_PUBLIC_APP_SETTINGS }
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
