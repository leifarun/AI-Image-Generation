import type { AssetType, TaskRow } from '@/api/tasks'
import { TASK_WAITING_STATUSES } from '@/constants/task'

// 产品总状态只统计已经真正开放生成的模块。A+/视频上线前即使登记了
// requested_asset_types，也不应影响图片项目的完成度和总状态。
const IMPLEMENTED_ASSET_TYPES = new Set<AssetType>(['image'])

export function requestedAssets(row: TaskRow): AssetType[] {
  return row.requested_asset_types?.length ? row.requested_asset_types : ['image']
}

export function hasRequestedAsset(row: TaskRow, type: AssetType): boolean {
  return requestedAssets(row).includes(type)
}

export function imageProjectStatus(row: TaskRow): string {
  const status = row.display_status || row.status
  if (
    status === 'waiting' ||
    TASK_WAITING_STATUSES.includes(status as (typeof TASK_WAITING_STATUSES)[number])
  ) {
    return 'waiting'
  }
  if (
    status === 'succeeded' ||
    status === 'failed' ||
    status === 'partial_success' ||
    status === 'partial_failure'
  ) {
    return status
  }
  return 'waiting'
}

export function aplusProjectStatus(row: TaskRow): string {
  const status = row.aplus_status
  if (!status) return 'pending_dev'
  if (status === 'queued' || status === 'generating') return 'waiting'
  if (status === 'succeeded' || status === 'failed') return status
  return 'pending_dev'
}

export function projectStatus(row: TaskRow, type: AssetType): string | null {
  if (!hasRequestedAsset(row, type)) return null
  if (type === 'image') return imageProjectStatus(row)
  if (type === 'aplus') return aplusProjectStatus(row)
  return 'pending_dev'
}

export function enabledProjectStatuses(row: TaskRow): string[] {
  return requestedAssets(row)
    .filter((type) => IMPLEMENTED_ASSET_TYPES.has(type))
    .map((type) => projectStatus(row, type))
    .filter((status): status is string => Boolean(status))
}

export function productOverallStatus(row: TaskRow): string {
  const statuses = enabledProjectStatuses(row)
  if (statuses.includes('waiting')) return 'waiting'
  const failed = statuses.filter((status) => status === 'failed' || status === 'partial_failure')
  if (failed.length) return failed.length === statuses.length ? 'failed' : 'partial_failure'
  if (statuses.length && statuses.every((status) => status === 'succeeded')) return 'succeeded'
  if (statuses.includes('pending_dev')) return 'pending_dev'
  if (statuses.includes('partial_success')) return 'partial_success'
  return 'waiting'
}

export function productProgress(row: TaskRow): { done: number; total: number } {
  const statuses = enabledProjectStatuses(row)
  return {
    done: statuses.filter((status) => status === 'succeeded').length,
    total: statuses.length
  }
}
