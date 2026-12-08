-- ============================================================
-- 0068：同步 4SAPI gpt综合分组（2.5x）实际扣费
-- Flare：¥0.20 / 次
-- Sunburst：¥0.25 / 次
-- 执行位置：Supabase SQL Editor
-- ============================================================

update public.task_cost_events
set amount = 0.20
where model = 'gpt-image-2.6-flare-c'
  and amount <> 0.20;

update public.task_cost_events
set amount = 0.25
where model = 'gpt-image-2.6-sunburst-c'
  and amount <> 0.25;

-- 完成。
