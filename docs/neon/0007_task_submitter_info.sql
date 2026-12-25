-- Return submitter summaries only for task rows already visible to active users.
-- The task list view uses security_invoker and profiles RLS intentionally limits
-- direct profile reads to self/admin; this RPC restores only the fields needed
-- by the list without broadening profiles table access.

create or replace function public.get_task_submitter_info(p_task_ids uuid[])
returns table (
  task_id uuid,
  submitter_name text,
  creator_name text,
  submitter_department text,
  submitter_work_group text
)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if not public.is_active_user() then
    raise exception '账号未激活';
  end if;

  return query
  select
    t.id,
    coalesce(p2.name, p.name),
    p.name,
    coalesce(p2.department, p.department),
    coalesce(p2.work_group, p.work_group)
  from public.tasks t
  left join public.profiles p on p.id = t.created_by
  left join public.profiles p2 on p2.id = t.submitted_by
  where t.id = any(coalesce(p_task_ids, array[]::uuid[]));
end;
$$;

revoke all on function public.get_task_submitter_info(uuid[]) from public;
grant execute on function public.get_task_submitter_info(uuid[]) to authenticated;

insert into public.schema_migrations(name)
values ('0007_task_submitter_info.sql')
on conflict (name) do nothing;
