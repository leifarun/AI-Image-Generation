import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'

dayjs.extend(utc)
dayjs.extend(timezone)

// 界面时区：默认北京时间，后续可改为企业/站点配置
export const UI_TIMEZONE = 'Asia/Shanghai'

/** 数据库存 UTC，界面按指定时区显示 */
export function formatDateTime(utcValue: string | null | undefined, pattern = 'YYYY-MM-DD HH:mm'): string {
  if (!utcValue) return '—'
  return dayjs.utc(utcValue).tz(UI_TIMEZONE).format(pattern)
}

export function formatDate(utcValue: string | null | undefined): string {
  return formatDateTime(utcValue, 'YYYY-MM-DD')
}

/** 把毫秒时长格式化为可读字符串（不足 1 分钟显示秒，超过 1 天显示天） */
export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
  const totalSeconds = Math.round(ms / 1000)
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (days > 0) return `${days}天${hours}小时${minutes}分`
  if (hours > 0) return `${hours}小时${minutes}分${seconds}秒`
  if (minutes > 0) return `${minutes}分${seconds}秒`
  return `${seconds}秒`
}

/** 两个 UTC 时间戳的毫秒差；任一缺失返回 null */
export function diffMs(
  start: string | null | undefined,
  end: string | null | undefined
): number | null {
  if (!start || !end) return null
  const startTime = Date.parse(start)
  const endTime = Date.parse(end)
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return null
  return endTime - startTime
}

/**
 * 等待时间：
 * - 状态为“等待运行”时用“当前时间 - 递交时间”，随页面刷新实时增长；
 * - 其它已结束状态用“结束时间 - 递交时间”。
 */
export function waitDurationMs(
  createdAt: string | null | undefined,
  completedAt: string | null | undefined,
  nowMs: number = Date.now(),
  isWaiting: boolean = false
): number | null {
  if (!createdAt) return null
  const start = Date.parse(createdAt)
  if (!Number.isFinite(start)) return null
  if (isWaiting) return Math.max(0, nowMs - start)
  return diffMs(createdAt, completedAt)
}

/** 平均生成时间 = (结束时间 - 生成时间) / 图片数量 */
export function avgGenerationMs(
  startedAt: string | null | undefined,
  completedAt: string | null | undefined,
  imageCount: number | null | undefined
): number | null {
  const total = diffMs(startedAt, completedAt)
  if (total == null) return null
  const count = Math.max(1, Number(imageCount) || 1)
  return total / count
}
