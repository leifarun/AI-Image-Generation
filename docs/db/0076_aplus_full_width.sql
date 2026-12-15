-- ============================================================
-- 0076：A+ 全宽长图生成（Premium A+ 1464x600 六段切片）
-- 1) task_results 增加 asset_type / asset_index，区分图片与 A+ 结果
-- 2) tasks 增加 A+ 配置与状态字段
-- 3) 新增 claim_next_aplus_task()，A+ 与图片使用独立队列
-- 4) task_view 暴露 A+ 字段与 A+ 切片数量
-- 执行位置：Supabase SQL Editor
-- ============================================================

alter table public.task_results
  add column if not exists asset_type text not null default 'image';

alter table public.task_results
  add column if not exists asset_index integer;

alter table public.task_results
  drop constraint if exists task_results_asset_type_check;

alter table public.task_results
  add constraint task_results_asset_type_check
  check (asset_type in ('image', 'aplus', 'video'));

comment on column public.task_results.asset_type is
  '成果类型：image 图片 / aplus A+ / video 视频';

comment on column public.task_results.asset_index is
  '同类成果内的顺序；A+ 为 0..5 的长图切片序号';

alter table public.tasks
  add column if not exists aplus_model text;

alter table public.tasks
  add column if not exists aplus_status text;

alter table public.tasks
  add column if not exists aplus_error_message text;

alter table public.tasks
  add column if not exists aplus_note text;

alter table public.tasks
  drop constraint if exists tasks_aplus_status_check;

alter table public.tasks
  add constraint tasks_aplus_status_check
  check (
    aplus_status is null
    or aplus_status in ('queued', 'generating', 'succeeded', 'failed')
  );

comment on column public.tasks.aplus_model is 'A+ 长图使用的图片模型（Gemini）';
comment on column public.tasks.aplus_status is 'A+ 生成状态：queued / generating / succeeded / failed';
comment on column public.tasks.aplus_error_message is 'A+ 生成失败原因';
comment on column public.tasks.aplus_note is 'A+ 卖点 / 设计说明（附加到 A+ 指令）';

grant select (aplus_model, aplus_status, aplus_error_message, aplus_note)
  on public.tasks to authenticated;
grant insert (aplus_model, aplus_status, aplus_error_message, aplus_note)
  on public.tasks to authenticated;
grant update (aplus_model, aplus_status, aplus_error_message, aplus_note)
  on public.tasks to authenticated;

-- A+ 独立队列：仅领取 aplus_status = queued 的任务，与图片队列互不干扰。
create or replace function public.claim_next_aplus_task()
returns uuid
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_task_id uuid;
begin
  select t.id into v_task_id
  from public.tasks t
  where t.aplus_status = 'queued'
    and 'aplus' = any(coalesce(t.requested_asset_types, array[]::text[]))
  order by t.created_at asc
  limit 1
  for update skip locked;

  if v_task_id is null then
    return null;
  end if;

  update public.tasks
  set aplus_status = 'generating'
  where id = v_task_id;

  return v_task_id;
end;
$$;

grant execute on function public.claim_next_aplus_task() to service_role;
grant execute on function public.claim_next_aplus_task() to authenticated;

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
  t.redo_subtemplate_ids,
  t.status,
  t.error_message,
  t.retry_count,
  t.image_count,
  t.requested_asset_types,
  t.aplus_model,
  t.aplus_status,
  t.aplus_error_message,
  t.aplus_note,
  coalesce(r.succeeded_count, 0) as succeeded_count,
  coalesce(r.failed_count, 0) as failed_count,
  coalesce(r.result_models, array[]::text[]) as result_models,
  coalesce(r.result_reference_counts, array[]::integer[]) as result_reference_counts,
  r.first_result_image,
  coalesce(r.result_image_paths, array[]::text[]) as result_image_paths,
  r.first_result_thumbnail,
  coalesce(r.result_thumbnail_paths, array[]::text[]) as result_thumbnail_paths,
  coalesce(ra.succeeded_count, 0) as aplus_count,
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
  end as display_status,
  coalesce(p2.department, p.department) as submitter_department,
  coalesce(p2.work_group, p.work_group) as submitter_work_group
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
      filter (where status = 'succeeded' and image_path is not null)) as result_image_paths,
    (array_agg(coalesce(thumbnail_path, image_path) order by created_at)
      filter (where status = 'succeeded' and image_path is not null))[1] as first_result_thumbnail,
    (array_agg(coalesce(thumbnail_path, image_path) order by created_at)
      filter (where status = 'succeeded' and image_path is not null)) as result_thumbnail_paths
  from public.task_results
  where asset_type = 'image'
  group by task_id
) r on r.task_id = t.id
left join (
  select
    task_id,
    count(*) filter (where status = 'succeeded')::int as succeeded_count
  from public.task_results
  where asset_type = 'aplus'
  group by task_id
) ra on ra.task_id = t.id
left join (
  select task_id, sum(amount)::numeric(12,4) as actual_cost
  from public.task_cost_events
  group by task_id
) c on c.task_id = t.id
where public.is_active_user();

grant select on public.task_view to authenticated;
grant select on public.task_view to service_role;

insert into public.schema_migrations (name)
values ('0076_aplus_full_width.sql')
on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 完成。
