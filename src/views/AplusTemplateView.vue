<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import {
  DEFAULT_APLUS_SETTINGS,
  fetchAplusSettings,
  saveAplusSettings,
  type AplusSettings
} from '@/api/settings'
import {
  DEFAULT_APLUS_COMPLIANCE_REDLINES,
  DEFAULT_APLUS_TEMPLATE
} from '@/constants/pricing'

const loading = ref(false)
const saving = ref(false)
const form = reactive<AplusSettings>({ ...DEFAULT_APLUS_SETTINGS })

const placeholders = [
  { key: '{{竞品图片}}', desc: '竞品图片' },
  { key: '{{竞品品牌名}}', desc: '竞品品牌名' },
  { key: '{{竞品标题}}', desc: '竞品标题' },
  { key: '{{竞品五点描述}}', desc: '竞品五点描述' },
  { key: '{{竞品卖点补充}}', desc: '竞品卖点补充' },
  { key: '{{竞品资料}}', desc: '全部竞品资料' },
  { key: '{{纠正参考图}}', desc: '纠正参考图' },
  { key: '{{自定义要求}}', desc: '自定义要求' },
  { key: '{{A+设计说明}}', desc: 'A+设计说明（同自定义要求）' },
  { key: '{{违禁词合规红线}}', desc: '违禁词合规红线' }
]

function insertPlaceholder(key: string, target: 'template' | 'compliance_redlines' = 'template') {
  form[target] += key
}

async function load() {
  loading.value = true
  try {
    Object.assign(form, await fetchAplusSettings())
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : 'A+ 模板加载失败')
  } finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  try {
    await saveAplusSettings(form)
    ElMessage.success('A+ 指令模板已保存')
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '保存失败')
  } finally {
    saving.value = false
  }
}

function restore() {
  form.template = DEFAULT_APLUS_TEMPLATE
  form.compliance_redlines = DEFAULT_APLUS_COMPLIANCE_REDLINES
}

onMounted(load)
</script>

<template>
  <div class="aplus-template-page">
    <el-card v-loading="loading" shadow="never">
      <template #header>
        <div class="card-head">
          <span>A+ 指令模板（管理员专属）</span>
          <div class="actions">
            <el-button link type="primary" @click="restore">恢复默认模板</el-button>
            <el-button type="primary" :loading="saving" @click="save">保存模板</el-button>
          </div>
        </div>
      </template>

      <el-form label-position="top">
        <el-form-item label="违禁词合规红线（可选）">
          <el-input
            v-model="form.compliance_redlines"
            type="textarea"
            :rows="4"
            placeholder="填写本模板需要遵守的违禁词和合规边界"
          />
          <div class="placeholder-bar">
            <span class="ph-label">红线内可插入变量：</span>
            <el-tag
              v-for="p in placeholders"
              :key="`redline-${p.key}`"
              class="ph-tag"
              size="small"
              :title="p.desc"
              @click="insertPlaceholder(p.key, 'compliance_redlines')"
            >{{ p.key }}</el-tag>
          </div>
        </el-form-item>

        <el-form-item label="指令内容">
          <el-input
            v-model="form.template"
            type="textarea"
            :rows="18"
            placeholder="输入 A+ 长图指令模板"
          />
          <div class="placeholder-bar">
            <span class="ph-label">可插入变量：</span>
            <el-tag
              v-for="p in placeholders"
              :key="`content-${p.key}`"
              class="ph-tag"
              size="small"
              :title="p.desc"
              @click="insertPlaceholder(p.key, 'template')"
            >{{ p.key }}</el-tag>
          </div>
        </el-form-item>
      </el-form>
    </el-card>
  </div>
</template>

<style lang="scss" scoped>
.aplus-template-page {
  min-height: 100%;
  background: #f4f6f9;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.field-help {
  margin-top: 8px;
  color: #909399;
  font-size: 12px;
}

.placeholder-bar {
  width: 100%;
  margin-top: 8px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.ph-label {
  color: #909399;
  font-size: 12px;
}

.ph-tag {
  cursor: pointer;
}
</style>
