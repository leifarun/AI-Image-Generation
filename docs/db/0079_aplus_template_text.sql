-- ============================================================
-- 0079：A+ 默认模板文案精简（不再向模型说明连续长图/分段）
-- 执行位置：Supabase SQL Editor
-- ============================================================

update public.system_settings
set value = to_jsonb('请生成一张完整的亚马逊 A+ 宣传长图，目标尺寸为 1464×3600 像素（宽 1464，高 3600）。

【竞品品牌】
{{竞品品牌名}}

【竞品标题】
{{竞品标题}}

【竞品五点描述】
{{竞品五点描述}}

【竞品卖点补充】
{{竞品卖点补充}}

【A+ 设计说明】
{{A+设计说明}}

设计要求：
1. 画面完整统一，构图专业、留白合理；
2. 文字清晰易读，避免大段文字；
3. 风格为高级电商营销视觉。'::text),
    updated_at = now()
where key = 'aplus_template';

insert into public.schema_migrations (name)
values ('0079_aplus_template_text.sql')
on conflict (name) do nothing;

notify pgrst, 'reload schema';

-- 完成。
