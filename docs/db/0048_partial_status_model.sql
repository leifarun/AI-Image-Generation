-- ============================================================
-- 0048：统一任务状态模型（新增 partial_success，claim 支持部分状态续跑）
-- 执行位置：Supabase SQL Editor
-- ============================================================

alter table public.tasks drop constraint if exists tasks_status_check;

alter table public.tasks
  add constraint tasks_status_check
  check (status in (
    'pending_fetch', 'fetching', 'queued', 'generating',
    'succeeded', 'failed', 'partial_success', 'partial_failure'
  ));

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
  select coalesce((value #>> '{}')::integer, 2) into v_max_concurrent
  from public.system_settings
  where key = 'max_concurrent_tasks'
  limit 1;

  select count(*) into v_running
  from public.tasks
  where status = 'generating';

  if v_running >= v_max_concurrent then
    return null;
  end if;

  select id into v_task_id
  from public.tasks
  where status in ('queued', 'pending_fetch', 'partial_success', 'partial_failure')
    and (status in ('queued', 'pending_fetch') or redo_subtemplate_id is null)
  order by
    case status
      when 'queued' then 0
      when 'partial_failure' then 1
      when 'partial_success' then 1
      else 2
    end,
    created_at asc
  limit 1
  for update skip locked;

  if v_task_id is null then
    return null;
  end if;

  update public.tasks
  set status = 'generating'
  where id = v_task_id;

  return v_task_id;
end;
$$;

grant execute on function public.claim_next_task() to service_role;
grant execute on function public.claim_next_task() to authenticated;

-- 完成。
