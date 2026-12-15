-- ============================================================
-- 0077：A+ 全宽长图在线配置（默认模型 / 输出档位 / 长图模板）
-- 保存后 process-task 在下一个 A+ 任务自动读取，无需重新部署函数
-- 执行位置：Supabase SQL Editor
-- ============================================================

insert into public.system_settings (key, value) values
  ('default_aplus_model', '"gemini-nano-banana-2.1-c"'::jsonb),
  ('aplus_image_size', '"2K"'::jsonb),
  ('aplus_template', to_jsonb('请生成一张用于亚马逊 Premium A+ 的竖向连续长图，整体按 {{图片数量}} 段上下无缝衔接设计，每段最终裁切为 1464x600 像素。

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
1. 画面是连续长图，段落之间过渡自然、无明显断缝；
2. 最重要的卖点放在画面中央偏上的安全区，两侧边缘不放关键文字；
3. 文字只保留简短、大号的关键词，避免大段文字，确保清晰不变形；
4. 风格统一为高级电商营销视觉，构图专业、留白合理。'::text))
on conflict (key) do nothing;

insert into public.schema_migrations (name)
values ('0077_aplus_settings.sql')
on conflict (name) do nothing;

-- 完成。
