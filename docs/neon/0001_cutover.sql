-- Generated from the audited Supabase schema for the Neon cutover.
-- Public business data is preserved; Supabase system schemas are not used.

alter table public.profiles add column if not exists auth_user_id uuid;
alter table public.profiles add column if not exists auth_email text;
alter table public.profiles add column if not exists is_service boolean not null default false;
create unique index if not exists profiles_auth_user_id_uidx on public.profiles(auth_user_id) where auth_user_id is not null;
create unique index if not exists profiles_auth_email_lower_uidx on public.profiles(lower(auth_email)) where auth_email is not null;

create or replace function public.current_profile_id()
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select p.id
  from public.profiles p
  where p.auth_user_id = auth.uid()
  limit 1
$$;

create or replace function public.is_service_account()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = public.current_profile_id()
      and p.status = 'active'
      and p.is_service = true
  )
$$;

CREATE OR REPLACE FUNCTION public.enforce_task_quota()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  v_remaining numeric(12,2);
begin
  if public.current_profile_id() = new.created_by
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
$function$;

CREATE OR REPLACE FUNCTION public.get_my_account_center()
 RETURNS TABLE(id uuid, login_id text, name text, department text, work_group text, "position" text, status text, period_month date, monthly_quota numeric, extra_quota numeric, used_quota numeric, remaining_quota numeric, pending_request_count integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  v_user_id uuid := public.current_profile_id();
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
$function$;

CREATE OR REPLACE FUNCTION public.get_my_quota_requests()
 RETURNS TABLE(id uuid, user_id uuid, requester_name text, amount numeric, reason text, status text, period_month date, approver_id uuid, approver_name text, reviewed_by uuid, reviewer_name text, reviewed_at timestamp with time zone, review_note text, created_at timestamp with time zone, can_review boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
  with me as (
    select p.id, p.job_position
    from public.profiles p
    where p.id = public.current_profile_id()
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
      and r.user_id <> public.current_profile_id()
      and (r.approver_id = public.current_profile_id() or me.job_position = 'super_admin')
    ) as can_review
  from public.quota_requests r
  join me on true
  join public.profiles requester on requester.id = r.user_id
  left join public.profiles approver on approver.id = r.approver_id
  left join public.profiles reviewer on reviewer.id = r.reviewed_by
  where r.user_id = public.current_profile_id()
     or r.approver_id = public.current_profile_id()
     or me.job_position = 'super_admin'
  order by
    case r.status when 'pending' then 0 when 'approved' then 1 else 2 end,
    r.created_at desc
  limit 100;
$function$;

CREATE OR REPLACE FUNCTION public.is_active_user()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.profiles
    where id = public.current_profile_id()
      and status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.profiles
    where id = public.current_profile_id()
      and role = 'admin'
      and status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION public.retry_task(p_task_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
begin
  if not exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and (t.created_by = public.current_profile_id() or public.is_admin())
  ) then
    raise exception '无权重做该任务';
  end if;

  if exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and t.status in ('fetching', 'generating')
  ) then
    raise exception '任务正在处理中，请稍后再试';
  end if;

  delete from public.task_results
  where task_id = p_task_id;

  update public.tasks
  set status = case
        when product_title is not null or product_bullets is not null then 'queued'
        else 'pending_fetch'
      end,
      redo_subtemplate_id = null,
      redo_subtemplate_ids = '[]'::jsonb,
      error_message = null,
      retry_count = 0,
      submitted_by = public.current_profile_id()
  where id = p_task_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.retry_task_image(p_task_id uuid, p_subtemplate_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  v_index integer;
begin
  if not exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and (t.created_by = public.current_profile_id() or public.is_admin())
  ) then
    raise exception '无权重做该任务';
  end if;

  if exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and t.status in ('fetching', 'generating')
  ) then
    raise exception '任务正在处理中，请稍后再试';
  end if;

  delete from public.task_results
  where task_id = p_task_id
    and subtemplate_id = p_subtemplate_id;

  if not found then
    select t.idx - 1
      into v_index
    from (
      select
        t.id,
        (select pos
         from jsonb_array_elements_text(coalesce(t.subtemplate_ids, '[]'::jsonb))
           with ordinality as arr(value, pos)
         where arr.value::uuid = p_subtemplate_id
         limit 1)::int as idx
      from public.tasks t
      where t.id = p_task_id
    ) t
    where t.idx is not null;

    if v_index is not null then
      delete from public.task_results
      where id = (
        select id
        from public.task_results
        where task_id = p_task_id
          and subtemplate_id is null
        order by created_at asc
        limit 1
        offset v_index
      );
    end if;
  end if;

  update public.tasks
  set status = case
        when product_title is not null or product_bullets is not null then 'queued'
        else 'pending_fetch'
      end,
      redo_subtemplate_id = p_subtemplate_id,
      redo_subtemplate_ids = jsonb_build_array(p_subtemplate_id),
      error_message = null,
      retry_count = 0,
      submitted_by = public.current_profile_id()
  where id = p_task_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.retry_task_images(p_task_id uuid, p_subtemplate_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  v_ids uuid[];
begin
  if not exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and (t.created_by = public.current_profile_id() or public.is_admin())
  ) then
    raise exception '无权重做该任务';
  end if;

  if exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and t.status in ('fetching', 'generating')
  ) then
    raise exception '任务正在处理中，请稍后再试';
  end if;

  select array_agg(distinct id)
    into v_ids
  from unnest(coalesce(p_subtemplate_ids, array[]::uuid[])) as ids(id);

  if coalesce(cardinality(v_ids), 0) = 0 then
    raise exception '请至少选择一张图片';
  end if;

  if exists (
    select 1
    from unnest(v_ids) as ids(id)
    where not exists (
      select 1
      from public.tasks t,
        jsonb_array_elements_text(coalesce(t.subtemplate_ids, '[]'::jsonb)) as selected(value)
      where t.id = p_task_id
        and selected.value::uuid = ids.id
    )
  ) then
    raise exception '所选图片不属于当前任务';
  end if;

  delete from public.task_results
  where task_id = p_task_id
    and subtemplate_id = any(v_ids);

  update public.tasks
  set status = case
        when product_title is not null or product_bullets is not null then 'queued'
        else 'pending_fetch'
      end,
      redo_subtemplate_id = case when cardinality(v_ids) = 1 then v_ids[1] else null end,
      redo_subtemplate_ids = to_jsonb(v_ids),
      error_message = null,
      retry_count = 0,
      submitted_by = public.current_profile_id()
  where id = p_task_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.review_quota_request(p_request_id uuid, p_approve boolean, p_review_note text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  v_user_id uuid := public.current_profile_id();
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
$function$;

CREATE OR REPLACE FUNCTION public.set_sop_created_by()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.created_by is null then
    new.created_by := public.current_profile_id();
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_task_created_by()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.created_by is null then
    new.created_by := public.current_profile_id();
  end if;
  if new.submitted_by is null then
    new.submitted_by := new.created_by;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_quota_request(p_amount numeric, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  v_user_id uuid := public.current_profile_id();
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
    raise exception '管理员不需要申请加量包，请直接在系统设置中调整月度总额度';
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

  -- 运营和组长直接提交给同部门主管；主管提交给管理员。
  -- 找不到对应主管时，仍由管理员兜底审批。
  select p.id into v_approver
  from public.profiles p
  where p.status = 'active'
    and p.id <> v_user_id
    and (
      (
        v_me.job_position in ('operator', 'team_leader')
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
      when v_me.job_position in ('operator', 'team_leader')
        and p.job_position = 'manager'
        and p.department is not distinct from v_me.department then 1
      when p.job_position = 'super_admin' then 2
      else 9
    end,
    p.created_at asc
  limit 1;

  if v_approver is null then
    raise exception '未找到可用的加量包审批人，请联系管理员';
  end if;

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
$function$;

CREATE OR REPLACE FUNCTION public.update_task_subtemplates(p_task_id uuid, p_subtemplate_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET row_security TO 'off'
AS $function$
declare
  v_image_count integer;
begin
  if not exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and (t.created_by = public.current_profile_id() or public.is_admin())
  ) then
    raise exception '无权重做该任务';
  end if;

  if exists (
    select 1
    from public.tasks t
    where t.id = p_task_id
      and t.status in ('fetching', 'generating')
  ) then
    raise exception '任务正在处理中，请稍后再试';
  end if;

  v_image_count := greatest(coalesce(cardinality(p_subtemplate_ids), 1), 1);

  update public.tasks
  set subtemplate_ids = coalesce(to_jsonb(p_subtemplate_ids), '[]'::jsonb),
      image_count = v_image_count,
      status = case
        when product_title is not null or product_bullets is not null then 'queued'
        else 'pending_fetch'
      end,
      redo_subtemplate_id = null,
      redo_subtemplate_ids = '[]'::jsonb,
      error_message = null,
      retry_count = 0
  where id = p_task_id;
end;
$function$;

create or replace function public.get_user_email_by_login_id(p_login_id text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.auth_email
  from public.profiles p
  where lower(p.login_id) = lower(trim(p_login_id))
    and p.auth_email is not null
  limit 1
$$;

create or replace function public.list_staff()
returns table(id uuid, name text, login_id text, role text, "position" text, department text, work_group text, status text, created_at timestamp with time zone, updated_at timestamp with time zone, last_sign_in_at timestamp with time zone, monthly_quota numeric, extra_quota numeric, used_quota numeric, remaining_quota numeric)
language sql
security definer
set search_path to 'public'
set row_security to 'off'
as $$
  select
    p.id, p.name, p.login_id, p.role::text,
    p.job_position as "position", p.department, p.work_group,
    p.status::text, p.created_at, p.updated_at,
    (select max(s."createdAt") from neon_auth.session s where s."userId" = p.auth_user_id) as last_sign_in_at,
    q.monthly_quota, q.extra_quota, q.used_quota, q.remaining_quota
  from public.profiles p
  cross join lateral public.quota_snapshot_for_user(
    p.id,
    date_trunc('month', (now() at time zone 'Asia/Shanghai')::date)::date
  ) q
  where public.is_admin() and not p.is_service
  order by p.created_at asc
$$;

drop function if exists public.handle_new_user() cascade;

do $$
declare policy_row record;
begin
  for policy_row in
    select policyname, tablename
      from pg_policies
     where schemaname = 'public'
       and tablename in ('profiles','sop_templates','system_settings','task_cost_events','task_results','tasks')
  loop
    execute format('drop policy if exists %I on public.%I', policy_row.policyname, policy_row.tablename);
  end loop;
end
$$;

create policy p_profiles_select on public.profiles for select to authenticated
using (id = public.current_profile_id() or public.is_admin());
create policy p_profiles_insert on public.profiles for insert to authenticated
with check (public.is_admin());
create policy p_profiles_update on public.profiles for update to authenticated
using (id = public.current_profile_id() or public.is_admin())
with check (id = public.current_profile_id() or public.is_admin());

create policy p_sop_select on public.sop_templates for select to authenticated using (public.is_active_user());
create policy p_sop_insert on public.sop_templates for insert to authenticated with check (public.is_admin());
create policy p_sop_update on public.sop_templates for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy p_sop_delete on public.sop_templates for delete to authenticated using (public.is_admin());

create policy p_settings_select on public.system_settings for select to authenticated using (public.is_admin());
create policy p_settings_update on public.system_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy p_settings_worker_all on public.system_settings for all to authenticated
using (public.is_service_account()) with check (public.is_service_account());

create policy p_results_select on public.task_results for select to authenticated using (public.is_active_user());
create policy p_results_worker_all on public.task_results for all to authenticated
using (public.is_service_account()) with check (public.is_service_account());

create policy p_task_cost_events_select on public.task_cost_events for select to authenticated using (public.is_active_user());
create policy p_task_cost_events_worker_all on public.task_cost_events for all to authenticated
using (public.is_service_account()) with check (public.is_service_account());

create policy p_tasks_select on public.tasks for select to authenticated using (public.is_active_user());
create policy p_tasks_insert on public.tasks for insert to authenticated
with check (public.is_active_user() and created_by = public.current_profile_id());
create policy p_tasks_update on public.tasks for update to authenticated
using (public.is_active_user() and (created_by = public.current_profile_id() or public.is_admin()))
with check (public.is_active_user() and (created_by = public.current_profile_id() or public.is_admin()));
create policy p_tasks_delete on public.tasks for delete to authenticated
using (created_by = public.current_profile_id() or public.is_admin());
create policy p_tasks_worker_all on public.tasks for all to authenticated
using (public.is_service_account()) with check (public.is_service_account());

grant usage on schema public to authenticated, anonymous;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
grant execute on function public.get_app_public_settings() to anonymous;
grant execute on function public.get_supported_marketplaces() to anonymous;
grant execute on function public.get_default_image_model() to anonymous;
grant execute on function public.get_output_resolution() to anonymous;
grant execute on function public.get_max_competitor_images() to anonymous;
grant execute on function public.get_reference_image_limit() to anonymous;
grant execute on function public.get_user_email_by_login_id(text) to anonymous;
