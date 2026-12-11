export const TOP_TAB_SESSION_KEY = 'app-top-tabs-session'
export const TOP_TAB_LOCKED_KEY = 'app-locked-tabs'
export const TOP_TAB_LEGACY_KEY = 'app-top-tabs'

/** 退出登录时只清理当前会话页签，锁定页签继续保存在 localStorage。 */
export function clearSessionTopTabs(): void {
  sessionStorage.removeItem(TOP_TAB_SESSION_KEY)
  localStorage.removeItem(TOP_TAB_LEGACY_KEY)
}
