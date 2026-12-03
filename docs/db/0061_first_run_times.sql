-- ============================================================
-- 0061: 记录任务首次运行时间快照
-- 1) tasks 增加 first_started_at / first_completed_at
-- 2) 触发器只在首次从空变为有值时写入，后续保存、补做、重做都不覆盖
-- 3) task_view 暴露首次开始/结束时间
-- 执行位置：Supabase SQL Editor
-- ============================================================

alter table public.tasks
  add column if not exists first_started_at timestamptz,
  add column if not exists first_completed_at timestamptz;

comment on column public.tasks.first_started_at is
  '任务首次开始后台处理的时间，重做不覆盖';
comment on column public.tasks.first_completed_at is
  '任务首次所有子模板均结束等待的时间，重做不覆盖';

-- 历史任务用当前可用的开始/结束时间做一次回填；历史上已被重做覆盖的时间无法还原。
update public.tasks
set first_started_at = started_at
where first_started_at is null
  and started_at is not null;

update public.tasks
set first_completed_at = completed_at
where first_completed_at is null
  and completed_at is not null;

create or replace function public.capture_task_first_run_times()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.first_started_at is null and new.started_at is not null then
    new.first_started_at := new.started_at;
  end if;

  if new.first_completed_at is null and new.completed_at is not null then
    new.first_completed_at := new.completed_at;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_capture_task_first_run_times on public.tasks;
create trigger trg_capture_task_first_run_times
before insert or update of started_at, completed_at, first_started_at, first_completed_at
on public.tasks
for each row
execute function public.capture_task_first_run_times();

grant select (first_started_at, first_completed_at) on public.tasks to authenticated;

drop view if exists public.task_view;

create view public.task_view as
select
  t.id,
  t.asin,
  t.marketplace,
  t.msku,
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
  t.subtemplate_reference_images,
  t.subtemplate_prompts,
  t.redo_subtemplate_id,
  t.status,
  t.error_message,
  t.retry_count,
  t.image_count,
  coalesce(r.succeeded_count, 0) as succeeded_count,
  coalesce(r.failed_count, 0) as failed_count,
  coalesce(r.result_models, array[]::text[]) as result_models,
  coalesce(r.result_reference_counts, array[]::integer[]) as result_reference_counts,
  coalesce(r.result_subtemplate_ids, array[]::uuid[]) as result_subtemplate_ids,
  r.first_result_image,
  coalesce(r.result_image_paths, array[]::text[]) as result_image_paths,
  coalesce(c.actual_cost, 0)::numeric(12,4) as actual_cost,
  t.created_by,
  t.created_at,
  t.updated_at,
  t.started_at,
  t.completed_at,
  t.first_started_at,
  t.first_completed_at,
  s.name as template_name,
  coalesce(p2.name, p.name) as submitter_name,
  p.name as creator_name,
  case
    when coalesce(r.succeeded_count, 0) = 0
      and coalesce(r.failed_count, 0) = 0
      and t.status = 'failed' then 'failed'
    when greatest(
      greatest(coalesce(t.image_count, 1), 1)
        - coalesce(r.succeeded_count, 0)
        - coalesce(r.failed_count, 0),
      0
    ) > 0 then 'waiting'
    when coalesce(r.failed_count, 0) >= greatest(coalesce(t.image_count, 1), 1) then 'failed'
    when coalesce(r.succeeded_count, 0) >= greatest(coalesce(t.image_count, 1), 1) then 'succeeded'
    when coalesce(r.failed_count, 0) > 0 then 'partial_failure'
    when coalesce(r.succeeded_count, 0) > 0 then 'partial_success'
    else 'waiting'
  end as display_status
from public.tasks t
left join public.sop_templates s on s.id = t.template_id
left join public.profiles p on p.id = t.created_by
left join public.profiles p2 on p2.id = t.submitted_by
left join (
  select
    task_id,
    count(*) filter (where status = 'succeeded')::int as succeeded_count,
    count(*) filter (where status = 'failed')::int as failed_count,
    array_agg(model order by created_at) as result_models,
    array_agg(reference_count order by created_at) as result_reference_counts,
    array_agg(subtemplate_id order by created_at) as result_subtemplate_ids,
    (array_agg(image_path order by created_at)
      filter (where status = 'succeeded' and image_path is not null))[1] as first_result_image,
    (array_agg(image_path order by created_at)
      filter (where status = 'succeeded' and image_path is not null)) as result_image_paths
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
