-- ============================================================
-- 0064：产品级生成内容选择（图片 / A+ / 视频）
-- 1) tasks 增加 requested_asset_types，历史任务默认仅图片
-- 2) A+/视频仅选择、尚无对应生成模块时显示“待开发”
-- 3) 图片任务队列只领取包含 image 的产品任务
-- 执行位置：Supabase SQL Editor
-- ============================================================

alter table public.tasks
  add column if not exists requested_asset_types text[] not null
  default array['image']::text[];

update public.tasks
set requested_asset_types = array['image']::text[]
where requested_asset_types is null or cardinality(requested_asset_types) = 0;

alter table public.tasks
  drop constraint if exists tasks_requested_asset_types_check;

alter table public.tasks
  add constraint tasks_requested_asset_types_check
  check (
    cardinality(requested_asset_types) > 0
    and requested_asset_types <@ array['image', 'aplus', 'video']::text[]
  );

comment on column public.tasks.requested_asset_types is
  '产品需要生成的成果类型：image / aplus / video；图片任务队列只处理包含 image 的记录';

grant select (requested_asset_types) on public.tasks to authenticated;
grant insert (requested_asset_types) on public.tasks to authenticated;
grant update (requested_asset_types) on public.tasks to authenticated;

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
  t.requested_asset_types,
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
    and 'image' = any(coalesce(t.requested_asset_types, array['image']::text[]))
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

notify pgrst, 'reload schema';

-- 完成。
