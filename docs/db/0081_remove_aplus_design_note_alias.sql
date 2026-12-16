-- ============================================================
-- 0081：删除重复变量 A+设计说明，统一为 自定义要求
-- 执行位置：Supabase SQL Editor
-- ============================================================

update public.system_settings
set value = to_jsonb(
  replace(
    replace(value #>> '{}', '【A+ 设计说明】', '【自定义要求】'),
    '{{A+设计说明}}',
    '{{自定义要求}}'
  )
),
    updated_at = now()
where key = 'aplus_template'
  and jsonb_typeof(value) = 'string';

insert into public.schema_migrations (name)
values ('0081_remove_aplus_design_note_alias.sql')
on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 完成。
