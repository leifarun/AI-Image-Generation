-- ============================================================
-- 0043：下线不可用模型
-- 仅保留 Seedream 5.5 / 5.0 Flash / 5.0 Pro。
-- 若当前默认模型属于已下线模型，则自动改回 Seedream 5.5。
-- 执行位置：Supabase SQL Editor
-- ============================================================

update public.system_settings
set value = '"doubao-seedream-5-5-261028"'::jsonb,
    updated_at = now()
where key = 'default_doubao_model'
  and value::text in (
    '"doubao-seedream-5-0-260128"',
    '"doubao-seedream-4-5-251128"',
    '"doubao-seedream-4-0-250828"'
  );

-- 完成。
