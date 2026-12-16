import { createRouter, createWebHashHistory } from 'vue-router'
import { NAV_TITLES } from '@/constants/navigation'
import { useUserStore } from '@/stores/user'

const router = createRouter({
  // 总控指令固定：Hash 路由模式（适配 GitHub Pages 静态托管）
  history: createWebHashHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { public: true, title: '登录' }
    },
    {
      path: '/',
      component: () => import('@/layouts/AdminLayout.vue'),
      children: [
        {
          path: '',
          name: 'global-patrol',
          component: () => import('@/views/GlobalPatrolView.vue'),
          meta: { title: NAV_TITLES.globalPatrol }
        },
        {
          path: 'tasks',
          name: 'task-list',
          component: () => import('@/views/TaskListView.vue'),
          meta: { title: NAV_TITLES.imageGeneration }
        },
        {
          path: 'products',
          name: 'product-list',
          component: () => import('@/views/TaskListView.vue'),
          meta: { title: NAV_TITLES.productManagement }
        },
        {
          path: 'products/new',
          name: 'product-create',
          component: () => import('@/views/TaskDetailView.vue'),
          meta: { title: '新建产品' }
        },
        {
          path: 'products/:id',
          name: 'product-detail',
          component: () => import('@/views/ProductDetailView.vue'),
          meta: { title: '产品详情' }
        },
        {
          path: 'tasks/new',
          redirect: '/products/new'
        },
        {
          path: 'tasks/aplus',
          name: 'task-aplus-list',
          component: () => import('@/views/AplusListView.vue'),
          meta: { title: NAV_TITLES.aplusGeneration }
        },
        {
          path: 'tasks/:id/aplus',
          name: 'task-aplus-detail',
          component: () => import('@/views/AssetGenerationDetailView.vue'),
          meta: { title: NAV_TITLES.aplusGeneration, assetType: 'aplus' }
        },
        {
          path: 'tasks/:id/video',
          name: 'task-video-detail',
          component: () => import('@/views/AssetGenerationDetailView.vue'),
          meta: { title: NAV_TITLES.videoGeneration, assetType: 'video' }
        },
        {
          path: 'tasks/:id',
          name: 'task-detail',
          component: () => import('@/views/TaskDetailView.vue'),
          meta: { title: '图片任务' }
        },
        {
          path: 'sop-templates',
          name: 'sop-templates',
          component: () => import('@/views/SopTemplatesView.vue'),
          meta: { title: NAV_TITLES.imageTemplates, requiresAdmin: true }
        },
        {
          path: 'sop-templates/aplus',
          name: 'aplus-template-settings',
          component: () => import('@/views/SystemSettingsView.vue'),
          meta: { title: 'A+指令模板', requiresAdmin: true }
        },
        {
          path: 'settings/staff',
          name: 'staff-accounts',
          component: () => import('@/views/StaffAccountsView.vue'),
          meta: { title: NAV_TITLES.staffAccounts, requiresAdmin: true }
        },
        {
          path: 'settings/system',
          name: 'system-management',
          component: () => import('@/views/SystemManagementView.vue'),
          meta: { title: NAV_TITLES.systemSettings, requiresAdmin: true }
        },
        {
          path: 'settings/general',
          name: 'system-settings',
          component: () => import('@/views/SystemSettingsView.vue'),
          meta: { title: NAV_TITLES.imageSettings, requiresAdmin: true }
        },
        {
          path: 'settings/aplus',
          name: 'system-settings-aplus',
          component: () => import('@/views/SystemSettingsView.vue'),
          meta: { title: 'A+配置', requiresAdmin: true }
        },
        {
          path: 'account',
          name: 'account-center',
          component: () => import('@/views/AccountCenterView.vue'),
          meta: { title: NAV_TITLES.accountCenter }
        }
      ]
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/'
    }
  ]
})

// 路由守卫：未登录一律跳登录页；管理员页面校验角色（数据库层面另有一道保险，阶段4接通）
router.beforeEach((to) => {
  const userStore = useUserStore()
  if (to.meta.public) return true
  if (!userStore.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }
  if (to.meta.requiresAdmin && userStore.role !== 'admin') {
    return { name: 'task-list' }
  }
  return true
})

export default router
