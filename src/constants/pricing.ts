import {
  APLUS_DEFAULT_MODEL_ID,
  DEFAULT_APLUS_COMPLIANCE_REDLINES,
  APLUS_IMAGE_SIZES,
  DEFAULT_APLUS_IMAGE_SIZE,
  DEFAULT_APLUS_TEMPLATE,
  DOUBAO_IMAGE_PRICES,
  FALLBACK_DOUBAO_MODEL_ID,
  IMAGE_MODEL_PRICES,
  MAX_REFERENCE_IMAGES,
  getImageModelPrice,
  type AplusImageSize,
  type DoubaoImagePrice
} from '../../supabase/functions/process-task/model-pricing'

export {
  APLUS_DEFAULT_MODEL_ID,
  DEFAULT_APLUS_COMPLIANCE_REDLINES,
  APLUS_IMAGE_SIZES,
  DEFAULT_APLUS_IMAGE_SIZE,
  DEFAULT_APLUS_TEMPLATE,
  DOUBAO_IMAGE_PRICES,
  FALLBACK_DOUBAO_MODEL_ID,
  IMAGE_MODEL_PRICES,
  MAX_REFERENCE_IMAGES,
  getImageModelPrice,
  type AplusImageSize,
  type DoubaoImagePrice
}

export function getDoubaoImagePrice(modelId: string | null | undefined): DoubaoImagePrice {
  return getImageModelPrice(modelId)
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
