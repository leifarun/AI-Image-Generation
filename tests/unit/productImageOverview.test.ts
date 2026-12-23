import { describe, expect, it } from 'vitest'
import { buildProductImageOverview } from '@/utils/productImageOverview'
import type { ProductImageResult, ProductImageTemplate } from '@/utils/productImageOverview'

const templates: ProductImageTemplate[] = [
  { id: 'a', name: '首图' },
  { id: 'b', name: '卖点图' }
]

function result(
  id: string,
  subtemplate_id: string | null,
  status = 'succeeded'
): ProductImageResult {
  return {
    id,
    subtemplate_id,
    status,
    image_path: status === 'succeeded' ? `neon://task-results/${id}.jpg` : null,
    thumbnail_path: status === 'succeeded' ? `neon://task-results/${id}-thumb.jpg` : null
  }
}

describe('产品详情图片区域', () => {
  it('只展示当前任务选中的子模板结果，不重复展示历史或竞品参考结果', () => {
    const overview = buildProductImageOverview({
      selectedSubtemplateIds: ['a', 'b'],
      templates,
      results: [
        result('old-a', 'old-a'),
        result('old-b', 'old-b'),
        result('current-a', 'a'),
        result('current-b', 'b')
      ]
    })

    expect(overview.items.map((item) => item.resultId)).toEqual(['current-a', 'current-b'])
    expect(overview.items.map((item) => item.name)).toEqual(['首图', '卖点图'])
  })

  it('模板缓存缺少子模板时仍只按任务选中项展示一次', () => {
    const overview = buildProductImageOverview({
      selectedSubtemplateIds: ['a', 'b'],
      templates: [],
      results: [result('current-a', 'a'), result('current-b', 'b')]
    })

    expect(overview.items).toHaveLength(2)
    expect(overview.items.map((item) => item.resultId)).toEqual(['current-a', 'current-b'])
    expect(overview.items.map((item) => item.name)).toEqual(['图1', '图2'])
  })

  it('忽略失败结果，并兼容早期没有 subtemplate_id 的成功结果', () => {
    const overview = buildProductImageOverview({
      selectedSubtemplateIds: ['a', 'b'],
      templates,
      results: [
        result('failed-a', 'a', 'failed'),
        result('legacy-success', null),
        result('stale-success', 'stale')
      ]
    })

    expect(overview.items.map((item) => item.resultId)).toEqual(['legacy-success'])
    expect(overview.failedCount).toBe(1)
  })
})
