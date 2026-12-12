-- ============================================================
-- 0074：将默认模型设置键从 default_doubao_model 改名为 default_image_model
-- 同时提供 get_default_image_model 安全读取函数，并保留旧函数名兼容。
-- 执行位置：Supabase SQL Editor
-- ============================================================

insert into public.system_settings (key, value)
select 'default_image_model', value
from public.system_settings
where key = 'default_doubao_model'
on conflict (key) do nothing;

delete from public.system_settings where key = 'default_doubao_model';

create or replace function public.get_default_image_model()
returns text
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    nullif(btrim(value #>> '{}'), ''),
    'doubao-seedream-5-5-261028'
  )
  from public.system_settings
  where key = 'default_image_model'
  limit 1;
$$;

grant execute on function public.get_default_image_model() to authenticated;
grant execute on function public.get_default_image_model() to service_role;

create or replace function public.get_default_doubao_model()
returns text
language sql
security definer
set search_path = public
stable
as $$
  select public.get_default_image_model();
$$;

grant execute on function public.get_default_doubao_model() to authenticated;
grant execute on function public.get_default_doubao_model() to service_role;

insert into public.schema_migrations (name)
values ('0074_rename_default_image_model.sql')
on conflict (name) do nothing;
