import { describe, expect, it } from 'vitest'
import { assemblePrompt } from '@/utils/prompt'

const baseContext = {
  title: '商品标题',
  brand_name: '品牌',
  bullets: ['卖点一', '卖点二'],
  images: ['https://example.com/a.jpg'],
  compliance_redlines: '不得出现违规内容',
  all_selling_points: '补充卖点',
  image_count: 2,
  asin: 'B0TEST1234',
  marketplace: 'US',
  subtemplate_content: '子模板内容'
}

describe('指令组装', () => {
  it('替换基础占位符', () => {
    const prompt = assemblePrompt(
      '标题={{竞品标题}} 品牌={{竞品品牌名}} 数量={{图片数量}} 站点={{站点}}',
      baseContext
    )
    expect(prompt).toBe('标题=商品标题 品牌=品牌 数量=2 站点=US')
  })

  it('空模板时返回可用的兜底文案', () => {
    const prompt = assemblePrompt(null, baseContext)
    expect(prompt).toContain('商品标题')
    expect(prompt).toContain('品牌')
    expect(prompt).toContain('1. 卖点一')
  })

  it('支持嵌套占位符多轮展开', () => {
    const prompt = assemblePrompt(
      '红线={{违禁词合规红线}} 资料={{竞品资料}}',
      { ...baseContext, compliance_redlines: '红线含品牌={{竞品品牌名}}' }
    )
    expect(prompt).toContain('红线=红线含品牌=品牌')
  })
})
