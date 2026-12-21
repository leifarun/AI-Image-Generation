import { defineConfig } from '@neon/config/v1'

export default defineConfig({
  auth: true,
  dataApi: true,
  buckets: {
    'task-results': { access: 'private' },
    'task-references': { access: 'private' }
  },
  functions: {
    api: {
      name: 'AI 图片工场后端',
      source: './neon/functions/api.ts',
      env: {
        ARK_API_KEY: { value: process.env.ARK_API_KEY, required: true },
        ARK_BASE_URL: {
          value: process.env.ARK_BASE_URL,
          required: false,
          onUndefined: 'skip'
        },
        FOURS_API_KEY: { value: process.env.FOURS_API_KEY, required: true },
        FOURS_API_BASE_URL: {
          value: process.env.FOURS_API_BASE_URL,
          required: false,
          onUndefined: 'skip'
        },
        NEON_WORKER_EMAIL: { value: process.env.NEON_WORKER_EMAIL, required: true },
        NEON_WORKER_PASSWORD: { value: process.env.NEON_WORKER_PASSWORD, required: true }
      }
    }
  },
  triggers: {
    'process-fallback': {
      type: 'schedule',
      function: 'api',
      cron: '*/15 * * * *',
      functionPath: '/trigger/process',
      enabled: true
    }
  },
  branch: (branch) => {
    if (!branch.isDefault && !branch.exists) return { ttl: '7d' }
    return {}
  }
})
