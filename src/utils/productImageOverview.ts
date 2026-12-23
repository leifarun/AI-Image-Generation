import { getResultOriginalPath, getResultThumbnailPath } from '@/utils/taskImage'

export interface ProductImageResult {
  id: string
  subtemplate_id: string | null
  status: string
  image_path?: string | null
  thumbnail_path?: string | null
}

export interface ProductImageTemplate {
  id: string
  name: string
}

export interface ProductImageOverviewItem {
  key: string
  resultId: string
  name: string
  thumbnailPath: string
  originalPath: string
}

interface BuildProductImageOverviewInput {
  selectedSubtemplateIds?: string[] | null
  templates: ProductImageTemplate[]
  results: ProductImageResult[]
}

/**
 * 产品详情“图片区域”只展示本任务当前选中子模板的成功生成结果。
 * 不按模板列表补空行，也不展示改模板前遗留的旧结果，避免同一张图被重复展示。
 */
export function buildProductImageOverview({
  selectedSubtemplateIds,
  templates,
  results
}: BuildProductImageOverviewInput): {
  items: ProductImageOverviewItem[]
  failedCount: number
} {
  const selectedIds = [
    ...new Set((selectedSubtemplateIds ?? []).filter((id): id is string => Boolean(id)))
  ]
  const selectedSet = new Set(selectedIds)
  const templateNameById = new Map(templates.map((template) => [template.id, template.name]))
  const succeeded = results.filter(
    (result) => result.status === 'succeeded' && Boolean(getResultThumbnailPath(result))
  )

  const toItem = (
    result: ProductImageResult,
    index: number,
    subtemplateId?: string | null
  ): ProductImageOverviewItem => {
    const resolvedSubtemplateId = subtemplateId ?? result.subtemplate_id
    return {
      key: result.id,
      resultId: result.id,
      name:
        (resolvedSubtemplateId ? templateNameById.get(resolvedSubtemplateId) : undefined) ??
        `图${index + 1}`,
      thumbnailPath: getResultThumbnailPath(result) as string,
      originalPath: getResultOriginalPath(result) ?? ''
    }
  }

  if (selectedIds.length) {
    const items: ProductImageOverviewItem[] = []
    const usedResultIds = new Set<string>()

    selectedIds.forEach((subtemplateId, index) => {
      const matched = succeeded.find(
        (result) => result.subtemplate_id === subtemplateId && !usedResultIds.has(result.id)
      )
      if (!matched) return
      usedResultIds.add(matched.id)
      items.push(toItem(matched, index, subtemplateId))
    })

    // 兼容早期没有 subtemplate_id 的结果：只在当前选中项尚无结果时按顺序补齐。
    if (items.length < selectedIds.length) {
      for (const [index, result] of succeeded.entries()) {
        if (items.length >= selectedIds.length) break
        if (result.subtemplate_id || usedResultIds.has(result.id)) continue
        usedResultIds.add(result.id)
        items.push(toItem(result, index))
      }
    }

    const failedCount = results.filter(
      (result) =>
        result.status === 'failed' &&
        (!result.subtemplate_id || selectedSet.has(result.subtemplate_id))
    ).length
    return { items, failedCount }
  }

  const items = succeeded
    .filter((result, index, list) => list.findIndex((entry) => entry.id === result.id) === index)
    .map((result, index) => toItem(result, index))
  return {
    items,
    failedCount: results.filter((result) => result.status === 'failed').length
  }
}
