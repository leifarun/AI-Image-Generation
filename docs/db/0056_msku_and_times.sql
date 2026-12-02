-- ============================================================
-- 0056：MSKU + 生成/结束时间 + 最新递交人 + 首图缩略图
-- 1) tasks 新增 msku、started_at、submitted_by
-- 2) msku 非空时全局唯一
-- 3) 新建任务自动填 submitted_by = created_by
-- 4) 重做时更新 submitted_by，并清空 started_at / completed_at
-- 5) task_view 暴露 msku、started_at、submitter_name、first_result_image
-- 6) 补齐新字段读取权限
-- 执行位置：Supabase SQL Editor
-- ============================================================

alter table public.tasks add column if not exists msku text;
alter table public.tasks add column if not exists started_at timestamptz;
alter table public.tasks add column if not exists submitted_by uuid references public.profiles(id);

comment on column public.tasks.msku is '运营填写的 MSKU，新建必填，当前生成记录内唯一';
comment on column public.tasks.started_at is '任务首次开始处理（轮到该任务）的时间';
comment on column public.tasks.submitted_by is '最近一次提交/重做该任务的人';

create unique index if not exists idx_tasks_msku_unique
  on public.tasks (msku)
  where msku is not null and msku <> '';

-- 新建任务自动填 submitted_by（沿用 created_by 自动填充触发器）
create or replace function public.set_task_created_by()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.created_by is null then
    new.created_by := auth.uid();
  end if;
  if new.submitted_by is null then
    new.submitted_by := new.created_by;
  end if;
  return new;
end;
$$;

-- 单张重做：更新递交人，并清空生成/结束时间
create or replace function public.retry_task_image(
  p_task_id uuid,
  p_subtemplate_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_index integer;
begin
  if not exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and (t.created_by = auth.uid() or public.is_admin())
  ) then
    raise exception '无权重做该任务';
  end if;

  if exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and t.status in ('fetching', 'generating')
  ) then
    raise exception '任务正在处理中，请稍后再试';
  end if;

  -- 删除目标子模板的结果；没有结果时不做任何删除。
  delete from public.task_results
  where task_id = p_task_id
    and subtemplate_id = p_subtemplate_id;

  if not found then
    -- 兼容历史结果（subtemplate_id 为空）：只按顺序删除“无关联”的历史结果。
    select t.idx - 1
      into v_index
    from (
      select
        t.id,
        (select pos from jsonb_array_elements_text(coalesce(t.subtemplate_ids, '[]'::jsonb))
           with ordinality as arr(value, pos)
         where arr.value::uuid = p_subtemplate_id
         limit 1)::int as idx
      from public.tasks t
      where t.id = p_task_id
    ) t
    where t.idx is not null;

    if v_index is not null then
      delete from public.task_results
      where id = (
        select id
        from public.task_results
        where task_id = p_task_id
          and subtemplate_id is null
        order by created_at asc
        limit 1
        offset v_index
      );
    end if;
  end if;

  update public.tasks
  set status = case
        when product_title is not null or product_bullets is not null then 'queued'
        else 'pending_fetch'
      end,
      redo_subtemplate_id = p_subtemplate_id,
      error_message = null,
      retry_count = 0,
      submitted_by = auth.uid(),
      started_at = null,
      completed_at = null
  where id = p_task_id;
end;
$$;

grant execute on function public.retry_task_image(uuid, uuid) to authenticated;
grant execute on function public.retry_task_image(uuid, uuid) to service_role;

-- 整单重做：更新递交人，并清空生成/结束时间
create or replace function public.retry_task(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and (t.created_by = auth.uid() or public.is_admin())
  ) then
    raise exception '无权重做该任务';
  end if;

  if exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and t.status in ('fetching', 'generating')
  ) then
    raise exception '任务正在处理中，请稍后再试';
  end if;

  delete from public.task_results
  where task_id = p_task_id;

  update public.tasks
  set status = case
        when product_title is not null or product_bullets is not null then 'queued'
        else 'pending_fetch'
      end,
      redo_subtemplate_id = null,
      error_message = null,
      retry_count = 0,
      submitted_by = auth.uid(),
      started_at = null,
      completed_at = null
  where id = p_task_id;
end;
$$;

grant execute on function public.retry_task(uuid) to authenticated;
grant execute on function public.retry_task(uuid) to service_role;

-- 重建任务视图，暴露新字段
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
  p.name as creator_name
from public.tasks t
left join public.sop_templates s on s.id = t.template_id
left join public.profiles p on p.id = t.created_by
left join public.profiles p2 on p2.id = t.submitted_by
left join (
  select
    task_id,
    count(*) filter (where status = 'succeeded')::int as succeeded_count,
    array_agg(model order by created_at) as result_models,
    array_agg(reference_count order by created_at) as result_reference_counts,
    array_agg(subtemplate_id order by created_at) as result_subtemplate_ids,
    (array_agg(image_path order by created_at) filter (where status = 'succeeded' and image_path is not null))[1] as first_result_image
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

grant select (msku, started_at, submitted_by) on public.tasks to authenticated;

-- 完成。
