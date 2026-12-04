<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { fetchTaskDetail } from '@/api/tasks'

const route = useRoute()
const router = useRouter()
const task = ref<Awaited<ReturnType<typeof fetchTaskDetail>> | null>(null)
const loading = ref(false)
const assetType = computed(() => route.meta.assetType as 'aplus' | 'video')
const assetLabel = computed(() => (assetType.value === 'aplus' ? 'A+' : '视频'))

async function loadTask() {
  loading.value = true
  try {
    task.value = await fetchTaskDetail(String(route.params.id ?? ''))
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '详情加载失败')
  } finally {
    loading.value = false
  }
}

onMounted(loadTask)
</script>

<template>
  <div v-loading="loading" class="asset-detail-page">
    <div class="detail-toolbar">
      <el-button size="small" @click="router.push(`/products/${route.params.id}`)">返回产品详情</el-button>
      <span class="detail-title">{{ assetLabel }}生成</span>
    </div>
    <el-card shadow="never" class="section-card">
      <template #header><span class="section-title">{{ assetLabel }}生成结果</span></template>
      <div v-if="task" class="task-summary">
        <span>MSKU：{{ task.msku || '—' }}</span>
        <span>竞品ASIN：{{ task.asin || '—' }}</span>
      </div>
      <el-empty :description="`${assetLabel}生成功能待开发`" :image-size="80" />
    </el-card>
  </div>
</template>

<style lang="scss" scoped>
.asset-detail-page {
  min-height: 100%;
  padding: 0 12px 16px;
  background: #f4f6f9;
}

.detail-toolbar {
  height: 48px;
  margin: 0 -12px 10px;
  padding: 7px 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  border-bottom: 1px solid #e4e7ed;
  background: #fff;
}

.detail-title {
  color: #303133;
  font-size: 14px;
  font-weight: 600;
}

.section-card {
  border-radius: 4px;
}

.section-title {
  color: #303133;
  font-size: 13px;
  font-weight: 600;
}

.task-summary {
  margin-bottom: 12px;
  display: flex;
  gap: 24px;
  color: #606266;
  font-size: 12px;
}
</style>
