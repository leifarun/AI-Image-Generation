<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  Bell,
  Close,
  Collection,
  MagicStick,
  Monitor,
  Plus,
  QuestionFilled,
  Setting,
  SwitchButton,
  User,
  UserFilled
} from '@element-plus/icons-vue'
import { NAV_TITLES } from '@/constants/navigation'
import SiteLogo from '@/components/SiteLogo.vue'
import { useAppStore } from '@/stores/app'
import { useUserStore } from '@/stores/user'

interface MenuItem {
  key: string
  title: string
  path?: string
  disabled?: boolean
}

interface MenuGroup {
  title?: string
  children: MenuItem[]
}

interface RailEntry {
  key: string
  title: string
  path?: string
  icon: Component
  adminOnly?: boolean
  disabled?: boolean
  groups?: MenuGroup[]
}

interface TopTab {
  routeKey: string
  path: string
  title: string
  closable: boolean
}

const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const userStore = useUserStore()

const railDefinitions: RailEntry[] = [
  {
    key: 'global-patrol',
    title: NAV_TITLES.globalPatrol,
    icon: Monitor,
    disabled: true
  },
  {
    key: 'tasks',
    title: '生成任务',
    icon: MagicStick,
    groups: [
      {
        children: [
          { key: 'products', title: NAV_TITLES.productManagement, path: '/products' },
          { key: 'task-image', title: NAV_TITLES.imageGeneration, path: '/tasks' },
          { key: 'task-aplus', title: NAV_TITLES.aplusGeneration, disabled: true },
          { key: 'task-video', title: NAV_TITLES.videoGeneration, disabled: true }
        ]
      }
    ]
  },
  {
    key: 'sop-templates',
    title: '指令模板',
    icon: Collection,
    adminOnly: true,
    groups: [
      {
        title: '模板',
        children: [
          { key: 'sop-image', title: NAV_TITLES.imageTemplates, path: '/sop-templates' },
          { key: 'sop-aplus', title: 'A+指令模板', disabled: true },
          { key: 'sop-video', title: '视频指令模板', disabled: true }
        ]
      }
    ]
  },
  {
    key: 'staff',
    title: NAV_TITLES.staffAccounts,
    path: '/settings/staff',
    icon: User,
    adminOnly: true
  },
  {
    key: 'settings',
    title: '配置参数',
    icon: Setting,
    adminOnly: true,
    groups: [
      {
        title: '设置',
        children: [
          { key: 'setting-image', title: NAV_TITLES.imageSettings, path: '/settings/general' },
          { key: 'setting-aplus', title: 'A+配置', disabled: true },
          { key: 'setting-video', title: '视频配置', disabled: true }
        ]
      }
    ]
  },
  {
    key: 'system',
    title: NAV_TITLES.systemSettings,
    path: '/settings/system',
    icon: Setting,
    adminOnly: true
  }
]

function railKeyForPath(path: string): string {
  if (path === '/') return 'global-patrol'
  if (path.startsWith('/products') || path.startsWith('/tasks')) return 'tasks'
  if (path.startsWith('/sop-templates')) return 'sop-templates'
  if (path.startsWith('/settings/staff')) return 'staff'
  if (path.startsWith('/settings/system')) return 'system'
  if (path.startsWith('/settings')) return 'settings'
  return 'tasks'
}

const rails = computed(() =>
  userStore.role === 'admin'
    ? railDefinitions
    : railDefinitions.filter((item) => !item.adminOnly)
)
const bottomRailKeys = new Set(['settings', 'system'])
const mainRails = computed(() => rails.value.filter((item) => !bottomRailKeys.has(item.key)))
const bottomRails = computed(() => rails.value.filter((item) => bottomRailKeys.has(item.key)))
const activeRailKey = ref(railKeyForPath(route.path))
const isSubmenuOpen = ref(false)
const activeRail = computed(() => rails.value.find((item) => item.key === activeRailKey.value))
const activeGroups = computed(() => activeRail.value?.groups ?? [])

watch(
  () => route.path,
  (path) => {
    activeRailKey.value = railKeyForPath(path)
    isSubmenuOpen.value = false
  }
)

const HOME_TAB_PATH = '/'
const homeTab = computed<TopTab>(() => ({
  routeKey: 'home',
  path: HOME_TAB_PATH,
  title: appStore.siteName,
  closable: false
}))

function loadTopTabs(): TopTab[] {
  try {
    const stored = JSON.parse(localStorage.getItem('app-top-tabs') ?? '[]')
    if (!Array.isArray(stored)) return [homeTab.value]
    const tabs = stored.filter(
      (tab): tab is Omit<TopTab, 'routeKey'> =>
        Boolean(tab && typeof tab.path === 'string' && typeof tab.title === 'string')
    ).map((tab) => {
      const resolved = router.resolve(tab.path)
      const title = resolved.meta.title
      return {
        ...tab,
        routeKey: String(resolved.name ?? tab.path),
        title: typeof title === 'string' ? title : tab.title
      }
    })
    const deduped: TopTab[] = []
    for (const tab of tabs) {
      if (tab.path === HOME_TAB_PATH) continue
      const duplicateIndex = deduped.findIndex((item) => item.routeKey === tab.routeKey)
      if (duplicateIndex >= 0) {
        deduped.splice(duplicateIndex, 1, tab)
      } else {
        deduped.push(tab)
      }
    }
    return [homeTab.value, ...deduped]
  } catch {
    return [homeTab.value]
  }
}

const topTabs = ref<TopTab[]>(loadTopTabs())
watch(
  () => appStore.siteName,
  (siteName) => {
    const home = topTabs.value.find((tab) => tab.routeKey === 'home')
    if (home) home.title = siteName
  },
  { immediate: true }
)

function addCurrentTab() {
  const title = route.meta.title as string | undefined
  if (!title || route.meta.public) return
  if (route.path === HOME_TAB_PATH) return
  const path = route.fullPath
  const routeKey = String(route.name ?? path)
  const existingByKey = topTabs.value.find(
    (tab) => tab.closable && tab.routeKey === routeKey
  )
  if (existingByKey) {
    if (existingByKey.path === path) {
      existingByKey.title = title
    } else {
      const index = topTabs.value.indexOf(existingByKey)
      topTabs.value.splice(index, 1, { routeKey, path, title, closable: true })
    }
    return
  }
  topTabs.value.push({ routeKey, path, title, closable: true })
  if (topTabs.value.length > 12) {
    const firstClosable = topTabs.value.findIndex((tab) => tab.closable)
    if (firstClosable >= 0) topTabs.value.splice(firstClosable, 1)
  }
}

watch(() => route.fullPath, addCurrentTab, { immediate: true })
watch(
  topTabs,
  (tabs) => localStorage.setItem('app-top-tabs', JSON.stringify(tabs)),
  { deep: true }
)

function closeTopTab(tab: TopTab) {
  if (!tab.closable) return
  const index = topTabs.value.findIndex((item) => item.path === tab.path)
  if (index < 0) return
  topTabs.value.splice(index, 1)
  if (route.fullPath === tab.path) {
    const fallback = topTabs.value[Math.max(0, index - 1)] ?? homeTab.value
    router.push(fallback.path)
  }
}

function openTopTab(tab: TopTab) {
  router.push(tab.path)
}

const draggedTabPath = ref<string | null>(null)
const draggedTabIndex = ref<number | null>(null)
const dragOverIndex = ref<number | null>(null)

function handleTabDragStart(event: DragEvent, tab: TopTab, index: number) {
  if (!tab.closable) {
    event.preventDefault()
    return
  }
  draggedTabPath.value = tab.path
  draggedTabIndex.value = index
  dragOverIndex.value = null
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', tab.path)
    event.dataTransfer.setDragImage(event.currentTarget as Element, 24, 16)
  }
}

function handleTabDragOver(event: DragEvent, index: number) {
  if (draggedTabIndex.value === null || index === 0) return
  const target = event.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  const insertIndex = event.clientX > rect.left + rect.width / 2 ? index + 1 : index
  dragOverIndex.value = Math.max(1, insertIndex)
}

function handleTabDrop(event: DragEvent, target: TopTab) {
  event.preventDefault()
  if (!target.closable || !draggedTabPath.value) return
  const fromIndex =
    draggedTabIndex.value ??
    topTabs.value.findIndex((tab) => tab.path === draggedTabPath.value)
  const targetIndex = topTabs.value.findIndex((tab) => tab.path === target.path)
  let insertIndex = dragOverIndex.value ?? targetIndex
  if (fromIndex <= 0 || insertIndex <= 0) return
  if (fromIndex < insertIndex) insertIndex -= 1
  if (fromIndex === insertIndex) return
  const [moving] = topTabs.value.splice(fromIndex, 1)
  topTabs.value.splice(insertIndex, 0, moving)
  draggedTabPath.value = null
  draggedTabIndex.value = null
  dragOverIndex.value = null
}

function handleTabDragEnd() {
  draggedTabPath.value = null
  draggedTabIndex.value = null
  dragOverIndex.value = null
}

function openQuickTask() {
  router.push('/products/new')
}

const isTaskWorkspaceRoute = computed(
  () =>
    route.name === 'task-create' ||
    route.name === 'task-detail' ||
    route.name === 'task-aplus-detail' ||
    route.name === 'task-video-detail' ||
    route.name === 'product-create'
)
const isDataListRoute = computed(
  () => route.name === 'task-list' || route.name === 'product-list'
)

function selectRail(item: RailEntry) {
  if (item.disabled) return
  if (activeRailKey.value === item.key && item.groups?.length) {
    isSubmenuOpen.value = !isSubmenuOpen.value
    return
  }
  activeRailKey.value = item.key
  isSubmenuOpen.value = Boolean(item.groups?.length)
  if (item.path) {
    isSubmenuOpen.value = false
    router.push(item.path)
  }
}

function selectMenuItem(item: MenuItem) {
  if (item.disabled || !item.path) return
  isSubmenuOpen.value = false
  router.push(item.path)
}

function isActiveMenuItem(item: MenuItem): boolean {
  if (!item.path) return false
  if (item.path === '/products') return route.path.startsWith('/products')
  if (item.path === '/tasks') return route.path.startsWith('/tasks')
  return route.path === item.path
}

async function handleCommand(command: string) {
  if (command === 'account') {
    router.push('/account')
    return
  }
  if (command === 'logout') {
    await ElMessageBox.confirm('确定要退出登录吗？', '提示', { type: 'warning' })
    localStorage.removeItem('app-top-tabs')
    userStore.logout()
    router.push('/login')
  }
}

let reloginTimer: ReturnType<typeof setInterval> | null = null

function checkReloginTimeout() {
  const startedAt = Number(localStorage.getItem('app-login-started-at') || 0)
  const timeoutHours = appStore.reloginTimeoutHours
  if (!startedAt || !Number.isFinite(timeoutHours) || timeoutHours <= 0) return
  if (Date.now() - startedAt < timeoutHours * 60 * 60 * 1000) return

  userStore.logout()
  ElMessage.warning('登录状态已超过系统设置的有效时长，请重新登录')
  void router.replace({ name: 'login', query: { redirect: route.fullPath } })
}

watch(
  [() => route.meta.title, () => appStore.siteTabTitle],
  ([title]) => {
    appStore.applyTabTitle(typeof title === 'string' ? title : undefined)
  },
  { immediate: true }
)

onMounted(() => {
  checkReloginTimeout()
  reloginTimer = setInterval(checkReloginTimeout, 60_000)
})

onBeforeUnmount(() => {
  if (reloginTimer) clearInterval(reloginTimer)
})
</script>

<template>
  <div class="admin-layout">
    <aside class="sidebar-rail">
      <div class="rail-logo">
        <SiteLogo />
      </div>
      <nav class="rail-nav">
        <button
          v-for="item in mainRails"
          :key="item.key"
          class="rail-item"
          :class="{
            'is-active': activeRail?.key === item.key,
            'is-disabled': item.disabled
          }"
          :disabled="item.disabled"
          @click="selectRail(item)"
        >
          <el-icon class="rail-icon"><component :is="item.icon" /></el-icon>
          <span class="rail-label">{{ item.title }}</span>
        </button>
      </nav>
      <div v-if="bottomRails.length" class="rail-bottom">
        <button
          v-for="item in bottomRails"
          :key="item.key"
          class="rail-item"
          :class="{ 'is-active': activeRail?.key === item.key }"
          @click="selectRail(item)"
        >
          <el-icon class="rail-icon"><component :is="item.icon" /></el-icon>
          <span class="rail-label">{{ item.title }}</span>
        </button>
      </div>
    </aside>

    <div
      v-if="isSubmenuOpen && activeRail?.groups?.length"
      class="submenu-mask"
      @click="isSubmenuOpen = false"
    />

    <aside
      v-if="isSubmenuOpen && activeRail?.groups?.length"
      class="submenu-panel"
    >
      <div class="submenu-title">{{ activeRail.title }}</div>
      <div class="submenu-scroll">
        <section v-for="group in activeGroups" :key="group.title ?? group.children[0]?.key">
          <div v-if="group.title" class="submenu-section-title">{{ group.title }}</div>
          <button
            v-for="item in group.children"
            :key="item.key"
            class="submenu-item"
            :class="{
              'is-active': isActiveMenuItem(item),
              'is-disabled': item.disabled
            }"
            :disabled="item.disabled"
            @click="selectMenuItem(item)"
          >
            {{ item.title }}
          </button>
        </section>
      </div>
    </aside>

    <div class="main-area">
      <header class="top-tabbar">
        <div class="tabs-view">
          <TransitionGroup name="tab-list" tag="div" class="tabs-track">
            <button
              v-for="(tab, index) in topTabs"
              :key="tab.path"
              class="top-tab"
              :class="{
                'is-active': route.fullPath === tab.path,
                'can-drag': tab.closable,
                'is-dragging': draggedTabPath === tab.path,
                'is-drop-before': dragOverIndex === index && draggedTabPath !== tab.path,
                'is-drop-after':
                  dragOverIndex === topTabs.length && index === topTabs.length - 1
              }"
              :draggable="tab.closable"
              @dragstart="handleTabDragStart($event, tab, index)"
              @dragover.prevent="handleTabDragOver($event, index)"
              @drop="handleTabDrop($event, tab)"
              @dragend="handleTabDragEnd"
              @click="openTopTab(tab)"
            >
              <span class="top-tab-title">{{ tab.title }}</span>
              <el-icon
                v-if="tab.closable"
                class="top-tab-close"
                @click.stop="closeTopTab(tab)"
              >
                <Close />
              </el-icon>
            </button>
          </TransitionGroup>
          <button class="add-tab-button" title="新建产品" @click="openQuickTask">
            <el-icon><Plus /></el-icon>
          </button>
        </div>
        <div class="tabbar-right">
          <button class="ai-assistant-button" @click="ElMessage.info('AI 助手功能待开发')">
            <el-icon><MagicStick /></el-icon>
            <span>AI助手</span>
          </button>
          <button class="tabbar-icon-button" title="帮助" @click="ElMessage.info('帮助文档待补充')">
            <el-icon><QuestionFilled /></el-icon>
          </button>
          <button class="tabbar-icon-button" title="通知">
            <el-icon><Bell /></el-icon>
          </button>
          <el-dropdown @command="handleCommand">
            <span class="user-entry">
              <span class="avatar">{{ userStore.name.slice(0, 1) || '?' }}</span>
              <span class="username">{{ userStore.name }}</span>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="account" :icon="UserFilled">账号中心</el-dropdown-item>
                <el-dropdown-item command="logout" :icon="SwitchButton" divided>退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>

      <main
        class="content"
        :class="{
          'content--task-workspace': isTaskWorkspaceRoute,
          'content--data-list': isDataListRoute
        }"
      >
        <router-view v-slot="{ Component }">
          <keep-alive include="TaskListView">
            <component :is="Component" />
          </keep-alive>
        </router-view>
      </main>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.admin-layout {
  display: flex;
  height: 100vh;
}

.sidebar-rail {
  position: relative;
  z-index: 60;
  width: 56px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: #14181f;
  color: #c9d1dc;
}

.rail-logo {
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);

  :deep(.site-logo) {
    width: 34px;
    height: 34px;
  }
}

.rail-nav {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}

.rail-bottom {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: #14181f;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.rail-item {
  width: 56px;
  height: 64px;
  border: 0;
  background: transparent;
  color: #bfc8d4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  cursor: pointer;

  &:hover {
    background: rgba(255, 255, 255, 0.07);
    color: #fff;
  }

  &.is-active {
    background: rgba(255, 255, 255, 0.2);
    color: #fff;
  }

  &.is-disabled {
    color: #7d8794;
    cursor: not-allowed;
  }

}

.rail-icon {
  font-size: 18px;
}

.rail-label {
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}

.submenu-panel {
  position: fixed;
  left: 56px;
  top: 0;
  bottom: 0;
  z-index: 50;
  width: 184px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: #fff;
  border-right: 1px solid #e5e9ef;
  box-shadow: 2px 0 8px rgba(19, 31, 48, 0.04);
}

.submenu-mask {
  position: fixed;
  inset: 0 0 0 56px;
  z-index: 40;
  background: transparent;
}

.submenu-title {
  height: 56px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  padding: 0 20px;
  background: #f3f5f8;
  color: #3c4653;
  font-size: 14px;
  border-bottom: 1px solid #edf0f3;
}

.submenu-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 8px 0 16px;
}

.submenu-section-title {
  padding: 14px 20px 8px;
  color: #a3acb8;
  font-size: 11px;
  line-height: 1;
}

.submenu-item {
  width: 100%;
  height: 38px;
  padding: 0 20px;
  border: 0;
  background: transparent;
  color: #38424f;
  font-size: 13px;
  text-align: left;
  cursor: pointer;

  &:hover {
    background: #f4f8fe;
    color: #1467e8;
  }

  &.is-active {
    background: #e8f2ff;
    color: #1467e8;
  }

  &.is-disabled {
    color: #b8c0ca;
    background: transparent;
    cursor: not-allowed;
  }
}

.main-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.top-tabbar {
  height: 38px;
  background: #252c38;
  border-bottom: 1px solid #1c222b;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-shrink: 0;
  min-width: 0;
}

.tabs-view {
  min-width: 0;
  flex: 1;
  height: 38px;
  display: flex;
  align-items: flex-end;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.tabs-track {
  position: relative;
  display: flex;
  align-items: flex-end;
  height: 38px;
  flex-shrink: 0;
}

.top-tab {
  position: relative;
  height: 32px;
  min-width: 86px;
  max-width: 180px;
  padding: 0 10px;
  border: 0;
  border-right: 1px solid rgba(255, 255, 255, 0.09);
  background: rgba(255, 255, 255, 0.05);
  color: #c5ced9;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  font-size: 12px;
  white-space: nowrap;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    opacity 0.16s ease,
    transform 0.16s ease;

  &.can-drag {
    cursor: grab;
  }

  &.is-dragging {
    opacity: 0.38;
    transform: translateY(2px) scale(0.96);
  }

  &.is-drop-before::before,
  &.is-drop-after::after {
    content: '';
    position: absolute;
    top: 4px;
    bottom: 4px;
    width: 3px;
    border-radius: 2px;
    background: #57a0ff;
    box-shadow: 0 0 8px rgba(87, 160, 255, 0.75);
    pointer-events: none;
  }

  &.is-drop-before::before {
    left: -2px;
  }

  &.is-drop-after::after {
    right: -2px;
  }

  &:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
  }

  &.is-active {
    background: #fff;
    color: #303133;
  }
}

.tab-list-move {
  transition: transform 0.24s cubic-bezier(0.22, 0.78, 0.3, 1);
}

.tab-list-enter-active,
.tab-list-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s ease;
}

.tab-list-enter-from,
.tab-list-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.96);
}

.tab-list-leave-active {
  position: absolute;
}

.top-tab-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.top-tab-close {
  flex-shrink: 0;
  font-size: 12px;

  &:hover {
    color: #e34d59;
  }
}

.add-tab-button {
  width: 40px;
  height: 32px;
  flex-shrink: 0;
  border: 0;
  background: transparent;
  color: #d2dae4;
  cursor: pointer;
  font-size: 16px;

  &:hover {
    color: #fff;
    background: rgba(255, 255, 255, 0.08);
  }
}

.tabbar-right {
  height: 100%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
}

.ai-assistant-button {
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 2px;
  background: #1f65b7;
  color: #fff;
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  font-size: 12px;
}

.tabbar-icon-button {
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #d2dae4;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 16px;
}

.user-entry {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;

  .avatar {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: var(--brand-color);
    color: #fff;
    font-size: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .username {
    font-size: 12px;
    color: #e3e9f0;
  }
}

.content {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
}

.content--task-workspace {
  padding-top: 12px;
}

.content--data-list {
  padding: 0;
}
</style>
