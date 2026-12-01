-- ============================================================
-- 0040：清理孤儿配置 + 提供员工最近登录时间查询
-- 1) 删除已不再读取的 max_requests_per_minute。
-- 2) 停用旧的数据库级自动删除定时任务（改由 process-task 每日维护完成，
--    并同步删除存储桶图片文件）。
-- 3) 新增 list_staff()，带出 auth.users.last_sign_in_at。
-- 执行位置：Supabase SQL Editor
-- ============================================================

delete from public.system_settings where key = 'max_requests_per_minute';

do $$
begin
  if exists (select 1 from cron.job where jobname = 'auto_delete_old_tasks') then
    perform cron.unschedule('auto_delete_old_tasks');
  end if;
end;
$$;

create or replace function public.list_staff()
returns table (
  id uuid,
  name text,
  login_id text,
  role text,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  last_sign_in_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select
    p.id,
    p.name,
    p.login_id,
    p.role::text,
    p.status::text,
    p.created_at,
    p.updated_at,
    u.last_sign_in_at
  from public.profiles p
  left join auth.users u on u.id = p.id
  where public.is_admin()
  order by p.created_at asc;
$$;

grant execute on function public.list_staff() to authenticated;
grant execute on function public.list_staff() to service_role;

-- 完成。
