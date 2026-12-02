-- ============================================================
-- 0051：修复待重做任务永远不被领取
-- 单张重做会进入 partial_failure/partial_success 且保留 redo_subtemplate_id；
-- 只要目标子模板还没有结果，就允许 claim；目标已有结果后才排除。
-- ============================================================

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

  select t.id into v_task_id
  from public.tasks t
  where t.status in ('queued', 'pending_fetch', 'partial_success', 'partial_failure')
    and (
      t.status in ('queued', 'pending_fetch')
      or t.redo_subtemplate_id is null
      or not exists (
        select 1
        from public.task_results r
        where r.task_id = t.id
          and r.subtemplate_id = t.redo_subtemplate_id
      )
    )
  order by
    case t.status
      when 'queued' then 0
      when 'partial_failure' then 1
      when 'partial_success' then 1
      else 2
    end,
    t.created_at asc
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
