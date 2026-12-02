-- ============================================================
-- 0050：单张重做时保留任务部分状态，并清理目标图的旧失败结果
-- ============================================================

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
  v_subtemplate_ids jsonb;
  v_has_failed boolean := false;
  v_has_succeeded boolean := false;
  v_status text;
begin
  select
    t.subtemplate_ids,
    (
      select (pos - 1)::integer
      from jsonb_array_elements_text(coalesce(t.subtemplate_ids, '[]'::jsonb))
        with ordinality as arr(value, pos)
      where arr.value::uuid = p_subtemplate_id
      limit 1
    )
  into v_subtemplate_ids, v_index
  from public.tasks t
  where t.id = p_task_id
    and (t.created_by = auth.uid() or public.is_admin());

  if not found then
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

  -- 删除目标子模板的结果；兼容历史结果（subtemplate_id 为空）时，
  -- 同时删除按子模板顺序映射到目标的旧结果，避免旧失败行继续显示。
  delete from public.task_results
  where task_id = p_task_id
    and (
      subtemplate_id = p_subtemplate_id
      or (
        subtemplate_id is null
        and v_index is not null
        and id = (
          select id
          from public.task_results
          where task_id = p_task_id
            and subtemplate_id is null
          order by created_at asc
          limit 1
          offset v_index
        )
      )
    );

  -- 目标图回到等待运行；其它子模板按已有结果结算，缺失按失败处理。
  select
    coalesce(bool_or(coalesce(r.status, 'failed') = 'failed'), false),
    coalesce(bool_or(coalesce(r.status, 'failed') = 'succeeded'), false)
  into v_has_failed, v_has_succeeded
  from jsonb_array_elements_text(coalesce(v_subtemplate_ids, '[]'::jsonb)) arr
  left join lateral (
    select status
    from public.task_results
    where task_id = p_task_id
      and subtemplate_id = arr.value::uuid
    order by created_at desc
    limit 1
  ) r on true
  where arr.value::uuid <> p_subtemplate_id;

  v_status := case
    when v_has_failed then 'partial_failure'
    when v_has_succeeded then 'partial_success'
    else 'queued'
  end;

  update public.tasks
  set status = v_status,
      redo_subtemplate_id = p_subtemplate_id,
      error_message = null,
      retry_count = 0,
      completed_at = null
  where id = p_task_id;
end;
$$;

grant execute on function public.retry_task_image(uuid, uuid) to authenticated;
grant execute on function public.retry_task_image(uuid, uuid) to service_role;

-- 完成。
