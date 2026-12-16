import { requireSupabase } from '@/api/supabase'
import {
  APLUS_DEFAULT_MODEL_ID,
  DEFAULT_APLUS_COMPLIANCE_REDLINES,
  DEFAULT_APLUS_IMAGE_SIZE,
  DEFAULT_APLUS_TEMPLATE,
  FALLBACK_DOUBAO_MODEL_ID
} from '@/constants/pricing'

export interface SystemSettings {
  max_concurrent_tasks: number
  default_image_model: string
  marketplaces: string[]
  output_width: number
  output_height: number
  output_format: 'jpeg' | 'png'
  output_max_mb: number
  reference_max_edge: number
  reference_jpeg_quality: number
  reference_max_total_mb: number
  max_competitor_images: number
  reference_image_limit: number
  auto_delete_days: number
}

export interface PositionMonthlyQuotas {
  super_admin: number
  manager: number
  team_leader: number
  operator: number
}

export interface PublicAppSettings {
  site_name: string
  site_logo_url: string
  relogin_timeout_hours: number
}

export interface SystemManagementSettings extends PublicAppSettings {
  position_monthly_quotas: PositionMonthlyQuotas
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  max_concurrent_tasks: 2,
  default_image_model: FALLBACK_DOUBAO_MODEL_ID,
  marketplaces: ['US', 'UK', 'DE', 'JP', 'CA', 'FR', 'IT', 'ES', 'AU', 'AE', 'SA'],
  output_width: 1600,
  output_height: 1600,
  output_format: 'jpeg',
  output_max_mb: 2,
  reference_max_edge: 800,
  reference_jpeg_quality: 88,
  reference_max_total_mb: 8,
  max_competitor_images: 9,
  reference_image_limit: 10,
  auto_delete_days: 30
}

export const DEFAULT_POSITION_QUOTAS: PositionMonthlyQuotas = {
  super_admin: 2000,
  manager: 1000,
  team_leader: 500,
  operator: 200
}

export const DEFAULT_PUBLIC_APP_SETTINGS: PublicAppSettings = {
  site_name: 'AI 图片工场',
  site_logo_url: '',
  relogin_timeout_hours: 12
}

interface SettingRow {
  key: string
  value: unknown
}

/** 读取管理员可调的系统参数，并为缺失项补上安全默认值 */
export async function fetchSystemSettings(): Promise<SystemSettings> {
  const supabase = requireSupabase()
  const { data, error } = await supabase.from('system_settings').select('key,value')
  if (error) throw new Error(error.message)

  const values = Object.fromEntries(
    ((data ?? []) as SettingRow[]).map((row) => [row.key, row.value])
  )

  return {
    max_concurrent_tasks: toPositiveInt(
      values.max_concurrent_tasks,
      DEFAULT_SYSTEM_SETTINGS.max_concurrent_tasks
    ),
    default_image_model:
      typeof values.default_image_model === 'string' && values.default_image_model.trim()
        ? values.default_image_model.trim()
        : typeof values.default_doubao_model === 'string' && values.default_doubao_model.trim()
          ? values.default_doubao_model.trim()
          : DEFAULT_SYSTEM_SETTINGS.default_image_model,
    marketplaces: Array.isArray(values.marketplaces)
      ? values.marketplaces.filter((item): item is string => typeof item === 'string')
      : DEFAULT_SYSTEM_SETTINGS.marketplaces,
    output_width: toNumberInRange(
      values.output_width,
      512,
      4096,
      DEFAULT_SYSTEM_SETTINGS.output_width
    ),
    output_height: toNumberInRange(
      values.output_height,
      512,
      4096,
      DEFAULT_SYSTEM_SETTINGS.output_height
    ),
    output_format: values.output_format === 'png' ? 'png' : 'jpeg',
    output_max_mb: toNumberInRange(
      values.output_max_mb,
      1,
      10,
      DEFAULT_SYSTEM_SETTINGS.output_max_mb
    ),
    reference_max_edge: toNumberInRange(
      values.reference_max_edge,
      256,
      2048,
      DEFAULT_SYSTEM_SETTINGS.reference_max_edge
    ),
    reference_jpeg_quality: toNumberInRange(
      values.reference_jpeg_quality,
      50,
      95,
      DEFAULT_SYSTEM_SETTINGS.reference_jpeg_quality
    ),
    reference_max_total_mb: toNumberInRange(
      values.reference_max_total_mb,
      1,
      32,
      DEFAULT_SYSTEM_SETTINGS.reference_max_total_mb
    ),
    max_competitor_images: toNumberInRange(
      values.max_competitor_images,
      1,
      10,
      DEFAULT_SYSTEM_SETTINGS.max_competitor_images
    ),
    reference_image_limit: toNumberInRange(
      values.reference_image_limit,
      1,
      10,
      DEFAULT_SYSTEM_SETTINGS.reference_image_limit
    ),
    auto_delete_days: toNumberInRange(
      values.auto_delete_days,
      1,
      3650,
      DEFAULT_SYSTEM_SETTINGS.auto_delete_days
    )
  }
}

/** 读取当前默认图片模型（运营提交任务前估算费用时也需要） */
export async function fetchDefaultImageModel(): Promise<string> {
  const supabase = requireSupabase()

  // 管理员可直读系统设置，保证切换模型后费用估算立即跟随
  const { data: direct, error: directError } = await supabase
    .from('system_settings')
    .select('value')
    .eq('key', 'default_image_model')
    .maybeSingle()
  if (!directError && typeof direct?.value === 'string' && direct.value.trim()) {
    return direct.value.trim()
  }

  // 运营无法直读 system_settings，走安全函数
  const { data, error } = await supabase.rpc('get_default_image_model')
  if (error) return FALLBACK_DOUBAO_MODEL_ID
  return typeof data === 'string' && data.trim() ? data.trim() : FALLBACK_DOUBAO_MODEL_ID
}

/** 兼容旧调用方的别名 */
export async function fetchDefaultDoubaoModel(): Promise<string> {
  return fetchDefaultImageModel()
}

/** 读取管理员配置的可用站点；普通员工通过安全函数读取 */
export async function fetchSupportedMarketplaces(): Promise<string[]> {
  const supabase = requireSupabase()
  const { data, error } = await supabase.rpc('get_supported_marketplaces')
  if (error) return DEFAULT_SYSTEM_SETTINGS.marketplaces
  if (!Array.isArray(data)) return DEFAULT_SYSTEM_SETTINGS.marketplaces
  return data.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
}

/** 运营估算成本时读取当前实际发送的参考图数量 */
export async function fetchReferenceImageLimit(): Promise<number> {
  const supabase = requireSupabase()
  const { data, error } = await supabase.rpc('get_reference_image_limit')
  if (error) return DEFAULT_SYSTEM_SETTINGS.reference_image_limit
  return toNumberInRange(
    data,
    1,
    10,
    DEFAULT_SYSTEM_SETTINGS.reference_image_limit
  )
}

/** 读取自动抓取和人工维护竞品图片时的数量上限 */
export async function fetchMaxCompetitorImages(): Promise<number> {
  const supabase = requireSupabase()
  const { data, error } = await supabase.rpc('get_max_competitor_images')
  if (error) return DEFAULT_SYSTEM_SETTINGS.max_competitor_images
  return toNumberInRange(
    data,
    1,
    10,
    DEFAULT_SYSTEM_SETTINGS.max_competitor_images
  )
}

/** 读取当前输出分辨率，供新建任务估算成本 */
export async function fetchOutputResolution(): Promise<{ width: number; height: number }> {
  const supabase = requireSupabase()

  const direct = await supabase
    .from('system_settings')
    .select('key,value')
    .in('key', ['output_width', 'output_height'])
  if (!direct.error && direct.data?.length) {
    const values = Object.fromEntries(
      direct.data.map((row: { key: string; value: unknown }) => [row.key, row.value])
    )
    const width = toNumberInRange(values.output_width, 512, 4096, DEFAULT_SYSTEM_SETTINGS.output_width)
    const height = toNumberInRange(values.output_height, 512, 4096, DEFAULT_SYSTEM_SETTINGS.output_height)
    if (width && height) return { width, height }
  }

  const { data, error } = await supabase.rpc('get_output_resolution')
  if (error || !data) {
    return {
      width: DEFAULT_SYSTEM_SETTINGS.output_width,
      height: DEFAULT_SYSTEM_SETTINGS.output_height
    }
  }
  return {
    width: toNumberInRange(data.width, 512, 4096, DEFAULT_SYSTEM_SETTINGS.output_width),
    height: toNumberInRange(data.height, 512, 4096, DEFAULT_SYSTEM_SETTINGS.output_height)
  }
}

/** 逐项保存管理员的运行参数 */
export async function saveSystemSettings(settings: SystemSettings): Promise<void> {
  const supabase = requireSupabase()
  const entries: Array<[keyof SystemSettings, SystemSettings[keyof SystemSettings]]> = [
    ['max_concurrent_tasks', settings.max_concurrent_tasks],
    ['default_image_model', settings.default_image_model.trim()],
    ['marketplaces', settings.marketplaces],
    ['output_width', settings.output_width],
    ['output_height', settings.output_height],
    ['output_format', settings.output_format],
    ['output_max_mb', settings.output_max_mb],
    ['reference_max_edge', settings.reference_max_edge],
    ['reference_jpeg_quality', settings.reference_jpeg_quality],
    ['reference_max_total_mb', settings.reference_max_total_mb],
    ['max_competitor_images', settings.max_competitor_images],
    ['reference_image_limit', settings.reference_image_limit],
    ['auto_delete_days', settings.auto_delete_days]
  ]

  for (const [key, value] of entries) {
    const { data, error } = await supabase
      .from('system_settings')
      .update({ value, updated_at: new Date().toISOString() })
      .eq('key', key)
      .select('key')
    if (error) throw new Error(`${key} 保存失败：${error.message}`)
    if (!data?.length) throw new Error(`系统设置缺少 ${key} 记录，请联系开发人员补建`)
  }
}

/** 所有登录用户都可读取的安全站点配置，不包含运行或密钥信息。 */
export async function fetchPublicAppSettings(): Promise<PublicAppSettings> {
  const supabase = requireSupabase()
  const { data, error } = await supabase.rpc('get_app_public_settings')
  if (error || !data) return { ...DEFAULT_PUBLIC_APP_SETTINGS }
  const source = data as Record<string, unknown>
  return {
    site_name:
      typeof source.site_name === 'string' && source.site_name.trim()
        ? source.site_name.trim()
        : DEFAULT_PUBLIC_APP_SETTINGS.site_name,
    site_logo_url: typeof source.site_logo_url === 'string' ? source.site_logo_url.trim() : '',
    relogin_timeout_hours: toNumberInRange(
      source.relogin_timeout_hours,
      1,
      168,
      DEFAULT_PUBLIC_APP_SETTINGS.relogin_timeout_hours
    )
  }
}

/** 管理员读取系统管理页配置。 */
export async function fetchSystemManagementSettings(): Promise<SystemManagementSettings> {
  const supabase = requireSupabase()
  const { data, error } = await supabase
    .from('system_settings')
    .select('key,value')
    .in('key', [
      'site_name',
      'site_logo_url',
      'relogin_timeout_hours',
      'position_monthly_quotas'
    ])
  if (error) throw new Error(error.message)

  const values = Object.fromEntries(
    ((data ?? []) as SettingRow[]).map((row) => [row.key, row.value])
  )
  const rawQuotas = (values.position_monthly_quotas ?? {}) as Record<string, unknown>
  const quotas: PositionMonthlyQuotas = {
    super_admin: toNumberInRange(
      rawQuotas.super_admin,
      0,
      1000000,
      DEFAULT_POSITION_QUOTAS.super_admin
    ),
    manager: toNumberInRange(
      rawQuotas.manager,
      0,
      1000000,
      DEFAULT_POSITION_QUOTAS.manager
    ),
    team_leader: toNumberInRange(
      rawQuotas.team_leader,
      0,
      1000000,
      DEFAULT_POSITION_QUOTAS.team_leader
    ),
    operator: toNumberInRange(
      rawQuotas.operator,
      0,
      1000000,
      DEFAULT_POSITION_QUOTAS.operator
    )
  }
  return {
    site_name: String(values.site_name ?? DEFAULT_PUBLIC_APP_SETTINGS.site_name).trim(),
    site_logo_url: String(values.site_logo_url ?? '').trim(),
    relogin_timeout_hours: toNumberInRange(
      values.relogin_timeout_hours,
      1,
      168,
      DEFAULT_PUBLIC_APP_SETTINGS.relogin_timeout_hours
    ),
    position_monthly_quotas: quotas
  }
}

/** 保存站点信息、登录时长与各职位月度额度。 */
export async function saveSystemManagementSettings(
  settings: SystemManagementSettings
): Promise<void> {
  const supabase = requireSupabase()
  const siteName = settings.site_name.trim()
  const siteLogoUrl = settings.site_logo_url.trim()
  if (!siteName) throw new Error('网站名称不能为空')
  if (
    siteLogoUrl &&
    !/^(https?:\/\/|\/\/|\/|\.{0,2}\/|data:image\/)/i.test(siteLogoUrl)
  ) {
    throw new Error('Logo 图片地址必须是完整 URL、站内路径或有效的图片数据')
  }

  const entries: Array<[string, unknown]> = [
    ['site_name', siteName],
    // 名称与浏览器标签共用同一个值，保留旧字段以兼容已部署版本。
    ['site_tab_title', siteName],
    ['site_logo_url', siteLogoUrl],
    ['site_logo_text', siteName.slice(0, 2) || 'AI'],
    ['relogin_timeout_hours', settings.relogin_timeout_hours],
    ['position_monthly_quotas', settings.position_monthly_quotas]
  ]
  for (const [key, value] of entries) {
    const { data, error } = await supabase
      .from('system_settings')
      .update({ value, updated_at: new Date().toISOString() })
      .eq('key', key)
      .select('key')
    if (error) throw new Error(`${key} 保存失败：${error.message}`)
    if (!data?.length) throw new Error(`系统设置缺少 ${key} 记录，请先执行 0069 迁移`)
  }
}

export interface AplusSettings {
  default_model: string
  image_size: '1K' | '2K' | '4K'
  template: string
  compliance_redlines: string
}

export const DEFAULT_APLUS_SETTINGS: AplusSettings = {
  default_model: APLUS_DEFAULT_MODEL_ID,
  image_size: DEFAULT_APLUS_IMAGE_SIZE,
  template: DEFAULT_APLUS_TEMPLATE,
  compliance_redlines: DEFAULT_APLUS_COMPLIANCE_REDLINES
}

/** 读取 A+ 全宽长图配置（管理员）。 */
export async function fetchAplusSettings(): Promise<AplusSettings> {
  const supabase = requireSupabase()
  const { data, error } = await supabase
    .from('system_settings')
    .select('key,value')
    .in('key', [
      'default_aplus_model',
      'aplus_image_size',
      'aplus_template',
      'aplus_compliance_redlines'
    ])
  if (error) throw new Error(error.message)

  const values = Object.fromEntries(
    ((data ?? []) as SettingRow[]).map((row) => [row.key, row.value])
  )
  return {
    default_model:
      typeof values.default_aplus_model === 'string' && values.default_aplus_model.trim()
        ? values.default_aplus_model.trim()
        : DEFAULT_APLUS_SETTINGS.default_model,
    image_size:
      values.aplus_image_size === '1K' || values.aplus_image_size === '2K'
        ? values.aplus_image_size
        : '4K',
    template:
      typeof values.aplus_template === 'string' && values.aplus_template.trim()
        ? values.aplus_template.trim()
        : DEFAULT_APLUS_SETTINGS.template,
    compliance_redlines:
      typeof values.aplus_compliance_redlines === 'string'
        ? values.aplus_compliance_redlines
        : DEFAULT_APLUS_SETTINGS.compliance_redlines
  }
}

/** 保存 A+ 全宽长图配置（管理员）。 */
export async function saveAplusSettings(settings: AplusSettings): Promise<void> {
  const supabase = requireSupabase()
  const entries: Array<[string, string]> = [
    ['default_aplus_model', settings.default_model.trim()],
    ['aplus_image_size', settings.image_size],
    ['aplus_template', settings.template.trim() || DEFAULT_APLUS_TEMPLATE],
    ['aplus_compliance_redlines', settings.compliance_redlines.trim()]
  ]
  for (const [key, value] of entries) {
    const { data, error } = await supabase
      .from('system_settings')
      .update({ value, updated_at: new Date().toISOString() })
      .eq('key', key)
      .select('key')
    if (error) throw new Error(`${key} 保存失败：${error.message}`)
    if (!data?.length) throw new Error(`系统设置缺少 ${key} 记录，请先执行 0077 迁移`)
  }
}

function toPositiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

function toNumberInRange(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback
}
