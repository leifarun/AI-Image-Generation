-- ============================================================
-- 0044：AI 图片 / A+ / 视频 多类型 + 部分状态 + 逐图结果状态
-- 执行位置：Supabase SQL Editor
-- ============================================================

-- 1) 任务类型
alter table public.tasks
  add column if not exists type text not null default 'image';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.tasks'::regclass and conname = 'tasks_type_check'
  ) then
    alter table public.tasks
      add constraint tasks_type_check check (type in ('image', 'aplus', 'video'));
  end if;
end;
$$;

-- 2) 模板分类
alter table public.sop_templates
  add column if not exists category text not null default 'image';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.sop_templates'::regclass and conname = 'sop_templates_category_check'
  ) then
    alter table public.sop_templates
      add constraint sop_templates_category_check check (category in ('image', 'video', 'aplus'));
  end if;
end;
$$;

-- 3) 结果表逐图状态（失败图也可有结果记录，image_path 允许为空）
alter table public.task_results
  alter column image_path drop not null;

alter table public.task_results
  add column if not exists status text not null default 'succeeded';

alter table public.task_results
  add column if not exists error_message text;

update public.task_results set status = 'succeeded' where status is null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.task_results'::regclass and conname = 'task_results_status_check'
  ) then
    alter table public.task_results
      add constraint task_results_status_check check (status in ('waiting', 'succeeded', 'failed'));
  end if;
end;
$$;

-- 4) 任务状态新增 partial_success / partial_failure
alter table public.tasks drop constraint if exists tasks_status_check;

alter table public.tasks
  add constraint tasks_status_check
  check (status in (
    'pending_fetch', 'queued', 'generating',
    'succeeded', 'failed', 'partial_success', 'partial_failure'
  ));

-- 5) claim_next_task 支持继续处理部分完成的任务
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

-- 6) task_view 暴露 type 列
drop view if exists public.task_view;

create view public.task_view as
select
  t.id,
  t.asin,
  t.marketplace,
  t.type,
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
