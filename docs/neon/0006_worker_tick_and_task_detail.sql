-- 合并 Worker 每轮需要的自愈、领取任务和维护检查，减少数据库往返。
-- 同时提供任务详情聚合 RPC，一次返回任务、结果与成本流水。

create or replace function public.worker_tick()
returns jsonb
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_task_id uuid;
  v_last_cleanup text;
  v_today text;
begin
  if not public.is_service_account() then
    raise exception '仅后台任务可执行 Worker 调度';
  end if;

  with stuck as (
    select id
    from public.tasks
    where status = 'generating'
      and updated_at < now() - interval '165 seconds'
    for update skip locked
  )
  update public.tasks t
  set retry_count = t.retry_count + 1,
      status = case when t.retry_count + 1 >= 3 then 'failed' else 'queued' end,
      error_message = '生成超时，已自动重新排队'
  from stuck s
  where t.id = s.id;

  v_task_id := public.claim_next_task();

  select value #>> '{}'
    into v_last_cleanup
  from public.system_settings
  where key = 'last_cleanup_date'
  limit 1;

  v_today := to_char(now() at time zone 'UTC', 'YYYY-MM-DD');

  return jsonb_build_object(
    'task_id', v_task_id,
    'maintenance_due', coalesce(v_last_cleanup, '') <> v_today
  );
end;
$$;

grant execute on function public.worker_tick() to authenticated;

create or replace function public.get_task_detail(p_task_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_task jsonb;
  v_results jsonb;
  v_cost_events jsonb;
begin
  if not public.is_active_user() then
    raise exception '账号未激活';
  end if;

  select to_jsonb(v)
    into v_task
  from public.task_view v
  where v.id = p_task_id
  limit 1;

  if v_task is null then
    return null;
  end if;

  select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at), '[]'::jsonb)
    into v_results
  from public.task_results r
  where r.task_id = p_task_id;

  select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at), '[]'::jsonb)
    into v_cost_events
  from public.task_cost_events c
  where c.task_id = p_task_id;

  return jsonb_build_object(
    'task', v_task,
    'results', v_results,
    'cost_events', v_cost_events
  );
end;
$$;

grant execute on function public.get_task_detail(uuid) to authenticated;

insert into public.schema_migrations(name)
values ('0006_worker_tick_and_task_detail.sql')
on conflict (name) do nothing;
