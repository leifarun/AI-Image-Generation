import type { VxeGlobalRendererHandles } from 'vxe-table'

/** 任务状态统一配置：value 对应数据库枚举，供列表、详情、筛选共用 */
export interface TaskStatusDef {
  value: string
  label: string
  /** Element Plus tag 类型 */
  type: 'info' | 'primary' | 'warning' | 'success' | 'danger'
}

export const TASK_STATUS_LIST: TaskStatusDef[] = [
  { value: 'pending_fetch', label: '等待运行', type: 'primary' },
  { value: 'queued', label: '等待运行', type: 'primary' },
  { value: 'generating', label: '等待运行', type: 'primary' },
  { value: 'partial_success', label: '部分成功', type: 'warning' },
  { value: 'partial_failure', label: '部分失败', type: 'danger' },
  { value: 'succeeded', label: '运行成功', type: 'success' },
  { value: 'failed', label: '运行失败', type: 'danger' }
]

export const IMAGE_STATUS_LIST: TaskStatusDef[] = [
  { value: 'waiting', label: '等待运行', type: 'primary' },
  { value: 'succeeded', label: '运行成功', type: 'success' },
  { value: 'failed', label: '运行失败', type: 'danger' }
]

export const FETCH_FAILURE_REASON = '竞品资料抓取失败（反爬、ASIN 找不到、网络错误等）'

/** 仅失败任务展示失败原因。 */
export function getTaskFailureReason(
  status: string | null | undefined,
  errorMessage: string | null | undefined
): string {
  if (status === 'failed') return errorMessage ?? ''
  return ''
}

const STATUS_MAP = new Map([...TASK_STATUS_LIST, ...IMAGE_STATUS_LIST].map((s) => [s.value, s]))

export function getStatusDef(value: string | null | undefined): TaskStatusDef {
  return STATUS_MAP.get(value ?? '') ?? { value: value ?? '', label: value ?? '未知', type: 'info' }
}

export function getStatusLabel(value: string | null | undefined): string {
  return getStatusDef(value).label
}

export function getStatusType(value: string | null | undefined): TaskStatusDef['type'] {
  return getStatusDef(value).type
}
