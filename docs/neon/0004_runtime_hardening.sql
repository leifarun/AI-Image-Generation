-- 收紧 Neon 运行权限并补齐一次性唤醒票据。
-- 仅做结构/权限调整，不删除业务数据。

alter table public.storage_access_tickets
  drop constraint if exists storage_access_tickets_purpose_check;

alter table public.storage_access_tickets
  add constraint storage_access_tickets_purpose_check
  check (purpose in ('sign', 'download', 'task_zip', 'wake'));

create or replace function public.create_worker_wake_ticket()
returns uuid
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_user uuid := public.current_auth_user_id();
  v_ticket uuid;
begin
  if not public.is_active_user() then
    raise exception '账号未激活';
  end if;

  insert into public.storage_access_tickets(auth_user_id, purpose, expires_at)
  values (v_user, 'wake', now() + interval '30 seconds')
  returning ticket into v_ticket;

  return v_ticket;
end;
$$;

grant execute on function public.create_worker_wake_ticket() to authenticated;

create or replace function public.purge_expired_storage_tickets()
returns integer
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_deleted integer;
begin
  if not public.is_service_account() then
    raise exception '仅后台任务可清理临时票据';
  end if;

  delete from public.storage_access_tickets
  where expires_at < now() - interval '1 hour';

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

grant execute on function public.purge_expired_storage_tickets() to authenticated;

-- 队列领取只能由后台服务账号执行，避免登录用户手工抢占任务。
create or replace function public.claim_next_task()
returns uuid
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_max_concurrent integer := 2;
  v_task_id uuid;
  v_running integer;
begin
  if not public.is_service_account() then
    raise exception '仅后台任务可领取队列';
  end if;

  select coalesce((value #>> '{}')::integer, 2) into v_max_concurrent
  from public.system_settings where key = 'max_concurrent_tasks' limit 1;
  select count(*) into v_running from public.tasks where status = 'generating';
  if v_running >= v_max_concurrent then return null; end if;

  select t.id into v_task_id
  from public.tasks t
  where t.status in ('queued', 'pending_fetch', 'partial_success', 'partial_failure')
    and 'image' = any(coalesce(t.requested_asset_types, array['image']::text[]))
    and (
      t.status in ('queued', 'pending_fetch')
      or t.redo_subtemplate_id is null
      or not exists (
        select 1 from public.task_results r
        where r.task_id = t.id and r.subtemplate_id = t.redo_subtemplate_id
      )
    )
  order by
    case t.status when 'queued' then 0 when 'partial_failure' then 1 when 'partial_success' then 1 else 2 end,
    t.created_at asc
  limit 1 for update skip locked;

  if v_task_id is null then return null; end if;
  update public.tasks set status = 'generating' where id = v_task_id;
  return v_task_id;
end;
$$;

-- 视图以 security_invoker 执行，重新应用基础表 RLS，避免停用账号仍能读取。
alter view public.task_view set (security_invoker = true);
drop view if exists public.task_usage_view;

-- 视图只读，移除 Data API 无意义的写权限。
revoke insert, update, delete on public.task_view from authenticated;

drop function if exists public.cleanup_old_tasks();

-- 补齐迁移记录，后续 Neon 变更都写入同一张表。
insert into public.schema_migrations(name)
values
  ('0001_cutover.sql'),
  ('0002_storage_access_tickets.sql'),
  ('0003_task_download_blobs.sql'),
  ('0004_runtime_hardening.sql')
on conflict (name) do nothing;
