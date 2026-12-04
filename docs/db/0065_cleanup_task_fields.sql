-- ============================================================
-- 0065：清理不再使用的任务字段
-- 1) 删除 started_at / completed_at（前端已改用 first_started_at / first_completed_at）
-- 2) 删除 prompt_assembled（组装指令已改为逐子模板保存 subtemplate_prompts）
-- 3) 任务视图移除 result_subtemplate_ids（前端已改为单独查询 task_results）
-- 执行位置：Supabase SQL Editor
-- ============================================================

-- 旧视图和触发器仍依赖 started_at / completed_at，必须先移除。
drop view if exists public.task_view;
drop trigger if exists trg_capture_task_first_run_times on public.tasks;

alter table public.tasks drop column if exists started_at;
alter table public.tasks drop column if exists completed_at;
alter table public.tasks drop column if exists prompt_assembled;

-- 首次运行时间改由任务状态变化记录，不再依赖已删除的 started_at / completed_at。
create or replace function public.capture_task_first_run_times()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.first_started_at is null and new.status = 'generating' then
    new.first_started_at := now();
  end if;

  if new.first_completed_at is null
    and new.status in ('succeeded', 'failed', 'partial_success', 'partial_failure') then
    new.first_completed_at := now();
  end if;

  return new;
end;
$$;

create trigger trg_capture_task_first_run_times
before insert or update of status, first_started_at, first_completed_at
on public.tasks
for each row
execute function public.capture_task_first_run_times();

create view public.task_view as
select
  t.id,
  t.asin,
  t.marketplace,
  t.msku,
  t.selling_points,
  t.template_id,
  t.model,
  t.fetch_mode,
  t.product_title,
  t.product_bullets,
  t.product_images,
  t.brand_name,
  t.subtemplate_ids,
  t.initial_subtemplate_ids,
  t.subtemplate_notes,
  t.subtemplate_models,
  t.subtemplate_reference_images,
  t.subtemplate_prompts,
  t.redo_subtemplate_id,
  t.status,
  t.error_message,
  t.retry_count,
  t.image_count,
  t.requested_asset_types,
  coalesce(r.succeeded_count, 0) as succeeded_count,
  coalesce(r.failed_count, 0) as failed_count,
  coalesce(r.result_models, array[]::text[]) as result_models,
  coalesce(r.result_reference_counts, array[]::integer[]) as result_reference_counts,
  r.first_result_image,
  coalesce(r.result_image_paths, array[]::text[]) as result_image_paths,
  coalesce(c.actual_cost, 0)::numeric(12,4) as actual_cost,
  t.created_by,
  t.created_at,
  t.updated_at,
  t.first_started_at,
  t.first_completed_at,
  s.name as template_name,
  coalesce(p2.name, p.name) as submitter_name,
  p.name as creator_name,
  case
    when not ('image' = any(coalesce(t.requested_asset_types, array['image']::text[]))) then 'pending_dev'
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
    when t.status = 'failed' then 'failed'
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

notify pgrst, 'reload schema';

-- 完成。
