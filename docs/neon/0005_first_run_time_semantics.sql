-- 修正首次结束时间语义：
-- 1. 还有图片等待时不得写入 first_completed_at；
-- 2. partial_success / partial_failure 只有在全部图片都有结果后才算结束；
-- 3. 按首次参与生成的子模板回填历史任务被过早锁定的首次结束时间。

create or replace function public.capture_task_first_run_times()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result_count integer := 0;
begin
  if new.first_started_at is null and new.status = 'generating' then
    new.first_started_at := now();
  end if;

  if new.first_completed_at is null
     and new.status in ('succeeded', 'failed', 'partial_success', 'partial_failure') then
    if new.status in ('succeeded', 'failed') then
      new.first_completed_at := now();
    else
      select count(*)
        into v_result_count
      from public.task_results
      where task_id = new.id
        and status in ('succeeded', 'failed');

      if v_result_count >= greatest(coalesce(new.image_count, 1), 1) then
        new.first_completed_at := now();
      end if;
    end if;
  end if;

  return new;
end;
$$;

with expanded as (
  select
    t.id as task_id,
    value::uuid as subtemplate_id
  from public.tasks t
  cross join lateral jsonb_array_elements_text(
    case
      when jsonb_typeof(coalesce(t.initial_subtemplate_ids, '[]'::jsonb)) = 'array'
        then coalesce(t.initial_subtemplate_ids, '[]'::jsonb)
      else '[]'::jsonb
    end
  ) as ids(value)
  where t.status in ('succeeded', 'failed', 'partial_success', 'partial_failure')
),
per_subtemplate as (
  select
    e.task_id,
    e.subtemplate_id,
    least(
      coalesce((
        select min(ce.created_at)
        from public.task_cost_events ce
        where ce.task_id = e.task_id
          and ce.subtemplate_id = e.subtemplate_id
      ), 'infinity'::timestamptz),
      coalesce((
        select min(tr.created_at)
        from public.task_results tr
        where tr.task_id = e.task_id
          and tr.subtemplate_id = e.subtemplate_id
          and tr.status = 'failed'
      ), 'infinity'::timestamptz)
    ) as first_finished_at
  from expanded e
),
calculated as (
  select
    p.task_id,
    max(p.first_finished_at) as first_completed_at
  from per_subtemplate p
  where p.first_finished_at < 'infinity'::timestamptz
  group by p.task_id
),
expected as (
  select
    task_id,
    count(*) as expected_count
  from per_subtemplate
  where first_finished_at < 'infinity'::timestamptz
  group by task_id
)
update public.tasks t
set first_completed_at = greatest(
  coalesce(t.first_started_at, t.created_at),
  c.first_completed_at
)
from calculated c
join expected e on e.task_id = c.task_id
where t.id = c.task_id
  and e.expected_count = jsonb_array_length(coalesce(t.initial_subtemplate_ids, '[]'::jsonb));

-- 兼容极早期没有 initial_subtemplate_ids 的任务。
update public.tasks t
set first_completed_at = greatest(
  coalesce(t.first_started_at, t.created_at),
  r.first_completed_at
)
from (
  select task_id, max(created_at) as first_completed_at
  from public.task_results
  where status in ('succeeded', 'failed')
  group by task_id
) r
where t.id = r.task_id
  and jsonb_array_length(coalesce(t.initial_subtemplate_ids, '[]'::jsonb)) = 0
  and t.status in ('succeeded', 'failed', 'partial_success', 'partial_failure');

insert into public.schema_migrations(name)
values ('0005_first_run_time_semantics.sql')
on conflict (name) do nothing;
