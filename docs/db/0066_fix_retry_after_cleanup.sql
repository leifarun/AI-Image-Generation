-- ============================================================
-- 0066：修复 0065 删除旧字段后遗留的重做函数
-- 1) retry_task_image 不再写入已删除的 started_at / completed_at
-- 2) retry_task 不再写入已删除的 started_at / completed_at
-- 3) update_task_subtemplates 不再写入已删除的 completed_at
-- 执行位置：Supabase SQL Editor
-- ============================================================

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
      error_message = null,
      retry_count = 0
  where id = p_task_id;
end;
$$;

grant execute on function public.update_task_subtemplates(uuid, uuid[]) to authenticated;
grant execute on function public.update_task_subtemplates(uuid, uuid[]) to service_role;

notify pgrst, 'reload schema';

-- 完成。
