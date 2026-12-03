-- ============================================================
-- 0060：允许在既有任务上增补子模板（打开“开关”补做图片）
-- 1) update_task_subtemplates：校验权限与处理中状态后，更新 subtemplate_ids，
--    并把任务重新排队，只补做缺失的子模板，不删除已有结果。
-- 执行位置：Supabase SQL Editor
-- ============================================================

create or replace function public.update_task_subtemplates(
  p_task_id uuid,
  p_subtemplate_ids uuid[]
)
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

  update public.tasks
  set subtemplate_ids = coalesce(p_subtemplate_ids, array[]::uuid[]),
      status = case
        when product_title is not null or product_bullets is not null then 'queued'
        else 'pending_fetch'
      end,
      redo_subtemplate_id = null,
      error_message = null,
      retry_count = 0,
      completed_at = null
  where id = p_task_id;
end;
$$;

grant execute on function public.update_task_subtemplates(uuid, uuid[]) to authenticated;
grant execute on function public.update_task_subtemplates(uuid, uuid[]) to service_role;

-- 完成。
