/**
 * 图片模型站内计费与模型清单（前端与 process-task 共用，避免双份维护漂移）
 *
 * 豆包按输入图 + 输出图计费；4SAPI 按次计费。
 * Gemini C 系列使用 4SAPI 当前实际人民币单次价格。
 */
export interface DoubaoImagePrice {
  modelId: string
  label: string
  provider: 'doubao' | '4sapi' | 'gemini'
  billingMode: 'input_output' | 'per_call'
  outputPrice: number
  inputPrice: number
  inputFirstFree: boolean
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
    outputPrice: 0.24,
    inputPrice: 0,
    inputFirstFree: true
  },
  {
    modelId: 'gemini-3-pro-image-c',
    label: 'Gemini 3 Pro Image C',
    provider: 'gemini',
    billingMode: 'per_call',
    outputPrice: 0.36,
    inputPrice: 0,
    inputFirstFree: true
  },
  {
    modelId: 'gemini-nano-banana-2.1-c',
    label: 'Nano Banana 2.1 C',
    provider: 'gemini',
    billingMode: 'per_call',
    outputPrice: 0.24,
    inputPrice: 0,
    inputFirstFree: true
  }
]

export const DOUBAO_IMAGE_PRICES = IMAGE_MODEL_PRICES.filter(
  (item) => item.provider === 'doubao'
)

export const FALLBACK_DOUBAO_MODEL_ID = 'doubao-seedream-5-5-261028'

export const MAX_REFERENCE_IMAGES = 10

export const FOURS_API_OPENAI_IMAGE_MODEL_IDS = [
  'gpt-image-2.6-flare-c',
  'gpt-image-2.6-sunburst-c'
]

export const FOURS_API_GEMINI_IMAGE_MODEL_IDS = [
  'gemini-3.1-flash-image-c',
  'gemini-3-pro-image-c',
  'gemini-nano-banana-2.1-c'
]

/** A+ 全宽长图相关常量：前端与 Edge Function 共用。 */
export const APLUS_DEFAULT_MODEL_ID = 'gemini-nano-banana-2.1-c'

export const APLUS_IMAGE_SIZES = ['1K', '2K', '4K'] as const

export type AplusImageSize = (typeof APLUS_IMAGE_SIZES)[number]

export const DEFAULT_APLUS_IMAGE_SIZE: AplusImageSize = '2K'

export const DEFAULT_APLUS_TEMPLATE = [
  '请生成一张完整的亚马逊 A+ 宣传长图，目标尺寸为 1464×3600 像素（宽 1464，高 3600）。',
  '',
  '【竞品品牌】',
  '{{竞品品牌名}}',
  '',
  '【竞品标题】',
  '{{竞品标题}}',
  '',
  '【竞品五点描述】',
  '{{竞品五点描述}}',
  '',
  '【竞品卖点补充】',
  '{{竞品卖点补充}}',
  '',
  '【A+ 设计说明】',
  '{{A+设计说明}}',
  '',
  '【违禁词合规红线】',
  '{{违禁词合规红线}}',
  '',
  '设计要求：',
  '1. 画面完整统一，构图专业、留白合理；',
  '2. 文字清晰易读，避免大段文字；',
  '3. 风格为高级电商营销视觉。'
].join('\n')

export const DEFAULT_APLUS_COMPLIANCE_REDLINES =
  '禁止使用“最、第一、100%、永久、根治”等绝对化或无法证实的表述；禁止医疗功效承诺；禁止虚假对比；严格遵守亚马逊商品页面与广告内容规范。'

/** 按模型 ID 查找单价；未知模型回退到 Seedream 5.5。 */
export function getImageModelPrice(modelId: string | null | undefined): DoubaoImagePrice {
  const id = (modelId ?? '').trim()
  const exact = IMAGE_MODEL_PRICES.find((item) => item.modelId === id)
  if (exact) return exact
  const byPrefix = IMAGE_MODEL_PRICES.find((item) =>
    id.startsWith(item.modelId.replace(/-\d{4,}$/, ''))
  )
  return byPrefix ?? IMAGE_MODEL_PRICES[0]
}
