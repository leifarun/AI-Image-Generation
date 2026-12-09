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
  }

  function applyTabTitle(pageTitle?: string): void {
    document.title = pageTitle ? `${pageTitle} - ${siteTabTitle.value}` : siteTabTitle.value
  }

  return {
    publicSettings,
    siteName,
    siteTabTitle,
    siteLogoText,
    siteLogoUrl,
    reloginTimeoutHours,
    loadPublicSettings,
    applyTabTitle
  }
})
