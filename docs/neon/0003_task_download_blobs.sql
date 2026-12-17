create table if not exists public.task_download_blobs (
  result_id uuid primary key references public.task_results(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  content_type text not null default 'image/jpeg',
  data bytea not null,
  created_at timestamptz not null default now()
);

create index if not exists task_download_blobs_task_id_idx
  on public.task_download_blobs(task_id);

alter table public.task_download_blobs enable row level security;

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
  select
    'image-' || lpad(row_number() over (order by r.created_at, r.id)::text, 2, '0')
      || case when b.content_type = 'image/png' then '.png' else '.jpg' end,
    b.content_type,
    encode(b.data, 'base64')
  from public.task_results r
  join public.task_download_blobs b on b.result_id = r.id
  where r.task_id = v_task_id
    and r.status = 'succeeded'
  order by r.created_at, r.id;
end
$$;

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
  select
    regexp_replace((v_paths ->> 0), '^.*/', ''),
    b.content_type,
    encode(b.data, 'base64')
  from public.task_results r
  join public.task_download_blobs b on b.result_id = r.id
  where v_bucket = 'task-results'
    and r.image_path = 'neon://task-results/' || (v_paths ->> 0)
  limit 1;
end
$$;

grant execute on function public.get_task_zip_payload(uuid) to authenticated;
grant execute on function public.get_object_download_payload(uuid) to authenticated;
