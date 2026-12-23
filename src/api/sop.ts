import { requireSupabase } from '@/api/supabase'

const TEMPLATE_CACHE_TTL_MS = 30 * 60 * 1000
const ACTIVE_TEMPLATE_CACHE_KEY = 'aipic-templates-active-v1'
const ALL_TEMPLATE_CACHE_KEY = 'aipic-templates-all-v1'

export interface TemplateFetchOptions {
  force?: boolean
}

export interface SopTemplateRow {
  id: string
  name: string
  content: string
  compliance_redlines: string
  is_default: boolean
  is_active: boolean
  image_count: number
  parent_id: string | null
  sort_order: number
  created_by: string
  created_at: string
  updated_at: string
}

export interface SopTemplateInput {
  name: string
  content: string
  compliance_redlines: string
  is_default: boolean
  is_active: boolean
  image_count: number
  parent_id?: string | null
  sort_order?: number
}

function readTemplateCache(key: string): SopTemplateRow[] | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const cached = JSON.parse(raw) as { at?: number; rows?: SopTemplateRow[] }
    if (!cached.at || Date.now() - cached.at >= TEMPLATE_CACHE_TTL_MS) return null
    return Array.isArray(cached.rows) ? cached.rows : null
  } catch {
    return null
  }
}

function writeTemplateCache(key: string, rows: SopTemplateRow[]): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), rows }))
  } catch {
    // 忽略隐私模式或存储空间不足
  }
}

function clearTemplateCaches(): void {
  try {
    sessionStorage.removeItem(ACTIVE_TEMPLATE_CACHE_KEY)
    sessionStorage.removeItem(ALL_TEMPLATE_CACHE_KEY)
  } catch {
    // 忽略隐私模式错误
  }
}

function removeTemplateCache(key: string): void {
  try {
    sessionStorage.removeItem(key)
  } catch {
    // 忽略隐私模式错误
  }
}

/** 拉取启用的模板（新建任务下拉用，运营也能读） */
export async function fetchActiveTemplates(
  options: TemplateFetchOptions = {}
): Promise<SopTemplateRow[]> {
  const cached = options.force ? null : readTemplateCache(ACTIVE_TEMPLATE_CACHE_KEY)
  if (cached?.length) return cached
  const supabase = requireSupabase()
  const { data, error } = await supabase
    .from('sop_templates')
    .select('*')
    .eq('is_active', true)
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as SopTemplateRow[]
  if (rows.length) writeTemplateCache(ACTIVE_TEMPLATE_CACHE_KEY, rows)
  else removeTemplateCache(ACTIVE_TEMPLATE_CACHE_KEY)
  return rows
}

/** 拉取全部模板（管理员管理页用） */
export async function fetchAllTemplates(
  options: TemplateFetchOptions = {}
): Promise<SopTemplateRow[]> {
  const cached = options.force ? null : readTemplateCache(ALL_TEMPLATE_CACHE_KEY)
  if (cached?.length) return cached
  const supabase = requireSupabase()
  const { data, error } = await supabase
    .from('sop_templates')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as SopTemplateRow[]
  if (rows.length) writeTemplateCache(ALL_TEMPLATE_CACHE_KEY, rows)
  else removeTemplateCache(ALL_TEMPLATE_CACHE_KEY)
  return rows
}

export async function createTemplate(input: SopTemplateInput): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase
    .from('sop_templates')
    .insert({
      ...input,
      parent_id: input.parent_id ?? null,
      sort_order: input.sort_order ?? 0
    })
  if (error) throw new Error(error.message)
  clearTemplateCaches()
}

export async function updateTemplate(id: string, input: SopTemplateInput): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase
    .from('sop_templates')
    .update({
      ...input,
      parent_id: input.parent_id ?? null,
      sort_order: input.sort_order ?? 0
    })
    .eq('id', id)
  if (error) throw new Error(error.message)
  clearTemplateCaches()
}

export async function deleteTemplate(id: string): Promise<void> {
  const supabase = requireSupabase()
  const { error } = await supabase.from('sop_templates').delete().eq('id', id)
  if (error) throw new Error(error.message)
  clearTemplateCaches()
}
