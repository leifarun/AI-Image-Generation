<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import { Collection, MagicStick, Monitor, Setting, User } from '@element-plus/icons-vue'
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

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const companyLogoUrl = `${import.meta.env.BASE_URL}company-logo.png`

const railDefinitions: RailEntry[] = [
  {
    key: 'global-patrol',
    title: '全局巡检台',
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
          { key: 'products', title: '产品管理', path: '/products' },
          { key: 'task-image', title: '图片', path: '/tasks' },
          { key: 'task-aplus', title: 'A+', disabled: true },
          { key: 'task-video', title: '视频', disabled: true }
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
          { key: 'sop-image', title: '图片', path: '/sop-templates' },
          { key: 'sop-aplus', title: 'A+', disabled: true },
          { key: 'sop-video', title: '视频', disabled: true }
        ]
      }
    ]
  },
  {
    key: 'staff',
    title: '员工账号',
    path: '/settings/staff',
    icon: User,
    adminOnly: true
  },
  {
    key: 'settings',
    title: '系统设置',
    icon: Setting,
    adminOnly: true,
    groups: [
      {
        title: '设置',
        children: [
          { key: 'setting-image', title: '图片', path: '/settings/general' },
          { key: 'setting-aplus', title: 'A+', disabled: true },
          { key: 'setting-video', title: '视频', disabled: true }
        ]
      }
    ]
  }
]

function railKeyForPath(path: string): string {
  if (path.startsWith('/products') || path.startsWith('/tasks')) return 'tasks'
  if (path.startsWith('/sop-templates')) return 'sop-templates'
  if (path.startsWith('/settings/staff')) return 'staff'
  if (path.startsWith('/settings')) return 'settings'
  return 'tasks'
}

const rails = computed(() =>
  userStore.role === 'admin'
    ? railDefinitions
    : railDefinitions.filter((item) => !item.adminOnly)
)
const activeRailKey = ref(railKeyForPath(route.path))
const isSubmenuOpen = ref(false)
const activeRail = computed(
  () => rails.value.find((item) => item.key === activeRailKey.value) ?? rails.value[0]
)
const activeGroups = computed(() => activeRail.value?.groups ?? [])

watch(
  () => route.path,
  (path) => {
    activeRailKey.value = railKeyForPath(path)
    isSubmenuOpen.value = false
  }
)

const breadcrumb = computed(() => (route.meta.title as string) ?? '')
const isTaskWorkspaceRoute = computed(
  () =>
    route.name === 'task-create' ||
    route.name === 'task-detail' ||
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
  if (command === 'logout') {
    await ElMessageBox.confirm('确定要退出登录吗？', '提示', { type: 'warning' })
    userStore.logout()
    router.push('/login')
  }
}
</script>

<template>
  <div class="admin-layout">
    <aside class="sidebar-rail">
      <div class="rail-logo">
        <img :src="companyLogoUrl" alt="公司 Logo" class="logo-image" />
      </div>
      <nav class="rail-nav">
        <button
          v-for="item in rails"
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
      <header class="topbar">
        <div class="topbar-left">
          <el-breadcrumb separator="/">
            <el-breadcrumb-item>首页</el-breadcrumb-item>
            <el-breadcrumb-item v-if="breadcrumb">{{ breadcrumb }}</el-breadcrumb-item>
          </el-breadcrumb>
        </div>
        <div class="topbar-right">
          <el-dropdown @command="handleCommand">
            <span class="user-entry">
              <span class="avatar">{{ userStore.name.slice(0, 1) || '?' }}</span>
              <span class="username">{{ userStore.name }}</span>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="logout">退出登录</el-dropdown-item>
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

  .logo-image {
    width: 34px;
    height: 34px;
    object-fit: contain;
    display: block;
  }
}

.rail-nav {
  flex: 1;
  overflow-y: auto;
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

.topbar {
  height: 48px;
  background: #fff;
  border-bottom: 1px solid #e4e7ed;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  flex-shrink: 0;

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
      color: #303133;
    }
  }
}

.content {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
}

.content--task-workspace {
  padding-top: 0;
}

.content--data-list {
  padding: 0;
}
</style>
