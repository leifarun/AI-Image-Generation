<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Refresh, Select } from '@element-plus/icons-vue'
import {
  DEFAULT_POSITION_QUOTAS,
  DEFAULT_PUBLIC_APP_SETTINGS,
  fetchSystemManagementSettings,
  saveSystemManagementSettings,
  type SystemManagementSettings
} from '@/api/settings'
import SiteLogo from '@/components/SiteLogo.vue'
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
const previewTabTitle = computed(
  () => siteTabTitle.value.trim() || siteName.value.trim() || 'AI 图片工场'
)

async function load() {
  loading.value = true
  try {
    const settings = await fetchSystemManagementSettings()
    siteName.value = settings.site_name
    siteTabTitle.value = settings.site_tab_title
    siteLogoUrl.value = settings.site_logo_url
    siteLogoText.value = settings.site_logo_text.slice(0, 2)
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
      site_logo_text: siteLogoText.value.trim().slice(0, 2) || 'AI',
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
            <el-input v-model="siteLogoUrl" clearable placeholder="留空时使用下方 Logo 备用标识" />
            <div class="field-help">
              保存后会同步到左侧导航、登录页和浏览器标签页图标。
            </div>
          </el-form-item>
          <el-form-item label="Logo 备用标识">
            <el-input v-model="siteLogoText" maxlength="2" show-word-limit placeholder="例如 AI" />
            <div class="field-help">
              Logo 图片为空或加载失败时显示，取前 2 个字符；浏览器标签图标也会同步使用。
            </div>
          </el-form-item>
          <el-form-item label="品牌标识预览">
            <div class="logo-preview-grid">
              <div class="logo-preview-item">
                <span class="preview-logo preview-logo--actual">
                  <SiteLogo :src="siteLogoUrl" :text="siteLogoText" />
                </span>
                <div>
                  <strong>实际 Logo</strong>
                  <small>侧栏与登录页</small>
                </div>
              </div>
              <div class="logo-preview-item">
                <span class="preview-logo">
                  <SiteLogo src="" :text="siteLogoText" />
                </span>
                <div>
                  <strong>备用文字</strong>
                  <small>图片为空时使用</small>
                </div>
              </div>
              <div class="logo-preview-item logo-preview-browser">
                <span class="preview-favicon">
                  <SiteLogo :src="siteLogoUrl" :text="siteLogoText" />
                </span>
                <div>
                  <strong>{{ previewTabTitle }}</strong>
                  <small>浏览器标签</small>
                </div>
              </div>
            </div>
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
            <div class="quota-position">管理员</div>
            <el-input-number v-model="superAdminQuota" :min="0" :max="1000000" :precision="2" :step="50" controls-position="right" />
            <span class="quota-unit">元 / 月</span>
          </div>
          <div class="quota-cell">
            <div class="quota-position">主管</div>
            <el-input-number v-model="managerQuota" :min="0" :max="1000000" :precision="2" :step="50" controls-position="right" />
            <span class="quota-unit">元 / 月</span>
          </div>
          <div class="quota-cell">
            <div class="quota-position">组长</div>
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

.logo-preview-grid {
  display: grid;
  width: min(760px, 100%);
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.logo-preview-item {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid #e7ebf0;
  border-radius: 8px;
  background: #fafbfc;

  > div {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 3px;
  }

  strong {
    overflow: hidden;
    color: #303133;
    font-size: 12px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  small {
    color: #909399;
    font-size: 10px;
  }
}

.preview-logo {
  display: inline-flex;
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid #dfe4ea;
  border-radius: 10px;
  background: #fff;
}

.preview-logo--actual {
  box-shadow: 0 6px 16px rgba(29, 68, 112, 0.1);
}

.logo-preview-browser {
  background: #f4f6f8;
}

.preview-favicon {
  display: inline-flex;
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 4px;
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

  .logo-preview-grid {
    grid-template-columns: 1fr;
  }

  .card-head {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
