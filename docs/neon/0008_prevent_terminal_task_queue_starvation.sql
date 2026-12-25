-- Completed partial tasks must not be claimed again unless an image is still
-- missing or an explicit redo target has not produced a result yet.
-- Otherwise a terminal partial_failure can be picked on every Worker tick and
-- starve newer pending_fetch tasks indefinitely.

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
  if not public.is_service_account() then
    raise exception '仅后台服务账号可领取队列';
  end if;

  select coalesce((value #>> '{}')::integer, 2)
    into v_max_concurrent
  from public.system_settings
  where key = 'max_concurrent_tasks'
  limit 1;

  select count(*)
    into v_running
  from public.tasks
  where status = 'generating';

  if v_running >= v_max_concurrent then
    return null;
  end if;

  select t.id
    into v_task_id
  from public.tasks t
  where t.status in ('queued', 'pending_fetch', 'partial_success', 'partial_failure')
    and 'image' = any(coalesce(t.requested_asset_types, array['image']::text[]))
    and (
      t.status in ('queued', 'pending_fetch')
      or (
        t.status in ('partial_success', 'partial_failure')
        and (
          exists (
            select 1
            from jsonb_array_elements_text(coalesce(t.subtemplate_ids, '[]'::jsonb))
              as selected(subtemplate_id)
            where not exists (
              select 1
              from public.task_results r
              where r.task_id = t.id
                and r.subtemplate_id = selected.subtemplate_id::uuid
            )
          )
          or exists (
            select 1
            from jsonb_array_elements_text(coalesce(t.redo_subtemplate_ids, '[]'::jsonb))
              as redo(subtemplate_id)
            where not exists (
              select 1
              from public.task_results r
              where r.task_id = t.id
                and r.subtemplate_id = redo.subtemplate_id::uuid
            )
          )
          or (
            t.redo_subtemplate_id is not null
            and not exists (
              select 1
              from public.task_results r
              where r.task_id = t.id
                and r.subtemplate_id = t.redo_subtemplate_id
            )
          )
          or (
            jsonb_array_length(coalesce(t.subtemplate_ids, '[]'::jsonb)) = 0
            and (
              select count(*)
              from public.task_results r
              where r.task_id = t.id
            ) < greatest(coalesce(t.image_count, 1), 1)
          )
        )
      )
    )
  order by
    case t.status
      when 'queued' then 0
      when 'pending_fetch' then 1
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

insert into public.schema_migrations(name)
values ('0008_prevent_terminal_task_queue_starvation.sql')
on conflict (name) do nothing;
