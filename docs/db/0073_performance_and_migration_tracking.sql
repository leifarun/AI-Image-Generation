-- ============================================================
-- 0073：常用查询索引 + 迁移执行记录表
-- 执行位置：Supabase SQL Editor
-- ============================================================

-- 任务列表常用排序与筛选字段
create index if not exists idx_tasks_created_at on public.tasks (created_at desc);
create index if not exists idx_tasks_submitted_by on public.tasks (submitted_by);
create index if not exists idx_tasks_template_id on public.tasks (template_id);
create index if not exists idx_tasks_asset_types
  on public.tasks using gin (requested_asset_types);

-- 结果明细按子模板关联
create index if not exists idx_task_results_subtemplate
  on public.task_results (task_id, subtemplate_id);

-- 迁移执行记录：以后每个迁移文件执行后都应插入一行，避免遗漏或重复执行
create table if not exists public.schema_migrations (
  name text primary key,
  applied_at timestamptz not null default now()
);

alter table public.schema_migrations enable row level security;
revoke all on public.schema_migrations from anon, authenticated;
grant select, insert, update, delete on public.schema_migrations to service_role;

insert into public.schema_migrations (name) values
  ('0001_init.sql'),
  ('0002_promote_admin.sql'),
  ('0003_login_id.sql'),
  ('0004_fix_permissions.sql'),
  ('0005_task_view.sql'),
  ('0006_queue.sql'),
  ('0007_task_flow.sql'),
  ('0008_fix_write_permissions.sql'),
  ('0009_image_count.sql'),
  ('0010_fix_task_insert.sql'),
  ('0011_reset_stuck_tasks.sql'),
  ('0012_fix_claim.sql'),
  ('0013_fix_service_role_grants.sql'),
  ('0014_fix_supplement_rls.sql'),
  ('0015_update_doubao_model.sql'),
  ('0016_restrict_prompt_and_list_fields.sql'),
  ('0017_retry_and_product_edit.sql'),
  ('0018_add_ae_sa_marketplaces.sql'),
  ('0019_staff_accounts.sql'),
  ('0020_enable_pg_net.sql'),
  ('0021_retry_clears_results.sql'),
  ('0022_read_default_model.sql'),
  ('0023_brand_and_compliance.sql'),
  ('0024_template_groups_and_subtemplates.sql'),
  ('0025_task_progress_cost.sql'),
  ('0026_reference_cost_and_usage.sql'),
  ('0027a_subtemplate_content_variable.sql'),
  ('0027b_task_model_and_marketplace_rpc.sql'),
  ('0028_runtime_generation_settings.sql'),
  ('0029_reference_image_limit.sql'),
  ('0030_get_output_resolution.sql'),
  ('0031_task_remark.sql'),
  ('0032_subtemplate_notes_and_results.sql'),
  ('0033_drop_task_remark.sql'),
  ('0034_rename_custom_note_variable.sql'),
  ('0035_auto_delete_old_tasks.sql'),
  ('0036_subtemplate_models_and_cost_events.sql'),
  ('0037_remove_need_input_status.sql'),
  ('0038_normalize_empty_product_data.sql'),
  ('0039_subtemplate_prompts.sql'),
  ('0040_cleanup_settings_and_staff.sql'),
  ('0041_redo_single_subtemplate.sql'),
  ('0042_expose_redo_target.sql'),
  ('0043_remove_unusable_models.sql'),
  ('0044_multi_type_and_partial_status.sql'),
  ('0045_rollback_0044.sql'),
  ('0046_task_generation_type.sql'),
  ('0047_per_image_failure.sql'),
  ('0048_partial_status_model.sql'),
  ('0049_succeeded_count.sql'),
  ('0050_redo_status_preserve.sql'),
  ('0051_claim_pending_redo.sql'),
  ('0052_drop_generation_type.sql'),
  ('0053_drop_result_count.sql'),
  ('0054_subtemplate_reference_images.sql'),
  ('0055_subtemplate_reference_permissions.sql'),
  ('0056_msku_and_times.sql'),
  ('0057_allow_edit_task_identity.sql'),
  ('0058_display_status.sql'),
  ('0059_result_image_paths.sql'),
  ('0060_update_task_subtemplates.sql'),
  ('0061_first_run_times.sql'),
  ('0062_waiting_priority_and_subtemplate_count.sql'),
  ('0063_initial_subtemplate_ids.sql'),
  ('0064_product_asset_types.sql'),
  ('0065_cleanup_task_fields.sql'),
  ('0066_fix_retry_after_cleanup.sql'),
  ('0067_split_reference_image_limits.sql'),
  ('0068_sync_4sapi_costs.sql'),
  ('0069_account_org_positions_quotas.sql'),
  ('0070_batch_retry.sql'),
  ('0071_quota_approval_flow.sql'),
  ('0072_submitter_org_fields.sql'),
  ('0073_performance_and_migration_tracking.sql')
on conflict (name) do nothing;
