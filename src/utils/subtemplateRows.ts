export interface SubtemplateDisplayRow {
  key: string
  id: string | null
  name: string
}

export interface SubtemplateTemplateRef {
  id: string
  name: string
  parent_id: string | null
  sort_order: number
}

export interface DetailSubtemplateContext {
  template_id: string | null
  subtemplate_ids?: string[] | null
  image_count?: number | null
  requested_asset_types?: string[] | null
}

/**
 * 任务详情图片明细行：
 * 1. 优先展示母模板下的全部子模板，并补齐历史任务里不在当前母模板中的已选子项；
 * 2. 模板列表暂时不可用或缓存缺少子项时，仍按任务保存的 subtemplate_ids 建行，
 *    保留真实 ID，确保自定义要求和历史 AI 指令都能正确读取。
 */
export function buildDetailSubtemplateRows(
  detail: DetailSubtemplateContext,
  templates: SubtemplateTemplateRef[]
): SubtemplateDisplayRow[] {
  const requestedTypes = detail.requested_asset_types?.length
    ? detail.requested_asset_types
    : ['image']
  if (!requestedTypes.includes('image')) return []

  const templateById = new Map(templates.map((template) => [template.id, template]))
  const selectedIds = [
    ...new Set((detail.subtemplate_ids ?? []).filter((id): id is string => Boolean(id)))
  ]
  const children = detail.template_id
    ? templates
        .filter((item) => item.parent_id === detail.template_id)
        .sort((a, b) => a.sort_order - b.sort_order)
    : []

  if (children.length) {
    const rows: SubtemplateDisplayRow[] = children.map((child) => ({
      key: child.id,
      id: child.id,
      name: child.name
    }))
    const known = new Set(rows.map((row) => row.id))
    for (const id of selectedIds) {
      if (known.has(id)) continue
      rows.push({ key: id, id, name: templateById.get(id)?.name ?? '子模板' })
      known.add(id)
    }
    return rows
  }

  if (selectedIds.length) {
    return selectedIds.map((id, index) => ({
      key: id,
      id,
      name: templateById.get(id)?.name ?? `图${index + 1}`
    }))
  }

  const count = Math.max(1, detail.image_count ?? 0)
  return Array.from({ length: count }, (_, index) => ({
    key: `__image_${index + 1}`,
    id: null,
    name: `图${index + 1}`
  }))
}
