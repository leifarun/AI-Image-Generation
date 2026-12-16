-- ============================================================
-- 0080：A+ 违禁词合规红线配置
-- 执行位置：Supabase SQL Editor
-- ============================================================

insert into public.system_settings (key, value) values
  ('aplus_compliance_redlines', to_jsonb('禁止使用“最、第一、100%、永久、根治”等绝对化或无法证实的表述；禁止医疗功效承诺；禁止虚假对比；严格遵守亚马逊商品页面与广告内容规范。'::text))
on conflict (key) do nothing;

insert into public.schema_migrations (name)
values ('0080_aplus_compliance_redlines.sql')
on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 完成。
