import { describe, expect, it } from 'vitest'
import { buildDetailSubtemplateRows } from '@/utils/subtemplateRows'

describe('任务详情图片明细行', () => {
  it('模板缓存缺少子项时仍保留任务子模板 ID，避免回退为通用指令', () => {
    const rows = buildDetailSubtemplateRows(
      {
        template_id: 'parent',
        subtemplate_ids: ['a', 'b'],
        image_count: 2,
        requested_asset_types: ['image']
      },
      [{ id: 'parent', name: '高质量强约束指令', parent_id: null, sort_order: 0 }]
    )

    expect(rows).toEqual([
      { key: 'a', id: 'a', name: '图1' },
      { key: 'b', id: 'b', name: '图2' }
    ])
  })

  it('正常加载母模板子项时补齐历史已选但已移出母模板的子项', () => {
    const rows = buildDetailSubtemplateRows(
      {
        template_id: 'parent',
        subtemplate_ids: ['a', 'legacy'],
        image_count: 2,
        requested_asset_types: ['image']
      },
      [
        { id: 'parent', name: '母模板', parent_id: null, sort_order: 0 },
        { id: 'a', name: '首图', parent_id: 'parent', sort_order: 1 },
        { id: 'b', name: '卖点图', parent_id: 'parent', sort_order: 2 },
        { id: 'legacy', name: '历史模板', parent_id: 'other', sort_order: 1 }
      ]
    )

    expect(rows.map((row) => [row.id, row.name])).toEqual([
      ['a', '首图'],
      ['b', '卖点图'],
      ['legacy', '历史模板']
    ])
  })

  it('极早期没有子模板 ID 的任务继续按图片数量显示占位行', () => {
    const rows = buildDetailSubtemplateRows(
      {
        template_id: 'parent',
        subtemplate_ids: [],
        image_count: 2,
        requested_asset_types: ['image']
      },
      []
    )

    expect(rows.map((row) => row.name)).toEqual(['图1', '图2'])
    expect(rows.every((row) => row.id === null)).toBe(true)
  })
})
