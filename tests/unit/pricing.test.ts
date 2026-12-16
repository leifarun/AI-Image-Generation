import { describe, expect, it } from 'vitest'
import {
  calcActualCost,
  calcImageCost,
  estimateTaskCost,
  getDoubaoImagePrice
} from '@/constants/pricing'

describe('模型定价', () => {
  it('Gemini C 系列按实际人民币单次价格计费', () => {
    expect(getDoubaoImagePrice('gemini-3.1-flash-image-c').outputPrice).toBe(0.24)
    expect(getDoubaoImagePrice('gemini-3-pro-image-c').outputPrice).toBe(0.24)
    const nanoBanana3 = getDoubaoImagePrice('gemini-nano-banana-3-c')
    expect(nanoBanana3.provider).toBe('gemini')
    expect(nanoBanana3.billingMode).toBe('per_call')
    expect(nanoBanana3.outputPrice).toBe(0.24)
    expect(getDoubaoImagePrice('gemini-nano-banana-2.1-c').outputPrice).toBe(0.24)
  })

  it('按次计费模型不计算参考图输入成本', () => {
    expect(calcImageCost('gemini-3-pro-image-c', 10)).toBe(0.24)
    expect(calcImageCost('gpt-image-2.6-flare-c', 9)).toBe(0.16)
    expect(calcImageCost('gpt-image-2.6-sunburst-c', 9)).toBe(0.2)
  })

  it('未知模型回退到默认豆包模型', () => {
    expect(getDoubaoImagePrice('unknown-model').modelId).toBe('doubao-seedream-5-5-261028')
  })

  it('预估成本正确计算按次与输入输出两类模型', () => {
    const perCall = estimateTaskCost('gemini-3.1-flash-image-c', 3, 10)
    expect(perCall.totalMin).toBe(0.72)
    expect(perCall.totalMax).toBe(0.72)

    const doubao = estimateTaskCost('doubao-seedream-5-5-261028', 1, 10)
    expect(doubao.perImageMin).toBe(0.13)
    expect(doubao.perImageMax).toBe(0.63)
  })

  it('实际成本按逐张模型累计', () => {
    const total = calcActualCost(
      ['gemini-3.1-flash-image-c', 'gpt-image-2.6-sunburst-c'],
      [10, 10]
    )
    expect(total).toBe(0.44)
  })
})
