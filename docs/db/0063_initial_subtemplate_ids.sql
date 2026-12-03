-- ============================================================
-- 0063: 记录任务首次创建时的子模板集合
-- 仅首次生成的子模板行展示“首次”时间；后续补做的子模板始终为空
-- 执行位置：Supabase SQL Editor
-- ============================================================

alter table public.tasks
  add column if not exists initial_subtemplate_ids jsonb not null default '[]'::jsonb;

comment on column public.tasks.initial_subtemplate_ids is
  '任务首次创建时保存的子模板 ID 集合，后续补做/重做不修改';

-- 历史任务优先按“首次结束时间之前已产生的子模板结果”回填。
update public.tasks t
set initial_subtemplate_ids = coalesce(
  (
    select to_jsonb(array_agg(distinct r.subtemplate_id))
    from public.task_results r
    where r.task_id = t.id
      and r.subtemplate_id is not null
      and t.first_completed_at is not null
      and r.created_at <= t.first_completed_at
  ),
  '[]'::jsonb
)
where jsonb_array_length(coalesce(t.initial_subtemplate_ids, '[]'::jsonb)) = 0;

-- 没有历史结果可推断时，用当前子模板集合兜底。
update public.tasks
set initial_subtemplate_ids = coalesce(subtemplate_ids, '[]'::jsonb)
where jsonb_array_length(coalesce(initial_subtemplate_ids, '[]'::jsonb)) = 0
  and jsonb_array_length(coalesce(subtemplate_ids, '[]'::jsonb)) > 0;

create or replace function public.capture_initial_subtemplate_ids()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if jsonb_array_length(coalesce(new.initial_subtemplate_ids, '[]'::jsonb)) = 0 then
    new.initial_subtemplate_ids := coalesce(new.subtemplate_ids, '[]'::jsonb);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_capture_initial_subtemplate_ids on public.tasks;
create trigger trg_capture_initial_subtemplate_ids
before insert on public.tasks
for each row
execute function public.capture_initial_subtemplate_ids();

grant select (initial_subtemplate_ids) on public.tasks to authenticated;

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
