-- ============================================================
-- 0047：逐图独立失败（task_results 状态/失败原因 + 任务部分失败）
-- 执行位置：Supabase SQL Editor
-- ============================================================

-- 1) 结果图允许为空（失败占位记录没有图片）
alter table public.task_results
  alter column image_path drop not null;

-- 2) 逐图状态与失败原因
alter table public.task_results
  add column if not exists status text not null default 'succeeded';

alter table public.task_results
  add column if not exists error_message text;

update public.task_results set status = 'succeeded' where status is null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.task_results'::regclass
      and conname = 'task_results_status_check'
  ) then
    alter table public.task_results
      add constraint task_results_status_check
      check (status in ('waiting', 'succeeded', 'failed'));
  end if;
end;
$$;

-- 3) 任务新增“部分失败”终态
alter table public.tasks drop constraint if exists tasks_status_check;

alter table public.tasks
  add constraint tasks_status_check
  check (status in (
    'pending_fetch', 'fetching', 'queued', 'generating',
    'succeeded', 'partial_failure', 'failed'
  ));

-- 完成。
