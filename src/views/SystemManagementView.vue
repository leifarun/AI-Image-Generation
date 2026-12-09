<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Refresh, Select } from '@element-plus/icons-vue'
import {
  DEFAULT_POSITION_QUOTAS,
  DEFAULT_PUBLIC_APP_SETTINGS,
  fetchSystemManagementSettings,
  saveSystemManagementSettings,
  type SystemManagementSettings
} from '@/api/settings'
import { useAppStore } from '@/stores/app'

const appStore = useAppStore()
const loading = ref(false)
const saving = ref(false)
const siteName = ref(DEFAULT_PUBLIC_APP_SETTINGS.site_name)
const siteTabTitle = ref(DEFAULT_PUBLIC_APP_SETTINGS.site_tab_title)
const siteLogoUrl = ref('')
const siteLogoText = ref(DEFAULT_PUBLIC_APP_SETTINGS.site_logo_text)
const reloginTimeoutHours = ref(DEFAULT_PUBLIC_APP_SETTINGS.relogin_timeout_hours)
const superAdminQuota = ref(DEFAULT_POSITION_QUOTAS.super_admin)
const managerQuota = ref(DEFAULT_POSITION_QUOTAS.manager)
const teamLeaderQuota = ref(DEFAULT_POSITION_QUOTAS.team_leader)
const operatorQuota = ref(DEFAULT_POSITION_QUOTAS.operator)

async function load() {
  loading.value = true
  try {
    const settings = await fetchSystemManagementSettings()
    siteName.value = settings.site_name
    siteTabTitle.value = settings.site_tab_title
    siteLogoUrl.value = settings.site_logo_url
    siteLogoText.value = settings.site_logo_text
    reloginTimeoutHours.value = settings.relogin_timeout_hours
    superAdminQuota.value = settings.position_monthly_quotas.super_admin
    managerQuota.value = settings.position_monthly_quotas.manager
    teamLeaderQuota.value = settings.position_monthly_quotas.team_leader
    operatorQuota.value = settings.position_monthly_quotas.operator
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '系统设置加载失败')
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!siteName.value.trim() || !siteTabTitle.value.trim()) {
    ElMessage.warning('请填写网站名称和网页标签名称')
    return
  }
  saving.value = true
  try {
    const settings: SystemManagementSettings = {
      site_name: siteName.value,
      site_tab_title: siteTabTitle.value,
      site_logo_url: siteLogoUrl.value,
      site_logo_text: siteLogoText.value,
      relogin_timeout_hours: reloginTimeoutHours.value,
      position_monthly_quotas: {
        super_admin: superAdminQuota.value,
        manager: managerQuota.value,
        team_leader: teamLeaderQuota.value,
        operator: operatorQuota.value
      }
    }
    await saveSystemManagementSettings(settings)
    await appStore.loadPublicSettings()
    appStore.applyTabTitle('系统设置')
    ElMessage.success('系统设置已保存')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存失败')
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="system-page" v-loading="loading">
    <el-card shadow="never">
      <template #header>
        <div class="card-head">
          <div>
            <div class="card-title">系统设置</div>
            <div class="card-sub">站点展示、登录有效时长与各职位月度生成额度</div>
          </div>
          <div class="head-actions">
            <el-button :icon="Refresh" @click="load">刷新</el-button>
            <el-button type="primary" :icon="Select" :loading="saving" @click="save">
              保存设置
            </el-button>
          </div>
        </div>
      </template>

      <section class="setting-section">
        <div class="section-title">登录安全</div>
          <el-form label-width="170px">
          <el-form-item label="重新登录有效时长">
            <div class="inline-control">
              <el-input-number
                v-model="reloginTimeoutHours"
                :min="1"
                :max="168"
                :step="1"
              />
              <span>小时</span>
            </div>
            <div class="field-help">
              浏览器保持登录超过该时长后，会自动退出并返回登录页。可设置 1～168 小时。
            </div>
          </el-form-item>
        </el-form>
      </section>

      <section class="setting-section">
        <div class="section-title">网站展示</div>
        <el-form label-width="170px">
          <el-form-item label="网站名称">
            <el-input v-model="siteName" maxlength="30" show-word-limit />
          </el-form-item>
          <el-form-item label="网页标签名称">
            <el-input v-model="siteTabTitle" maxlength="30" show-word-limit />
            <div class="field-help">显示在浏览器标签页标题中，页面名称会自动拼接在它前面。</div>
          </el-form-item>
          <el-form-item label="Logo 图片地址">
            <el-input v-model="siteLogoUrl" clearable placeholder="留空时使用默认公司 Logo；可填写 https:// 图片地址" />
          </el-form-item>
          <el-form-item label="Logo 标识文字">
            <el-input v-model="siteLogoText" maxlength="8" show-word-limit placeholder="未配置 Logo 图片时显示，例如 AI" />
          </el-form-item>
        </el-form>
      </section>

      <section class="setting-section quota-section">
        <div class="section-title">职位月度总额度</div>
        <div class="section-intro">
          新任务提交时按职位额度校验。已使用额度包含完成任务的实际成本和进行中任务的预估成本；
          当前月额度不足时，员工可在账号中心向直属上级申请加量包。
        </div>
        <div class="quota-grid">
          <div class="quota-cell">
            <div class="quota-position">超级管理员</div>
            <el-input-number v-model="superAdminQuota" :min="0" :max="1000000" :precision="2" :step="50" controls-position="right" />
            <span class="quota-unit">元 / 月</span>
          </div>
          <div class="quota-cell">
            <div class="quota-position">主管</div>
            <el-input-number v-model="managerQuota" :min="0" :max="1000000" :precision="2" :step="50" controls-position="right" />
            <span class="quota-unit">元 / 月</span>
          </div>
          <div class="quota-cell">
            <div class="quota-position">小组长</div>
            <el-input-number v-model="teamLeaderQuota" :min="0" :max="1000000" :precision="2" :step="50" controls-position="right" />
            <span class="quota-unit">元 / 月</span>
          </div>
          <div class="quota-cell">
            <div class="quota-position">运营</div>
            <el-input-number v-model="operatorQuota" :min="0" :max="1000000" :precision="2" :step="50" controls-position="right" />
            <span class="quota-unit">元 / 月</span>
          </div>
        </div>
      </section>
    </el-card>
  </div>
</template>

<style lang="scss" scoped>
.system-page {
  width: 100%;
}

.card-head,
.head-actions,
.inline-control {
  display: flex;
  align-items: center;
}

.card-head {
  justify-content: space-between;
  gap: 16px;
}

.head-actions {
  gap: 8px;
}

.card-title {
  color: #303133;
  font-size: 15px;
  font-weight: 600;
}

.card-sub {
  margin-top: 4px;
  color: #909399;
  font-size: 12px;
}

.setting-section + .setting-section {
  margin-top: 24px;
  padding-top: 20px;
  border-top: 1px solid #ebeef5;
}

.section-title {
  margin-bottom: 14px;
  color: #303133;
  font-size: 14px;
  font-weight: 600;
}

.section-intro {
  margin: -4px 0 16px;
  color: #909399;
  font-size: 12px;
  line-height: 1.7;
}

.inline-control {
  gap: 8px;
}

.field-help {
  width: 100%;
  margin-top: 5px;
  color: #909399;
  font-size: 12px;
  line-height: 1.6;
}

.quota-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(320px, 1fr));
  gap: 10px;
}

.quota-cell {
  display: grid;
  grid-template-columns: 100px 180px 70px;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid #e7ebf0;
  border-radius: 6px;
  background: #fafbfc;
}

.quota-position {
  color: #3c4653;
  font-weight: 600;
}

.quota-unit {
  color: #909399;
  font-size: 12px;
}

@media (max-width: 900px) {
  .quota-grid {
    grid-template-columns: 1fr;
  }

  .card-head {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
