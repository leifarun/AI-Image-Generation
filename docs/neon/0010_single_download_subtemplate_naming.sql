-- 单张下载命名同样跟随子模板在母模板中的顺序（首图 = 01）。
-- 之前直接取对象存储路径最后一段（内部 resultId），现改为 image-0X.jpg，
-- 与批量下载保持一致；跳过首图时单张下载也不会被重新编号。
-- 没有 subtemplate_id 的历史结果回退到对象路径最后一段，保持旧行为。

create or replace function public.get_object_download_payload(p_ticket uuid)
returns table(filename text, content_type text, data_b64 text)
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_bucket text;
  v_paths jsonb;
begin
  update public.storage_access_tickets
     set used_at = now()
   where ticket = p_ticket
     and purpose = 'download'
     and used_at is null
     and expires_at > now()
  returning bucket, paths into v_bucket, v_paths;

  if v_bucket is null then
    raise exception '下载票据无效或已过期';
  end if;

  return query
  with subtemplate_ord as (
    select
      id,
      row_number() over (
        partition by parent_id
        order by sort_order, id
      ) as ord
    from public.sop_templates
    where parent_id is not null
  )
  select
    coalesce(
      (
        select 'image-' || lpad(s.ord::text, 2, '0')
               || case when b.content_type = 'image/png' then '.png' else '.jpg' end
        from subtemplate_ord s
        where s.id = r.subtemplate_id
      ),
      regexp_replace((v_paths ->> 0), '^.*/', '')
    ),
    b.content_type,
    encode(b.data, 'base64')
  from public.task_results r
  join public.task_download_blobs b on b.result_id = r.id
  where v_bucket = 'task-results'
    and r.image_path = 'neon://task-results/' || (v_paths ->> 0)
  limit 1;
end
$$;

grant execute on function public.get_object_download_payload(uuid) to authenticated;
