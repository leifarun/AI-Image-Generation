-- ============================================================
-- 0058：任务视图增加 display_status（按子图片状态优先级计算）
-- 优先级：1 等待运行（含任意等待） > 2 全部失败 > 3 全部成功 > 4 含失败（部分失败） > 5 含成功（部分成功）
-- 执行位置：Supabase SQL Editor
-- ============================================================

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
  coalesce(c.actual_cost, 0)::numeric(12,4) as actual_cost,
  t.created_by,
  t.created_at,
  t.updated_at,
  t.started_at,
  t.completed_at,
  s.name as template_name,
  coalesce(p2.name, p.name) as submitter_name,
  p.name as creator_name,
  case
    -- 没有任何子图片结果且任务已被标记失败（如任务读取失败）时，仍按失败展示
    when coalesce(r.succeeded_count, 0) = 0
      and coalesce(r.failed_count, 0) = 0
      and t.status = 'failed' then 'failed'
    -- 1. 仍存在未结束的子图片 → 等待运行
    when greatest(
      greatest(coalesce(t.image_count, 1), 1)
        - coalesce(r.succeeded_count, 0)
        - coalesce(r.failed_count, 0),
      0
    ) > 0 then 'waiting'
    -- 2. 全部失败
    when coalesce(r.failed_count, 0) >= greatest(coalesce(t.image_count, 1), 1) then 'failed'
    -- 3. 全部成功
    when coalesce(r.succeeded_count, 0) >= greatest(coalesce(t.image_count, 1), 1) then 'succeeded'
    -- 4. 含失败 → 部分失败
    when coalesce(r.failed_count, 0) > 0 then 'partial_failure'
    -- 5. 含成功 → 部分成功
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
      filter (where status = 'succeeded' and image_path is not null))[1] as first_result_image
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
