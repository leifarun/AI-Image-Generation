-- 降低无任务时的空轮询频率：
-- 兜底任务由每 30 秒改为每 2 分钟；前端提交任务时仍会立即触发一次，
-- 停留在处理中任务页时由页面最多每 30 秒轻量唤醒一次。
do $$
declare
  target_job record;
begin
  for target_job in
    select jobid
      from cron.job
     where jobname in (
       'process-task-every-30s',
       'process-task-fallback-every-2m'
     )
  loop
    perform cron.unschedule(target_job.jobid);
  end loop;

  perform cron.schedule(
    'process-task-fallback-every-2m',
    '*/2 * * * *',
    $command$
    select net.http_post(
      url := 'https://ldbzszotzuzmwwyzasmn.supabase.co/functions/v1/process-task',
      headers := '{"Content-Type":"application/json","Authorization":"Bearer sb_publishable_nrLHeSH_PQ2JMkHmrc74Kg_XV9BU8jM"}'::jsonb,
      body := '{}'::jsonb
    );
    $command$
  );
end
$$;
