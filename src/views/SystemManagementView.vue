<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Refresh, Select, Upload } from '@element-plus/icons-vue'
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
const siteLogoUrl = ref('')
const logoSourceMode = ref<'url' | 'local'>('url')
const logoFileInput = ref<HTMLInputElement>()
const logoProcessing = ref(false)
const reloginTimeoutHours = ref(DEFAULT_PUBLIC_APP_SETTINGS.relogin_timeout_hours)
const superAdminQuota = ref(DEFAULT_POSITION_QUOTAS.super_admin)
const managerQuota = ref(DEFAULT_POSITION_QUOTAS.manager)
const teamLeaderQuota = ref(DEFAULT_POSITION_QUOTAS.team_leader)
const operatorQuota = ref(DEFAULT_POSITION_QUOTAS.operator)
const logoPreviewText = computed(() => siteName.value.trim().slice(0, 2) || 'AI')

async function load() {
  loading.value = true
  try {
    const settings = await fetchSystemManagementSettings()
    siteName.value = settings.site_name
    siteLogoUrl.value = settings.site_logo_url
    logoSourceMode.value = settings.site_logo_url.startsWith('data:image/') ? 'local' : 'url'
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
  if (!siteName.value.trim()) {
    ElMessage.warning('请填写网站名称')
    return
  }
  saving.value = true
  try {
    const settings: SystemManagementSettings = {
      site_name: siteName.value,
      site_logo_url: siteLogoUrl.value,
      relogin_timeout_hours: reloginTimeoutHours.value,
      position_monthly_quotas: {
        super_admin: superAdminQuota.value,
        manager: managerQuota.value,
        team_leader: teamLeaderQuota.value,
        operator: operatorQuota.value
      }
    }
    await saveSystemManagementSettings(settings)
    await appStore.loadPublicSettings(true)
    appStore.applyTabTitle('系统设置')
    ElMessage.success('系统设置已保存')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存失败')
  } finally {
    saving.value = false
  }
}

function handleLogoModeChange(mode: string | number | boolean | undefined) {
  logoSourceMode.value = mode === 'local' ? 'local' : 'url'
  if (logoSourceMode.value === 'url' && siteLogoUrl.value.startsWith('data:image/')) {
    siteLogoUrl.value = ''
  }
}

function chooseLogoFile() {
  logoFileInput.value?.click()
}

function clearLogo() {
  siteLogoUrl.value = ''
  if (logoFileInput.value) logoFileInput.value.value = ''
}

async function handleLogoFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) {
    ElMessage.warning('请选择图片文件')
    return
  }
  if (file.size > 5 * 1024 * 1024) {
    ElMessage.warning('Logo 原图不能超过 5 MB')
    return
  }

  logoProcessing.value = true
  try {
    siteLogoUrl.value = await normalizeLogoImage(file)
    logoSourceMode.value = 'local'
    ElMessage.success('Logo 已读取，保存设置后全站生效')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : 'Logo 图片处理失败')
  } finally {
    logoProcessing.value = false
  }
}

async function normalizeLogoImage(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error('无法读取该图片，请更换文件'))
      element.src = objectUrl
    })
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error('图片尺寸无效')
    }

    const maxEdge = 256
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('浏览器无法处理该图片')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/webp', 0.88)
  } finally {
    URL.revokeObjectURL(objectUrl)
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
            <div class="field-help">
              同一个名称用于浏览器标签、登录页和系统内的网站名称展示。
            </div>
          </el-form-item>
          <el-form-item label="Logo 图片">
            <div class="logo-setting">
              <div class="logo-setting-main">
                <el-radio-group
                  v-model="logoSourceMode"
                  size="small"
                  @change="handleLogoModeChange"
                >
                  <el-radio-button value="url">图片 URL</el-radio-button>
                  <el-radio-button value="local">本地上传</el-radio-button>
                </el-radio-group>

                <div v-if="logoSourceMode === 'url'" class="logo-source-row">
                  <el-input
                    v-model="siteLogoUrl"
                    clearable
                    placeholder="https://example.com/logo.png"
                  />
                </div>
                <div v-else class="logo-source-row">
                  <input
                    ref="logoFileInput"
                    class="logo-file-input"
                    type="file"
                    accept="image/*"
                    @change="handleLogoFile"
                  />
                  <el-button :icon="Upload" :loading="logoProcessing" @click="chooseLogoFile">
                    选择本地图片
                  </el-button>
                  <span class="logo-file-state">
                    {{ siteLogoUrl.startsWith('data:image/') ? '本地图片已读取' : 'PNG、JPG、WebP、SVG，最大 5 MB' }}
                  </span>
                  <el-button v-if="siteLogoUrl" text @click="clearLogo">清除</el-button>
                </div>
                <div class="field-help">
                  Logo 会同步用于首页、侧栏、登录页和浏览器标签图标；未设置时显示网站名称前两个字符。
                </div>
              </div>
              <span class="logo-preview-box">
                <SiteLogo :src="siteLogoUrl" :text="logoPreviewText" />
              </span>
            </div>
          </el-form-item>
        </el-form>
      </section>

      <section class="setting-section quota-section">
        <div class="section-title">职位月度总额度</div>
        <div class="section-intro">
          新任务提交时按职位额度校验。已使用额度包含完成任务的实际成本和进行中任务的预估成本；
          当前月额度不足时，运营和组长向同部门主管申请，主管向管理员申请；
          管理员不进入审批流程，需要额度时直接调整本页中的职位月度总额度。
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

.logo-setting {
  display: flex;
  width: min(760px, 100%);
  align-items: center;
  gap: 18px;
}

.logo-setting-main {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 10px;
}

.logo-source-row {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.logo-file-input {
  display: none;
}

.logo-file-state {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: #909399;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.logo-preview-box {
  display: inline-flex;
  width: 72px;
  height: 72px;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid #dfe4ea;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 6px 16px rgba(29, 68, 112, 0.1);
  padding: 8px;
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

  .logo-setting {
    align-items: flex-start;
    flex-direction: column-reverse;
  }

  .card-head {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>
