-- ============================================================
-- 0070：批量重做多个子模板
-- 1) tasks 新增 redo_subtemplate_ids
-- 2) 新增 retry_task_images(uuid, uuid[])
-- 3) task_view 暴露 redo_subtemplate_ids
-- 执行位置：Supabase SQL Editor
-- ============================================================

alter table public.tasks
  add column if not exists redo_subtemplate_ids jsonb not null default '[]'::jsonb;

update public.tasks
set redo_subtemplate_ids = jsonb_build_array(redo_subtemplate_id)
where redo_subtemplate_id is not null
  and redo_subtemplate_ids = '[]'::jsonb;

create or replace function public.retry_task_images(
  p_task_id uuid,
  p_subtemplate_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_ids uuid[];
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

  select array_agg(distinct id)
    into v_ids
  from unnest(coalesce(p_subtemplate_ids, array[]::uuid[])) as ids(id);

  if coalesce(cardinality(v_ids), 0) = 0 then
    raise exception '请至少选择一张图片';
  end if;

  if exists (
    select 1
    from unnest(v_ids) as ids(id)
    where not exists (
      select 1
      from public.tasks t,
        jsonb_array_elements_text(coalesce(t.subtemplate_ids, '[]'::jsonb)) as selected(value)
      where t.id = p_task_id
        and selected.value::uuid = ids.id
    )
  ) then
    raise exception '所选图片不属于当前任务';
  end if;

  delete from public.task_results
  where task_id = p_task_id
    and subtemplate_id = any(v_ids);

  update public.tasks
  set status = case
        when product_title is not null or product_bullets is not null then 'queued'
        else 'pending_fetch'
      end,
      redo_subtemplate_id = case when cardinality(v_ids) = 1 then v_ids[1] else null end,
      redo_subtemplate_ids = to_jsonb(v_ids),
      error_message = null,
      retry_count = 0,
      submitted_by = auth.uid()
  where id = p_task_id;
end;
$$;

grant execute on function public.retry_task_images(uuid, uuid[]) to authenticated;
grant execute on function public.retry_task_images(uuid, uuid[]) to service_role;

create or replace function public.retry_task_image(
  p_task_id uuid,
  p_subtemplate_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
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

  delete from public.task_results
  where task_id = p_task_id
    and subtemplate_id = p_subtemplate_id;

  if not found then
    select t.idx - 1
      into v_index
    from (
      select
        t.id,
        (select pos
         from jsonb_array_elements_text(coalesce(t.subtemplate_ids, '[]'::jsonb))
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
      redo_subtemplate_ids = jsonb_build_array(p_subtemplate_id),
      error_message = null,
      retry_count = 0,
      submitted_by = auth.uid()
  where id = p_task_id;
end;
$$;

grant execute on function public.retry_task_image(uuid, uuid) to authenticated;
grant execute on function public.retry_task_image(uuid, uuid) to service_role;

create or replace function public.retry_task(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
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
      redo_subtemplate_ids = '[]'::jsonb,
      error_message = null,
      retry_count = 0,
      submitted_by = auth.uid()
  where id = p_task_id;
end;
$$;

grant execute on function public.retry_task(uuid) to authenticated;
grant execute on function public.retry_task(uuid) to service_role;

create or replace function public.update_task_subtemplates(
  p_task_id uuid,
  p_subtemplate_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_image_count integer;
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

  v_image_count := greatest(coalesce(cardinality(p_subtemplate_ids), 1), 1);

  update public.tasks
  set subtemplate_ids = coalesce(to_jsonb(p_subtemplate_ids), '[]'::jsonb),
      image_count = v_image_count,
      status = case
        when product_title is not null or product_bullets is not null then 'queued'
        else 'pending_fetch'
      end,
      redo_subtemplate_id = null,
      redo_subtemplate_ids = '[]'::jsonb,
      error_message = null,
      retry_count = 0
  where id = p_task_id;
end;
$$;

grant execute on function public.update_task_subtemplates(uuid, uuid[]) to authenticated;
grant execute on function public.update_task_subtemplates(uuid, uuid[]) to service_role;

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
