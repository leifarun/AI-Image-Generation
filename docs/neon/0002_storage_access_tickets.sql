create table if not exists public.storage_access_tickets (
  ticket uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null,
  purpose text not null check (purpose in ('sign', 'download', 'task_zip')),
  bucket text,
  paths jsonb,
  task_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create index if not exists storage_access_tickets_expiry_idx
  on public.storage_access_tickets(expires_at);

alter table public.storage_access_tickets enable row level security;

create or replace function public.current_auth_user_id()
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select auth.uid()
$$;

create or replace function public.create_storage_sign_ticket(
  p_bucket text,
  p_paths jsonb,
  p_expires integer default 3600
)
returns uuid
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_user uuid := public.current_auth_user_id();
  v_ticket uuid;
begin
  if not public.is_active_user() then
    raise exception '账号未激活';
  end if;
  if p_bucket not in ('task-results', 'task-references') or jsonb_typeof(p_paths) <> 'array' then
    raise exception '存储签名参数无效';
  end if;
  insert into public.storage_access_tickets(auth_user_id, purpose, bucket, paths, expires_at)
  values (
    v_user,
    'sign',
    p_bucket,
    p_paths,
    now() + make_interval(secs => least(greatest(coalesce(p_expires, 3600), 60), 25200))
  ) returning ticket into v_ticket;
  return v_ticket;
end
$$;

create or replace function public.create_object_download_ticket(
  p_bucket text,
  p_path text
)
returns uuid
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_user uuid := public.current_auth_user_id();
  v_ticket uuid;
begin
  if not public.is_active_user() then
    raise exception '账号未激活';
  end if;
  if p_bucket not in ('task-results', 'task-references')
     or coalesce(p_path, '') = ''
     or p_path like '%..%' then
    raise exception '下载对象无效';
  end if;
  insert into public.storage_access_tickets(auth_user_id, purpose, bucket, paths, expires_at)
  values (v_user, 'download', p_bucket, jsonb_build_array(p_path), now() + interval '2 minutes')
  returning ticket into v_ticket;
  return v_ticket;
end
$$;

create or replace function public.create_task_zip_ticket(p_task_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_user uuid := public.current_auth_user_id();
  v_ticket uuid;
begin
  if not public.is_active_user() then
    raise exception '账号未激活';
  end if;
  if not exists (select 1 from public.tasks where id = p_task_id) then
    raise exception '任务不存在';
  end if;
  insert into public.storage_access_tickets(auth_user_id, purpose, task_id, expires_at)
  values (v_user, 'task_zip', p_task_id, now() + interval '2 minutes')
  returning ticket into v_ticket;
  return v_ticket;
end
$$;

grant execute on function public.create_storage_sign_ticket(text, jsonb, integer) to authenticated;
grant execute on function public.create_object_download_ticket(text, text) to authenticated;
grant execute on function public.create_task_zip_ticket(uuid) to authenticated;
