-- ============================================================
-- 0069：账号组织、职位、月度额度与加量包
-- 1) 员工增加部门、小组、职位；role 继续只负责系统鉴权
-- 2) 任务增加预估成本，提交时按职位月度额度进行拦截
-- 3) 加量包申请按直属上级审批，审批通过后计入当月额度
-- 4) 账号中心、系统设置与员工列表读取最新额度
-- 执行位置：Supabase SQL Editor
-- ============================================================

-- ---------- 员工组织与职位 ----------
alter table public.profiles
  add column if not exists department text,
  add column if not exists work_group text,
  add column if not exists job_position text;

do $$
begin
  -- 兼容上一次未执行完成时可能已创建的 position 列。
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'position'
  ) then
    execute $sql$
      update public.profiles
      set job_position = "position"
      where (job_position is null or btrim(job_position) = '')
        and "position" is not null
    $sql$;
  end if;
end;
$$;

update public.profiles
set job_position = case when role = 'admin' then 'super_admin' else 'operator' end
where job_position is null or btrim(job_position) = '';

update public.profiles
set department = null,
    work_group = null
where job_position = 'super_admin';

update public.profiles
set work_group = null
where job_position = 'manager';

alter table public.profiles
  alter column job_position set default 'operator',
  alter column job_position set not null;

alter table public.profiles drop constraint if exists profiles_department_check;
alter table public.profiles
  add constraint profiles_department_check
  check (
    department is null
    or department in ('运营一部', '运营二部', '运营三部')
  );

alter table public.profiles drop constraint if exists profiles_work_group_check;
alter table public.profiles
  add constraint profiles_work_group_check
  check (
    work_group is null
    or work_group in ('1.1组', '1.2组', '2.1组', '2.2组', '3.1组', '3.2组')
  );

alter table public.profiles drop constraint if exists profiles_position_check;
alter table public.profiles drop constraint if exists profiles_job_position_check;
alter table public.profiles
  add constraint profiles_job_position_check
  check (job_position in ('super_admin', 'manager', 'team_leader', 'operator'));

alter table public.profiles drop constraint if exists profiles_role_position_check;
alter table public.profiles
  add constraint profiles_role_position_check
  check (
    (job_position = 'super_admin' and role = 'admin')
    or (job_position <> 'super_admin' and role = 'operator')
  );

comment on column public.profiles.job_position is
  '对外职位：super_admin 超级管理员 / manager 主管 / team_leader 小组长 / operator 运营';
comment on column public.profiles.department is '所属部门：运营一部 / 运营二部 / 运营三部';
comment on column public.profiles.work_group is '所属小组：1.1组 / 1.2组 / 2.1组 / 2.2组 / 3.1组 / 3.2组';

-- 员工资料只允许本人或管理员读取；新增字段仅由管理员 Edge Function 维护。
revoke update on public.profiles from authenticated, anon;
grant update (name) on public.profiles to authenticated;

create or replace function public.guard_profile_privilege()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.role is distinct from old.role)
     or (new.status is distinct from old.status)
     or (new.login_id is distinct from old.login_id)
     or (new.job_position is distinct from old.job_position)
     or (new.department is distinct from old.department)
     or (new.work_group is distinct from old.work_group) then
    if current_user not in ('service_role','postgres','supabase_admin') and not public.is_admin() then
      raise exception '仅管理员可修改登录名、职位、部门、小组、权限角色或账号状态';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_guard on public.profiles;
create trigger trg_profiles_guard
  before update on public.profiles
  for each row execute function public.guard_profile_privilege();

-- ---------- 任务预估成本 ----------
alter table public.tasks
  add column if not exists estimated_cost numeric(12,4) not null default 0;

comment on column public.tasks.estimated_cost is
  '提交任务时按当时模型和参考图估算的最高成本，用于月度额度预占';

grant select (estimated_cost) on public.tasks to authenticated;
grant insert (estimated_cost) on public.tasks to authenticated;

-- ---------- 系统设置 ----------
insert into public.system_settings (key, value, updated_at) values
  ('position_monthly_quotas',
    '{"super_admin":2000,"manager":1000,"team_leader":500,"operator":200}'::jsonb,
    now()),
  ('site_name', '"AI 图片工场"'::jsonb, now()),
  ('site_tab_title', '"AI 图片工场"'::jsonb, now()),
  ('site_logo_url', '""'::jsonb, now()),
  ('site_logo_text', '"AI"'::jsonb, now()),
  ('relogin_timeout_hours', '12'::jsonb, now())
on conflict (key) do nothing;

-- ---------- 加量包申请 ----------
create table if not exists public.quota_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  reason text not null default '',
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','cancelled')),
  period_month date not null,
  approver_id uuid references public.profiles(id) on delete set null,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_quota_requests_user_month
  on public.quota_requests (user_id, period_month, created_at desc);
create index if not exists idx_quota_requests_approver_status
  on public.quota_requests (approver_id, status, created_at desc);

drop trigger if exists trg_quota_requests_updated on public.quota_requests;
create trigger trg_quota_requests_updated
  before update on public.quota_requests
  for each row execute function public.set_updated_at();

create table if not exists public.quota_packs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid unique references public.quota_requests(id) on delete set null,
  amount numeric(12,2) not null check (amount > 0),
  period_month date not null,
  reason text not null default '',
  approved_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_quota_packs_user_month
  on public.quota_packs (user_id, period_month);

alter table public.quota_requests enable row level security;
alter table public.quota_packs enable row level security;

grant select, insert, update, delete on public.quota_requests to service_role;
grant select, insert, update, delete on public.quota_packs to service_role;

-- ---------- 额度快照 ----------
create or replace function public.quota_snapshot_for_user(
  p_user_id uuid,
  p_month date default null
)
returns table (
  period_month date,
  monthly_quota numeric,
  extra_quota numeric,
  used_quota numeric,
  remaining_quota numeric
)
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_month date := date_trunc(
    'month',
    coalesce(p_month, (now() at time zone 'Asia/Shanghai')::date)
  )::date;
  v_position text;
  v_monthly numeric(12,2) := 0;
  v_extra numeric(12,2) := 0;
  v_used numeric(12,2) := 0;
  v_month_start timestamptz;
  v_next_month timestamptz;
begin
  select job_position into v_position
  from public.profiles
  where id = p_user_id;

  select coalesce((value ->> v_position)::numeric, 0)
  into v_monthly
  from public.system_settings
  where key = 'position_monthly_quotas'
  limit 1;

  select coalesce(sum(qp.amount), 0)
  into v_extra
  from public.quota_packs qp
  where qp.user_id = p_user_id
    and qp.period_month = v_month;

  v_month_start := v_month::timestamp at time zone 'Asia/Shanghai';
  v_next_month := (v_month + interval '1 month')::timestamp at time zone 'Asia/Shanghai';

  select coalesce(sum(
    case
      when t.status in ('pending_fetch', 'fetching', 'queued', 'generating')
        then coalesce(t.estimated_cost, 0)
      else coalesce(c.actual_cost, 0)
    end
  ), 0)
  into v_used
  from public.tasks t
  left join (
    select task_id, sum(amount)::numeric(12,4) as actual_cost
    from public.task_cost_events
    group by task_id
  ) c on c.task_id = t.id
  where t.created_by = p_user_id
    and t.created_at >= v_month_start
    and t.created_at < v_next_month;

  return query select
    v_month,
    v_monthly::numeric,
    v_extra::numeric,
    v_used::numeric,
    (v_monthly + v_extra - v_used)::numeric;
end;
$$;

revoke all on function public.quota_snapshot_for_user(uuid, date) from public;
revoke execute on function public.quota_snapshot_for_user(uuid, date) from anon, authenticated;
grant execute on function public.quota_snapshot_for_user(uuid, date) to service_role;

-- ---------- 账号中心 ----------
create or replace function public.get_my_account_center()
returns table (
  id uuid,
  login_id text,
  name text,
  department text,
  work_group text,
  "position" text,
  status text,
  period_month date,
  monthly_quota numeric,
  extra_quota numeric,
  used_quota numeric,
  remaining_quota numeric,
  pending_request_count integer
)
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_user_id uuid := auth.uid();
  v_month date := date_trunc('month', (now() at time zone 'Asia/Shanghai')::date)::date;
begin
  if v_user_id is null then
    raise exception '登录状态已失效，请重新登录';
  end if;

  return query
  select
    p.id,
    p.login_id,
    p.name,
    p.department,
    p.work_group,
    p.job_position as "position",
    p.status,
    q.period_month,
    q.monthly_quota,
    q.extra_quota,
    q.used_quota,
    q.remaining_quota,
    (
      select count(*)::integer
      from public.quota_requests r
      where r.user_id = p.id
        and r.period_month = v_month
        and r.status = 'pending'
    )
  from public.profiles p
  cross join lateral public.quota_snapshot_for_user(p.id, v_month) q
  where p.id = v_user_id;
end;
$$;

grant execute on function public.get_my_account_center() to authenticated;
grant execute on function public.get_my_account_center() to service_role;

create or replace function public.get_my_quota_requests()
returns table (
  id uuid,
  user_id uuid,
  requester_name text,
  amount numeric,
  reason text,
  status text,
  period_month date,
  approver_id uuid,
  approver_name text,
  reviewed_by uuid,
  reviewer_name text,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz,
  can_review boolean
)
language sql
security definer
set search_path = public
set row_security = off
stable
as $$
  with me as (
    select p.id, p.job_position
    from public.profiles p
    where p.id = auth.uid()
      and p.status = 'active'
  )
  select
    r.id,
    r.user_id,
    requester.name as requester_name,
    r.amount,
    r.reason,
    r.status,
    r.period_month,
    r.approver_id,
    approver.name as approver_name,
    r.reviewed_by,
    reviewer.name as reviewer_name,
    r.reviewed_at,
    r.review_note,
    r.created_at,
    (
      r.status = 'pending'
      and r.user_id <> auth.uid()
      and (r.approver_id = auth.uid() or me.job_position = 'super_admin')
    ) as can_review
  from public.quota_requests r
  join me on true
  join public.profiles requester on requester.id = r.user_id
  left join public.profiles approver on approver.id = r.approver_id
  left join public.profiles reviewer on reviewer.id = r.reviewed_by
  where r.user_id = auth.uid()
     or r.approver_id = auth.uid()
     or me.job_position = 'super_admin'
  order by
    case r.status when 'pending' then 0 when 'approved' then 1 else 2 end,
    r.created_at desc
  limit 100;
$$;

grant execute on function public.get_my_quota_requests() to authenticated;
grant execute on function public.get_my_quota_requests() to service_role;

create or replace function public.submit_quota_request(
  p_amount numeric,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_user_id uuid := auth.uid();
  v_me public.profiles%rowtype;
  v_approver uuid;
  v_request_id uuid;
  v_month date := date_trunc('month', (now() at time zone 'Asia/Shanghai')::date)::date;
begin
  if v_user_id is null then
    raise exception '登录状态已失效，请重新登录';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000 then
    raise exception '加量包金额需大于 0 且不超过 100000';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 2 then
    raise exception '请填写至少 2 个字符的申请原因';
  end if;

  select * into v_me
  from public.profiles
  where id = v_user_id
    and status = 'active';
  if not found then
    raise exception '账号不存在或已停用';
  end if;
  if v_me.job_position = 'super_admin' then
    raise exception '超级管理员不需要申请加量包';
  end if;
  if exists (
    select 1
    from public.quota_requests
    where user_id = v_user_id
      and period_month = v_month
      and status = 'pending'
  ) then
    raise exception '本月已有一条待审批的加量包申请';
  end if;

  select p.id into v_approver
  from public.profiles p
  where p.status = 'active'
    and p.id <> v_user_id
    and (
      (
        v_me.job_position = 'operator'
        and p.job_position = 'team_leader'
        and p.department is not distinct from v_me.department
        and p.work_group is not distinct from v_me.work_group
      )
      or (
        v_me.job_position = 'operator'
        and p.job_position = 'manager'
        and p.department is not distinct from v_me.department
      )
      or (
        v_me.job_position = 'team_leader'
        and p.job_position = 'manager'
        and p.department is not distinct from v_me.department
      )
      or (
        v_me.job_position = 'manager'
        and p.job_position = 'super_admin'
      )
      or p.job_position = 'super_admin'
    )
  order by
    case
      when v_me.job_position = 'operator'
        and p.job_position = 'team_leader'
        and p.work_group is not distinct from v_me.work_group then 1
      when v_me.job_position = 'operator'
        and p.job_position = 'manager'
        and p.department is not distinct from v_me.department then 2
      when v_me.job_position = 'team_leader'
        and p.job_position = 'manager'
        and p.department is not distinct from v_me.department then 3
      when p.job_position = 'super_admin' then 4
      else 9
    end,
    p.created_at asc
  limit 1;

  insert into public.quota_requests (
    user_id,
    amount,
    reason,
    status,
    period_month,
    approver_id
  )
  values (
    v_user_id,
    round(p_amount, 2),
    btrim(p_reason),
    'pending',
    v_month,
    v_approver
  )
  returning id into v_request_id;

  return v_request_id;
end;
$$;

grant execute on function public.submit_quota_request(numeric, text) to authenticated;
grant execute on function public.submit_quota_request(numeric, text) to service_role;

create or replace function public.review_quota_request(
  p_request_id uuid,
  p_approve boolean,
  p_review_note text default ''
)
returns void
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_user_id uuid := auth.uid();
  v_request public.quota_requests%rowtype;
  v_position text;
begin
  if v_user_id is null then
    raise exception '登录状态已失效，请重新登录';
  end if;

  select job_position into v_position
  from public.profiles
  where id = v_user_id
    and status = 'active';
  if not found then
    raise exception '账号不存在或已停用';
  end if;

  select * into v_request
  from public.quota_requests
  where id = p_request_id
  for update;
  if not found then
    raise exception '加量包申请不存在';
  end if;
  if v_request.status <> 'pending' then
    raise exception '该申请已处理，不能重复审批';
  end if;
  if v_request.user_id = v_user_id then
    raise exception '不能审批自己的加量包申请';
  end if;
  if v_request.approver_id is distinct from v_user_id and v_position <> 'super_admin' then
    raise exception '无权审批该加量包申请';
  end if;

  if coalesce(p_approve, false) then
    insert into public.quota_packs (
      user_id,
      request_id,
      amount,
      period_month,
      reason,
      approved_by
    )
    values (
      v_request.user_id,
      v_request.id,
      v_request.amount,
      v_request.period_month,
      v_request.reason,
      v_user_id
    );
  end if;

  update public.quota_requests
  set status = case when coalesce(p_approve, false) then 'approved' else 'rejected' end,
      reviewed_by = v_user_id,
      reviewed_at = now(),
      review_note = btrim(coalesce(p_review_note, ''))
  where id = p_request_id;
end;
$$;

grant execute on function public.review_quota_request(uuid, boolean, text) to authenticated;
grant execute on function public.review_quota_request(uuid, boolean, text) to service_role;

-- ---------- 员工列表 ----------
drop function if exists public.list_staff();

create or replace function public.list_staff()
returns table (
  id uuid,
  name text,
  login_id text,
  role text,
  "position" text,
  department text,
  work_group text,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  last_sign_in_at timestamptz,
  monthly_quota numeric,
  extra_quota numeric,
  used_quota numeric,
  remaining_quota numeric
)
language sql
security definer
set search_path = public
set row_security = off
as $$
  select
    p.id,
    p.name,
    p.login_id,
    p.role::text,
    p.job_position as "position",
    p.department,
    p.work_group,
    p.status::text,
    p.created_at,
    p.updated_at,
    u.last_sign_in_at,
    q.monthly_quota,
    q.extra_quota,
    q.used_quota,
    q.remaining_quota
  from public.profiles p
  left join auth.users u on u.id = p.id
  cross join lateral public.quota_snapshot_for_user(
    p.id,
    date_trunc('month', (now() at time zone 'Asia/Shanghai')::date)::date
  ) q
  where public.is_admin()
  order by p.created_at asc;
$$;

grant execute on function public.list_staff() to authenticated;
grant execute on function public.list_staff() to service_role;

-- ---------- 提交任务时预占额度 ----------
create or replace function public.enforce_task_quota()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_remaining numeric(12,2);
begin
  if auth.uid() = new.created_by
     and coalesce(new.estimated_cost, 0) > 0
     and 'image' = any(coalesce(new.requested_asset_types, array['image']::text[])) then
    select remaining_quota into v_remaining
    from public.quota_snapshot_for_user(new.created_by);

    if coalesce(new.estimated_cost, 0) > greatest(coalesce(v_remaining, 0), 0) then
      raise exception '本月可用额度不足，当前剩余 % 元，本次任务预估 % 元。请先申请加量包。',
        round(greatest(coalesce(v_remaining, 0), 0), 2),
        round(new.estimated_cost, 2)
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tasks_enforce_quota on public.tasks;
create trigger trg_tasks_enforce_quota
  before insert on public.tasks
  for each row execute function public.enforce_task_quota();

-- ---------- 公开站点配置 ----------
create or replace function public.get_app_public_settings()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'site_name', coalesce((select value #>> '{}' from public.system_settings where key = 'site_name'), 'AI 图片工场'),
    'site_tab_title', coalesce((select value #>> '{}' from public.system_settings where key = 'site_tab_title'), 'AI 图片工场'),
    'site_logo_url', coalesce((select value #>> '{}' from public.system_settings where key = 'site_logo_url'), ''),
    'site_logo_text', coalesce((select value #>> '{}' from public.system_settings where key = 'site_logo_text'), 'AI'),
    'relogin_timeout_hours', coalesce((select value #>> '{}' from public.system_settings where key = 'relogin_timeout_hours')::integer, 12)
  );
$$;

grant execute on function public.get_app_public_settings() to anon, authenticated;
grant execute on function public.get_app_public_settings() to service_role;

notify pgrst, 'reload schema';

-- 完成。
