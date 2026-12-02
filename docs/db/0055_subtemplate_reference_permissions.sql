-- ============================================================
-- 0055：补齐纠正参考图字段的前端读写权限
-- ============================================================

grant select (subtemplate_reference_images) on public.tasks to authenticated;
grant update (subtemplate_reference_images) on public.tasks to authenticated;

-- 完成。
