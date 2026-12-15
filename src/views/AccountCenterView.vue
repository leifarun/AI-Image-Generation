<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { Key, Plus, Refresh, Select } from '@element-plus/icons-vue'
import {
  changeOwnPassword,
  fetchAccountCenter,
  fetchQuotaRequests,
  reviewQuotaRequest,
  submitQuotaRequest,
  type AccountCenterInfo,
  type QuotaRequestRow,
  type QuotaRequestStatus
} from '@/api/account'
import {
  formatMoney,
  positionLabel
} from '@/constants/account'
import { useUserStore } from '@/stores/user'
import { formatDateTime } from '@/utils/datetime'

const userStore = useUserStore()
const loading = ref(false)
const account = ref<AccountCenterInfo | null>(null)
const requests = ref<QuotaRequestRow[]>([])

const applyVisible = ref(false)
const applying = ref(false)
const applyForm = reactive({
  amount: 100,
  reason: ''
})

const reviewVisible = ref(false)
const reviewing = ref(false)
const reviewForm = reactive({
  request: null as QuotaRequestRow | null,
  approved: true,
  note: ''
})

const passwordFormRef = ref<FormInstance>()
const passwordSaving = ref(false)
const passwordForm = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: ''
})

const passwordRules: FormRules = {
  currentPassword: [{ required: true, message: '请输入当前密码', trigger: 'blur' }],
  newPassword: [
    { required: true, message: '请输入新密码', trigger: 'blur' },
    { min: 8, max: 72, message: '密码需为 8~72 个字符', trigger: 'blur' }
  ],
  confirmPassword: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    {
      validator: (_rule, value, callback) => {
        if (value !== passwordForm.newPassword) callback(new Error('两次输入的新密码不一致'))
        else callback()
      },
      trigger: 'blur'
    }
  ]
}

const pendingApprovals = computed(() =>
  requests.value.filter((item) => item.can_review)
)

const totalQuota = computed(
  () => Number(account.value?.monthly_quota ?? 0) + Number(account.value?.extra_quota ?? 0)
)

const quotaPercent = computed(() => {
  if (!totalQuota.value) return 0
  return Number(
    Math.min(
      100,
      Math.max(0, (Number(account.value?.used_quota ?? 0) / totalQuota.value) * 100)
    ).toFixed(2)
  )
})

function formatQuotaPercent(percent: number): string {
  return `${Number(percent).toFixed(2)}%`
}

const canApply = computed(() => account.value?.position !== 'super_admin')

const approvalTargetText = computed(() => {
  if (account.value?.position === 'manager') return '管理员'
  if (account.value?.position === 'operator' || account.value?.position === 'team_leader') {
    return '同部门主管'
  }
  return '审批人'
})

async function load() {
  loading.value = true
  try {
    const [profile, rows] = await Promise.all([fetchAccountCenter(), fetchQuotaRequests()])
    account.value = profile
    requests.value = rows
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '账号中心加载失败')
  } finally {
    loading.value = false
  }
}

function openApply() {
  applyForm.amount = 100
  applyForm.reason = ''
  applyVisible.value = true
}

async function submitApply() {
  if (!Number.isFinite(applyForm.amount) || applyForm.amount <= 0) {
    ElMessage.warning('请输入大于 0 的加量包金额')
    return
  }
  if (applyForm.reason.trim().length < 2) {
    ElMessage.warning('请填写申请原因')
    return
  }
  applying.value = true
  try {
    await submitQuotaRequest(applyForm.amount, applyForm.reason)
    ElMessage.success(`加量包申请已提交，等待${approvalTargetText.value}审批`)
    applyVisible.value = false
    await load()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '申请提交失败')
  } finally {
    applying.value = false
  }
}

function openReview(row: QuotaRequestRow, approved: boolean) {
  reviewForm.request = row
  reviewForm.approved = approved
  reviewForm.note = ''
  reviewVisible.value = true
}

async function submitReview() {
  if (!reviewForm.request) return
  reviewing.value = true
  try {
    await reviewQuotaRequest(
      reviewForm.request.id,
      reviewForm.approved,
      reviewForm.note
    )
    ElMessage.success(reviewForm.approved ? '已批准加量包' : '已驳回申请')
    reviewVisible.value = false
    await load()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '审批失败')
  } finally {
    reviewing.value = false
  }
}

async function savePassword() {
  const valid = await passwordFormRef.value?.validate().catch(() => false)
  if (!valid) return
  if (!userStore.user?.email) {
    ElMessage.error('当前账号缺少登录邮箱信息，请重新登录')
    return
  }

  passwordSaving.value = true
  try {
    await changeOwnPassword(
      userStore.user.email,
      passwordForm.currentPassword,
      passwordForm.newPassword
    )
    ElMessage.success('密码已修改')
    passwordForm.currentPassword = ''
    passwordForm.newPassword = ''
    passwordForm.confirmPassword = ''
    passwordFormRef.value?.clearValidate()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '修改密码失败')
  } finally {
    passwordSaving.value = false
  }
}

function statusText(status: QuotaRequestStatus): string {
  return {
    pending: '待审批',
    approved: '已批准',
    rejected: '已驳回',
    cancelled: '已取消'
  }[status]
}

function statusType(status: QuotaRequestStatus): 'warning' | 'success' | 'danger' | 'info' {
  const types: Record<QuotaRequestStatus, 'warning' | 'success' | 'danger' | 'info'> = {
    pending: 'warning',
    approved: 'success',
    rejected: 'danger',
    cancelled: 'info'
  }
  return types[status]
}

function openReviewFromRow(row: unknown, approved: boolean) {
  openReview(row as QuotaRequestRow, approved)
}

onMounted(load)
</script>

<template>
  <div class="account-page" v-loading="loading">
    <div class="page-head">
      <div>
        <div class="page-title">账号中心</div>
        <div class="page-sub">查看个人与组织信息、月度额度并管理登录密码</div>
      </div>
      <el-button :icon="Refresh" @click="load">刷新</el-button>
    </div>

    <div v-if="account" class="content-grid">
      <el-card shadow="never" class="profile-card">
        <template #header>
          <div class="section-head">
            <span>个人信息</span>
            <el-tag effect="plain">{{ positionLabel(account.position) }}</el-tag>
          </div>
        </template>
        <div class="profile-grid">
          <div class="profile-field">
            <span>登录 ID</span>
            <strong>{{ account.login_id }}</strong>
          </div>
          <div class="profile-field">
            <span>姓名</span>
            <strong>{{ account.name }}</strong>
          </div>
          <div class="profile-field">
            <span>部门</span>
            <strong>{{ account.department || '未设置' }}</strong>
          </div>
          <div class="profile-field">
            <span>小组</span>
            <strong>{{ account.work_group || '未设置' }}</strong>
          </div>
          <div class="profile-field">
            <span>职位</span>
            <strong>{{ positionLabel(account.position) }}</strong>
          </div>
          <div class="profile-field">
            <span>账号状态</span>
            <el-tag :type="account.status === 'active' ? 'success' : 'danger'" effect="plain">
              {{ account.status === 'active' ? '启用' : '已停用' }}
            </el-tag>
          </div>
        </div>
      </el-card>

      <el-card shadow="never" class="quota-card">
        <template #header>
          <div class="section-head">
            <span>{{ account.period_month.slice(0, 7) }} 月度额度</span>
            <el-button
              v-if="canApply"
              type="primary"
              size="small"
              :icon="Plus"
              @click="openApply"
            >
              申请加量包
            </el-button>
          </div>
        </template>
        <div class="quota-summary">
          <div>
            <span>总额度</span>
            <strong>{{ formatMoney(totalQuota) }}</strong>
          </div>
          <div>
            <span>已使用</span>
            <strong>{{ formatMoney(account.used_quota) }}</strong>
          </div>
          <div>
            <span>剩余额度</span>
            <strong :class="{ danger: Number(account.remaining_quota) <= 0 }">
              {{ formatMoney(account.remaining_quota) }}
            </strong>
          </div>
          <div>
            <span>本月加量包</span>
            <strong>{{ formatMoney(account.extra_quota) }}</strong>
          </div>
        </div>
        <el-progress
          :percentage="quotaPercent"
          :format="formatQuotaPercent"
          :stroke-width="10"
          :status="quotaPercent >= 100 ? 'exception' : undefined"
        />
        <div class="quota-note">
          职位基础额度 {{ formatMoney(account.monthly_quota) }}；已使用额度包含已完成任务的实际成本与进行中任务的预估成本。
        </div>
      </el-card>
    </div>

    <el-card v-if="pendingApprovals.length" shadow="never">
      <template #header>
        <div class="section-head">
          <span>待我审批</span>
          <el-badge :value="pendingApprovals.length" type="warning" />
        </div>
      </template>
      <el-table :data="pendingApprovals" row-key="id">
        <el-table-column prop="requester_name" label="申请人" width="120" />
        <el-table-column label="申请金额" width="120">
          <template #default="{ row }">{{ formatMoney(row.amount) }}</template>
        </el-table-column>
        <el-table-column prop="reason" label="申请原因" min-width="220" show-overflow-tooltip />
        <el-table-column label="提交时间" width="170">
          <template #default="{ row }">{{ formatDateTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="150" fixed="right">
          <template #default="{ row }">
            <el-button link type="success" @click="openReviewFromRow(row, true)">批准</el-button>
            <el-button link type="danger" @click="openReviewFromRow(row, false)">驳回</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="section-head">
          <span>加量包记录</span>
          <span class="section-count">{{ requests.length }} 条</span>
        </div>
      </template>
      <el-table :data="requests" row-key="id" stripe>
        <el-table-column label="申请人" width="110">
          <template #default="{ row }">
            {{ row.requester_name }}
            <el-tag v-if="row.user_id === account?.id" size="small" type="info">本人</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="金额" width="110">
          <template #default="{ row }">{{ formatMoney(row.amount) }}</template>
        </el-table-column>
        <el-table-column prop="reason" label="原因" min-width="220" show-overflow-tooltip />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)" effect="plain">
              {{ statusText(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="审批人" width="120">
          <template #default="{ row }">{{ row.reviewer_name || row.approver_name || '—' }}</template>
        </el-table-column>
        <el-table-column label="提交时间" width="170">
          <template #default="{ row }">{{ formatDateTime(row.created_at) }}</template>
        </el-table-column>
        <el-table-column prop="review_note" label="审批意见" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">{{ row.review_note || '—' }}</template>
        </el-table-column>
        <template #empty>
          <el-empty description="暂无加量包记录" :image-size="64" />
        </template>
      </el-table>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="section-head">
          <el-icon><Key /></el-icon>
          <span>修改密码</span>
        </div>
      </template>
      <el-form
        ref="passwordFormRef"
        :model="passwordForm"
        :rules="passwordRules"
        label-width="120px"
        class="password-form"
      >
        <el-form-item label="当前密码" prop="currentPassword">
          <el-input v-model="passwordForm.currentPassword" type="password" show-password />
        </el-form-item>
        <el-form-item label="新密码" prop="newPassword">
          <el-input v-model="passwordForm.newPassword" type="password" show-password />
        </el-form-item>
        <el-form-item label="确认新密码" prop="confirmPassword">
          <el-input v-model="passwordForm.confirmPassword" type="password" show-password />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="passwordSaving" :icon="Select" @click="savePassword">
            修改密码
          </el-button>
        </el-form-item>
      </el-form>
    </el-card>

    <el-dialog v-model="applyVisible" title="申请加量包" width="480px">
      <el-form label-position="top">
        <el-form-item label="申请金额（元）" required>
          <el-input-number
            v-model="applyForm.amount"
            :min="1"
            :max="100000"
            :step="50"
            controls-position="right"
          />
        </el-form-item>
        <el-form-item label="申请原因" required>
          <el-input
            v-model="applyForm.reason"
            type="textarea"
            :rows="4"
            maxlength="500"
            show-word-limit
            placeholder="请说明本月额度使用用途或不够用的原因"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="applyVisible = false">取消</el-button>
        <el-button type="primary" :loading="applying" @click="submitApply">提交申请</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="reviewVisible"
      :title="reviewForm.approved ? '批准加量包' : '驳回申请'"
      width="480px"
    >
      <div class="review-summary">
        <span>{{ reviewForm.request?.requester_name }}</span>
        <strong>{{ formatMoney(reviewForm.request?.amount) }}</strong>
        <p>{{ reviewForm.request?.reason }}</p>
      </div>
      <el-form label-position="top">
        <el-form-item label="审批意见">
          <el-input
            v-model="reviewForm.note"
            type="textarea"
            :rows="3"
            maxlength="300"
            show-word-limit
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="reviewVisible = false">取消</el-button>
        <el-button
          :type="reviewForm.approved ? 'success' : 'danger'"
          :loading="reviewing"
          @click="submitReview"
        >
          {{ reviewForm.approved ? '确认批准' : '确认驳回' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style lang="scss" scoped>
.account-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.page-head,
.section-head,
.quota-summary {
  display: flex;
  align-items: center;
}

.page-head,
.section-head {
  justify-content: space-between;
  gap: 12px;
}

.page-title {
  color: #303133;
  font-size: 16px;
  font-weight: 600;
}

.page-sub,
.section-count,
.quota-note {
  color: #909399;
  font-size: 12px;
}

.page-sub {
  margin-top: 4px;
}

.content-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(360px, 0.75fr);
  gap: 12px;
}

.profile-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-top: 1px solid #ebeef5;
  border-left: 1px solid #ebeef5;
}

.profile-field {
  display: flex;
  min-height: 64px;
  padding: 10px 12px;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  border-right: 1px solid #ebeef5;
  border-bottom: 1px solid #ebeef5;

  span {
    color: #909399;
    font-size: 11px;
  }

  strong {
    color: #303133;
    font-size: 13px;
    font-weight: 500;
  }
}

.quota-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 16px;

  > div {
    display: flex;
    padding: 12px;
    flex-direction: column;
    gap: 6px;
    border: 1px solid #ebeef5;
    border-radius: 6px;
    background: #fafbfc;
  }

  span {
    color: #909399;
    font-size: 11px;
  }

  strong {
    color: #2f6fa8;
    font-size: 18px;
  }

  .danger {
    color: #f56c6c;
  }
}

.quota-note {
  margin-top: 10px;
  line-height: 1.6;
}

.password-form {
  max-width: 560px;
}

.review-summary {
  margin-bottom: 16px;
  padding: 12px 14px;
  border-radius: 6px;
  background: #f5f7fa;

  span,
  strong {
    margin-right: 12px;
  }

  p {
    margin: 8px 0 0;
    color: #606266;
    line-height: 1.6;
  }
}

@media (max-width: 1050px) {
  .content-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 720px) {
  .profile-grid,
  .quota-summary {
    grid-template-columns: 1fr;
  }
}
</style>
