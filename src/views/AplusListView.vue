<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { Search } from '@element-plus/icons-vue'
import StatusTag from '@/components/StatusTag.vue'
import { fetchTasks, type TaskRow } from '@/api/tasks'
import { formatMarketplaceLabel } from '@/constants/marketplace'
import { formatDoubaoModelLabel } from '@/constants/pricing'
import { formatDate } from '@/utils/datetime'
import { aplusProjectStatus } from '@/utils/projectStatus'

const router = useRouter()
const loading = ref(false)
const rows = ref<TaskRow[]>([])
const keyword = ref('')
const matchMode = ref<'exact' | 'fuzzy'>('fuzzy')
const statusFilter = ref('')

const statusOptions = [
  { value: '', label: '全部状态' },
  { value: 'pending_dev', label: '待开发' },
  { value: 'waiting', label: '等待运行' },
  { value: 'succeeded', label: '运行完成' },
  { value: 'failed', label: '运行失败' }
]

const filteredRows = computed(() =>
  statusFilter.value
    ? rows.value.filter((row) => aplusProjectStatus(row) === statusFilter.value)
    : rows.value
)

async function load() {
  loading.value = true
  try {
    const result = await fetchTasks({
      page: 1,
      pageSize: 1000,
      assetType: 'aplus',
      keyword: keyword.value.trim() || undefined,
      keywordField: 'msku',
      keywordMode: matchMode.value
    })
    rows.value = result.rows
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : 'A+ 任务加载失败')
  } finally {
    loading.value = false
  }
}

function resetFilters() {
  keyword.value = ''
  matchMode.value = 'fuzzy'
  statusFilter.value = ''
  void load()
}

function openAplus(row: unknown) {
  router.push(`/tasks/${(row as TaskRow).id}/aplus`)
}

function openProduct(row: unknown) {
  router.push(`/products/${(row as TaskRow).id}`)
}

function aplusStatusOf(row: unknown): string {
  return aplusProjectStatus(row as TaskRow)
}

function modelLabel(row: unknown): string {
  const model = (row as TaskRow).aplus_model
  return model ? formatDoubaoModelLabel(model) : '跟随系统默认'
}

onMounted(load)
</script>

<template>
  <div class="aplus-list-page">
    <el-card shadow="never" class="toolbar-card">
      <div class="toolbar">
        <div class="toolbar-left">
          <el-input
            v-model="keyword"
            placeholder="按 MSKU 搜索"
            clearable
            style="width: 220px"
            @keyup.enter="load"
          />
          <el-select v-model="matchMode" style="width: 90px">
            <el-option value="fuzzy" label="模糊" />
            <el-option value="exact" label="精确" />
          </el-select>
          <el-select v-model="statusFilter" style="width: 130px">
            <el-option
              v-for="item in statusOptions"
              :key="item.value"
              :value="item.value"
              :label="item.label"
            />
          </el-select>
          <el-button type="primary" :icon="Search" @click="load">搜索</el-button>
          <el-button @click="resetFilters">重置</el-button>
        </div>
        <div class="toolbar-hint">
          A+ 生成通过产品进入，点击「进入 A+」配置模型并生成 6 段长图
        </div>
      </div>
    </el-card>

    <el-card shadow="never" class="table-card">
      <el-table v-loading="loading" :data="filteredRows" height="calc(100vh - 170px)" size="small">
        <el-table-column prop="msku" label="MSKU" min-width="170" />
        <el-table-column prop="asin" label="竞品ASIN" width="130" />
        <el-table-column label="竞品站点" width="130">
          <template #default="{ row }">{{ formatMarketplaceLabel(row.marketplace) }}</template>
        </el-table-column>
        <el-table-column label="A+状态" width="110" align="center">
          <template #default="{ row }">
            <StatusTag :status="aplusStatusOf(row)" />
          </template>
        </el-table-column>
        <el-table-column prop="aplus_count" label="A+数量" width="90" align="center" />
        <el-table-column label="模型" min-width="170">
          <template #default="{ row }">{{ modelLabel(row) }}</template>
        </el-table-column>
        <el-table-column label="首次创建日期" width="130">
          <template #default="{ row }">{{ formatDate(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openAplus(row)">进入 A+</el-button>
            <el-button link @click="openProduct(row)">产品详情</el-button>
          </template>
        </el-table-column>
        <template #empty>暂无 A+ 任务</template>
      </el-table>
    </el-card>
  </div>
</template>

<style lang="scss" scoped>
.aplus-list-page {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: #f4f6f9;
}

.toolbar-card,
.table-card {
  border-radius: 4px;
  margin: 0;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.toolbar-hint {
  color: #909399;
  font-size: 12px;
}

.table-card :deep(.el-card__body) {
  padding: 0;
}
</style>
