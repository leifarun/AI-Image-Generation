-- 批量下载命名跟随子模板在母模板中的顺序。
-- 之前按生成完成时间从 01 重新编号：跳过首图时会把剩下的 6 张命名为 01..06，
-- 而不是保留 02..07。这里改为按子模板在母模板内的排序位置命名（首图=01）。
-- 没有 subtemplate_id 的历史结果仍按生成顺序回退编号，保持旧行为不变。

create or replace function public.get_task_zip_payload(p_ticket uuid)
returns table(filename text, content_type text, data_b64 text)
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_task_id uuid;
begin
  update public.storage_access_tickets
     set used_at = now()
   where ticket = p_ticket
     and purpose = 'task_zip'
     and used_at is null
     and expires_at > now()
  returning task_id into v_task_id;

  if v_task_id is null then
    raise exception '下载票据无效或已过期';
  end if;

  return query
  with ordered as (
    select
      r.subtemplate_id,
      b.content_type,
      b.data,
      row_number() over (order by r.created_at, r.id) as fallback_seq
    from public.task_results r
    join public.task_download_blobs b on b.result_id = r.id
    where r.task_id = v_task_id
      and r.status = 'succeeded'
  ),
  subtemplate_ord as (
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
    'image-' || lpad(
      coalesce(
        (select s.ord::text from subtemplate_ord s where s.id = o.subtemplate_id),
        o.fallback_seq::text
      ),
      2,
      '0'
    ) || case when o.content_type = 'image/png' then '.png' else '.jpg' end,
    o.content_type,
    encode(o.data, 'base64')
  from ordered o
  order by o.fallback_seq;
end
$$;

grant execute on function public.get_task_zip_payload(uuid) to authenticated;
