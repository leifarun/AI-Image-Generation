export interface PromptContext {
  title: string
  brand_name: string
  bullets: string[]
  images: string[]
  compliance_redlines: string
  all_selling_points: string
  image_count: number
  asin: string
  marketplace: string
  subtemplate_content: string
  custom_note?: string
  correction_image?: string
}

/** 与后端 process-task 保持一致的占位符替换逻辑。 */
export function assemblePrompt(template: string | null, ctx: PromptContext): string {
  const imageText = ctx.images.filter(Boolean).join('\n')
  const bulletText = ctx.bullets.length
    ? ctx.bullets.map((item, index) => `${index + 1}. ${item}`).join('\n')
    : ''
  const sellingText = ctx.all_selling_points || ''
  const complianceText = ctx.compliance_redlines || ''
  const subtemplateText = ctx.subtemplate_content || ''

  const data: Record<string, string> = {
    '图片数量': String(ctx.image_count),
    '竞品图片': imageText,
    '竞品标题': ctx.title,
    '竞品品牌名': ctx.brand_name,
    '竞品五点描述': bulletText,
    '竞品卖点补充': sellingText,
    '竞品资料': `【竞品图片】\n${imageText}\n【竞品标题】\n${ctx.title}\n【竞品品牌名】\n${ctx.brand_name}\n【竞品五点描述】\n${bulletText}\n【竞品卖点补充】\n${sellingText}`,
    '子模板内容': subtemplateText,
    '指定子模版': subtemplateText,
    '指定子模板': subtemplateText,
    '违禁词合规红线': complianceText,
    '自定义要求': ctx.custom_note ?? '',
    '纠正参考图': ctx.correction_image ?? '',
    'ASIN': ctx.asin,
    '站点': ctx.marketplace
  }

  if (!template) {
    return `请根据以下竞品资料生成营销图：\n\n【竞品标题】\n${ctx.title || '（无）'}\n\n【竞品品牌名】\n${ctx.brand_name || '（无）'}\n\n【竞品五点描述】\n${bulletText || '（无）'}\n\n【竞品卖点补充】\n${sellingText || '（无）'}\n\n【违禁词合规红线】\n${complianceText || '（无）'}`
  }

  const variablePattern = /\{\{(图片数量|竞品图片|竞品标题|竞品品牌名|竞品五点描述|竞品卖点补充|竞品资料|子模板内容|指定子模版|指定子模板|违禁词合规红线|自定义要求|纠正参考图|ASIN|站点)\}\}/g
  let resolved = template
  for (let pass = 0; pass < 4; pass++) {
    const next = resolved.replace(variablePattern, (_, key: string) => data[key] ?? '')
    if (next === resolved) break
    resolved = next
  }
  return resolved
}
