-- ============================================================
-- 0045：回退 0044（多类型 + 部分状态 + 逐图状态）
-- 注意：会删除 v0.1.75 期间产生的“失败占位结果”（image_path 为空的行）。
-- 执行位置：Supabase SQL Editor
-- ============================================================

-- 0) 先删除依赖 type 列的任务视图
drop view if exists public.task_view;

-- 1) 先把部分状态的任务归一到旧状态机
update public.tasks set status = 'queued'
where status in ('partial_success', 'partial_failure');

-- 2) 删除 v0.1.75 产生的失败占位结果，恢复 image_path 非空约束
delete from public.task_results where image_path is null;

alter table public.task_results drop constraint if exists task_results_status_check;
alter table public.task_results drop column if exists status;
alter table public.task_results drop column if exists error_message;
alter table public.task_results alter column image_path set not null;

-- 3) 移除任务类型
alter table public.tasks drop constraint if exists tasks_type_check;
alter table public.tasks drop column if exists type;

-- 4) 移除模板分类
alter table public.sop_templates drop constraint if exists sop_templates_category_check;
alter table public.sop_templates drop column if exists category;

-- 5) 恢复旧任务状态约束
alter table public.tasks drop constraint if exists tasks_status_check;
alter table public.tasks
  add constraint tasks_status_check
  check (status in ('pending_fetch', 'fetching', 'queued', 'generating', 'succeeded', 'failed'));

-- 6) 恢复旧 claim_next_task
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
  where status in ('queued', 'pending_fetch')
  order by (status = 'queued') desc, created_at asc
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

-- 7) 恢复 v0.1.74 的任务视图（去掉 type）
drop view if exists public.task_view;

create view public.task_view as
select
  t.id,
  t.asin,
  t.marketplace,
  t.selling_points,
  t.template_id,
  t.model,
  case when public.is_admin() then t.prompt_assembled else null end as prompt_assembled,
  t.fetch_mode,
  t.product_title,
  t.product_bullets,
  t.product_images,
  t.brand_name,
  t.subtemplate_ids,
  t.subtemplate_notes,
  t.subtemplate_models,
  t.subtemplate_prompts,
  t.redo_subtemplate_id,
  t.status,
  t.error_message,
  t.retry_count,
  t.image_count,
  coalesce(r.result_count, 0) as result_count,
  coalesce(r.result_models, array[]::text[]) as result_models,
  coalesce(r.result_reference_counts, array[]::integer[]) as result_reference_counts,
  coalesce(r.result_subtemplate_ids, array[]::uuid[]) as result_subtemplate_ids,
  coalesce(c.actual_cost, 0)::numeric(12,4) as actual_cost,
  t.created_by,
  t.created_at,
  t.updated_at,
  t.completed_at,
  s.name as template_name,
  p.name as creator_name
from public.tasks t
left join public.sop_templates s on s.id = t.template_id
left join public.profiles p on p.id = t.created_by
left join (
  select
    task_id,
    count(*)::int as result_count,
    array_agg(model order by created_at) as result_models,
    array_agg(reference_count order by created_at) as result_reference_counts,
    array_agg(subtemplate_id order by created_at) as result_subtemplate_ids
  from public.task_results
  group by task_id
) r on r.task_id = t.id
left join (
  select task_id, sum(amount)::numeric(12,4) as actual_cost
  from public.task_cost_events
  group by task_id
) c on c.task_id = t.id
where public.is_active_user();

grant select on public.task_view to authenticated;
grant select on public.task_view to service_role;

-- 完成。
