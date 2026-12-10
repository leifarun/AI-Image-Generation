-- ============================================================
-- 0071：调整加量包审批链
-- 运营 -> 同部门主管（跳过组长）
-- 组长 -> 同部门主管
-- 主管 -> 管理员
-- 管理员不申请，直接调整职位月度总额度
-- 执行位置：Supabase SQL Editor
-- ============================================================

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
$$;

grant execute on function public.submit_quota_request(numeric, text) to authenticated;
grant execute on function public.submit_quota_request(numeric, text) to service_role;

notify pgrst, 'reload schema';
