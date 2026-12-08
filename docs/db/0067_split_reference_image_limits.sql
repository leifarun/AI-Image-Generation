-- ============================================================
-- 0067：拆分竞品图片来源上限与模型参考图总上限
-- 最大抓取竞品图片：默认 9 张
-- 发送给模型的参考图：默认 10 张，可包含 1 张纠正图
-- 执行位置：Supabase SQL Editor
-- ============================================================

insert into public.system_settings (key, value)
values
  ('max_competitor_images', '9'::jsonb),
  ('reference_image_limit', '10'::jsonb)
on conflict (key) do update
set value = excluded.value,
    updated_at = now();

create or replace function public.get_max_competitor_images()
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select least(
    10,
    greatest(
      1,
      coalesce(
        (
          select (value #>> '{}')::integer
          from public.system_settings
          where key = 'max_competitor_images'
        ),
        9
      )
    )
  );
$$;

create or replace function public.get_reference_image_limit()
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select least(
    10,
    greatest(
      1,
      coalesce(
        (
          select (value #>> '{}')::integer
          from public.system_settings
          where key = 'reference_image_limit'
        ),
        10
      )
    )
  );
$$;

revoke all on function public.get_max_competitor_images() from public, anon;
revoke all on function public.get_reference_image_limit() from public, anon;
grant execute on function public.get_max_competitor_images() to authenticated, service_role;
grant execute on function public.get_reference_image_limit() to authenticated, service_role;

-- 完成。
