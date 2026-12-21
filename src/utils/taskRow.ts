import type { AssetType, TaskRow } from '@/api/tasks'
import { formatDoubaoModelLabel } from '@/constants/pricing'
import { hasRequestedAsset } from '@/utils/projectStatus'
import { avgGenerationMs, diffMs, formatDurationMs } from '@/utils/datetime'

export function productImageUrls(row: TaskRow): string[] {
  return (row.product_images ?? []).filter(Boolean)
}

export function assetCount(row: TaskRow, type: AssetType): number {
  return hasRequestedAsset(row, type) ? 1 : 0
}

export function modelText(row: TaskRow): string {
  return formatDoubaoModelLabel(row.model || row.result_models?.[0])
}

export function initialImageCount(row: TaskRow): number {
  const initialCount = row.initial_subtemplate_ids?.length ?? 0
  return initialCount > 0 ? initialCount : Number(row.image_count ?? 0)
}

export function productDataSummary(row: TaskRow): string {
  const title = row.product_title?.trim() ?? ''
  const brand = row.brand_name?.trim() ?? ''
  const bulletCount = row.product_bullets?.length ?? 0
  const imageCount = row.product_images?.length ?? 0
  if (!title && !brand && !bulletCount && !imageCount) return '待抓取'
  const identity = [brand, title].filter(Boolean).join(' · ')
  if (identity) return identity
  return `五点 ${bulletCount} 条 / 图片 ${imageCount} 张`
}

export function firstGenerationText(row: TaskRow): string {
  return formatDurationMs(diffMs(row.first_started_at, row.first_completed_at))
}

export function firstQueueText(row: TaskRow): string {
  return formatDurationMs(diffMs(row.created_at, row.first_started_at))
}

export function avgText(row: TaskRow): string {
  return formatDurationMs(
    avgGenerationMs(
      row.first_started_at,
      row.first_completed_at,
      row.initial_subtemplate_ids?.length || row.image_count
    )
  )
}

export function galleryWidth(row: TaskRow): number {
  const count = Math.max(1, productImageUrls(row).length)
  return Math.min(820, Math.max(220, count * 104 + 16))
}
