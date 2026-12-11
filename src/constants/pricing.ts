/**
 * 图片模型站内计费配置（元/张）
 *
 * 豆包按输入图 + 输出图计费；4SAPI 按次计费。
 * Gemini C 系列人民币价格按 4SAPI 当前页面美元单次价、按 7.25 汇率向上取整，
 * 仅用于预计费用与额度预占，实际扣费以 4SAPI 账单为准。
 */
export interface DoubaoImagePrice {
  modelId: string
  label: string
  /** 模型供应商 */
  provider: 'doubao' | '4sapi' | 'gemini'
  /** input_output：输入图+输出图计费；per_call：每次固定价格 */
  billingMode: 'input_output' | 'per_call'
  /** 单张输出图价格 */
  outputPrice: number
  /** 单张输入参考图价格（0 表示免费） */
  inputPrice: number
  /** 是否首张输入图免费（Seedream 5.0 Pro 规则） */
  inputFirstFree: boolean
  /** 4SAPI 页面展示的美元单次价格，仅用于说明和价格追溯 */
  sourcePriceUsd?: number
}

export const IMAGE_MODEL_PRICES: DoubaoImagePrice[] = [
  {
    modelId: 'doubao-seedream-5-5-261028',
    label: 'Seedream 5.5',
    provider: 'doubao',
    billingMode: 'input_output',
    outputPrice: 0.13,
    inputPrice: 0.05,
    inputFirstFree: false
  },
  {
    modelId: 'doubao-seedream-5-0-pro-260628',
    label: 'Seedream 5.0 Pro',
    provider: 'doubao',
    billingMode: 'input_output',
    outputPrice: 0.3,
    inputPrice: 0.02,
    inputFirstFree: true
  },
  {
    modelId: 'doubao-seedream-5-0-flash-260915',
    label: 'Seedream 5.0 Flash',
    provider: 'doubao',
    billingMode: 'input_output',
    outputPrice: 0.12,
    inputPrice: 0,
    inputFirstFree: false
  },
  {
    modelId: 'gpt-image-2.6-flare-c',
    label: 'GPT Image 2.6 Flare',
    provider: '4sapi',
    billingMode: 'per_call',
    outputPrice: 0.2,
    inputPrice: 0,
    inputFirstFree: true
  },
  {
    modelId: 'gpt-image-2.6-sunburst-c',
    label: 'GPT Image 2.6 Sunburst',
    provider: '4sapi',
    billingMode: 'per_call',
    outputPrice: 0.25,
    inputPrice: 0,
    inputFirstFree: true
  },
  {
    modelId: 'gemini-3.1-flash-image-c',
    label: 'Gemini 3.1 Flash Image C',
    provider: 'gemini',
    billingMode: 'per_call',
    outputPrice: 0.25,
    inputPrice: 0,
    inputFirstFree: true,
    sourcePriceUsd: 0.034
  },
  {
    modelId: 'gemini-3-pro-image-c',
    label: 'Gemini 3 Pro Image C',
    provider: 'gemini',
    billingMode: 'per_call',
    outputPrice: 0.37,
    inputPrice: 0,
    inputFirstFree: true,
    sourcePriceUsd: 0.051
  },
  {
    modelId: 'gemini-nano-banana-2.1-c',
    label: 'Nano Banana 2.1 C',
    provider: 'gemini',
    billingMode: 'per_call',
    outputPrice: 0.25,
    inputPrice: 0,
    inputFirstFree: true,
    sourcePriceUsd: 0.034
  }
]

export const DOUBAO_IMAGE_PRICES = IMAGE_MODEL_PRICES.filter(
  (item) => item.provider === 'doubao'
)

export const FALLBACK_DOUBAO_MODEL_ID = 'doubao-seedream-5-5-261028'

/** Seedream 5.5 / 5.0 系列单次最多附带 10 张参考图 */
export const MAX_REFERENCE_IMAGES = 10

/** 按模型 ID 查找单价；未知模型回退到 Seedream 5.5 */
export function getDoubaoImagePrice(modelId: string | null | undefined): DoubaoImagePrice {
  const id = (modelId ?? '').trim()
  const exact = IMAGE_MODEL_PRICES.find((item) => item.modelId === id)
  if (exact) return exact

  const byPrefix = IMAGE_MODEL_PRICES.find((item) => id.startsWith(item.modelId.replace(/-\d{4,}$/, '')))
  return byPrefix ?? IMAGE_MODEL_PRICES[0]
}

/** 将模型 ID 转成界面标签；未知模型保留原始 ID，避免误标成其他模型。 */
export function formatDoubaoModelLabel(modelId: string | null | undefined): string {
  const id = (modelId ?? '').trim()
  if (!id) return '—'
  const exact = IMAGE_MODEL_PRICES.find((item) => item.modelId === id)
  return exact?.label ?? id
}

export function getImageModelProviderLabel(price: DoubaoImagePrice): string {
  if (price.provider === 'doubao') return '豆包'
  if (price.provider === 'gemini') return '4SAPI Gemini'
  return '4SAPI'
}

/** 单张参考图输入成本（考虑首张免费规则） */
export function calcReferenceInputCost(price: DoubaoImagePrice, referenceCount: number): number {
  if (price.billingMode === 'per_call') return 0
  const count = Math.max(0, Math.min(referenceCount, MAX_REFERENCE_IMAGES))
  if (count <= 0 || price.inputPrice <= 0) return 0
  const billable = price.inputFirstFree ? count - 1 : count
  return Math.max(0, billable) * price.inputPrice
}

export interface TaskCostEstimate {
  perImageMin: number
  perImageMax: number
  totalMin: number
  totalMax: number
}

export function estimateTaskCost(
  modelId: string | null | undefined,
  imageCount: number,
  referenceCount = 0,
  outputWidth = 1600,
  outputHeight = 1600
): TaskCostEstimate {
  const price = getDoubaoImagePrice(modelId)
  const count = Math.max(0, imageCount)
  const referenceMax = Math.min(referenceCount || MAX_REFERENCE_IMAGES, MAX_REFERENCE_IMAGES)
  if (price.billingMode === 'per_call') {
    const total = roundMoney(price.outputPrice * count)
    return {
      perImageMin: roundMoney(price.outputPrice),
      perImageMax: roundMoney(price.outputPrice),
      totalMin: total,
      totalMax: total
    }
  }
  const referencePixels = 1600 * 1600
  const outputPixels = Math.max(0, outputWidth) * Math.max(0, outputHeight)
  const sizeFactor = outputPixels > 0
    ? Math.max(0.25, Math.round((outputPixels / referencePixels) * 100) / 100)
    : 1
  const outputPrice = roundMoney(price.outputPrice * sizeFactor)

  const perImageMin = outputPrice
  const perImageMax = outputPrice + calcReferenceInputCost(price, referenceMax)

  return {
    perImageMin: roundMoney(perImageMin),
    perImageMax: roundMoney(perImageMax),
    totalMin: roundMoney(perImageMin * count),
    totalMax: roundMoney(perImageMax * count)
  }
}

export function formatCostRange(estimate: TaskCostEstimate): string {
  if (estimate.totalMin === estimate.totalMax) {
    return `约 ¥${estimate.totalMin.toFixed(2)}`
  }
  return `约 ¥${estimate.totalMin.toFixed(2)} ~ ¥${estimate.totalMax.toFixed(2)}`
}

/** 单张结果成本：输出图 + 该次实际使用的参考图输入成本 */
export function calcImageCost(
  model: string | null | undefined,
  referenceCount = 0
): number {
  const price = getDoubaoImagePrice(model)
  if (price.billingMode === 'per_call') return roundMoney(price.outputPrice)
  return roundMoney(price.outputPrice + calcReferenceInputCost(price, referenceCount))
}

/** 已生成图片的实际成本：逐张累加输出图与参考图输入成本 */
export function calcActualCost(
  models: Array<string | null | undefined> | null | undefined,
  referenceCounts: Array<number | null | undefined> | null | undefined = []
): number {
  const list = (models ?? []).filter((m): m is string => Boolean(m))
  const total = list.reduce(
    (sum, model, index) => sum + calcImageCost(model, Number(referenceCounts?.[index] ?? 0)),
    0
  )
  return roundMoney(total)
}

export function formatMoney(value: number): string {
  return `¥${value.toFixed(2)}`
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}
