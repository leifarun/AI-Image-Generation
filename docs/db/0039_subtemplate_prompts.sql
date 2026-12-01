-- ============================================================
-- 0039：为任务保存每个子模板的组装指令
-- 前端“组装后的AI指令”改为直接展示后端生成的逐子模板指令，
-- 不再重复维护一套替换逻辑。
-- 执行位置：Supabase SQL Editor
-- ============================================================

alter table public.tasks
  add column if not exists subtemplate_prompts jsonb;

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
