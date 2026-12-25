-- Undo of 0035_end_days_and_periods.sql. Built by scripts/make-rollback.py from the earlier migrations (exact old text).
-- Run in one transaction; tested by scripts/upgrade-test.sh (upgrade, undo, upgrade again).
begin;
drop function if exists public.apply_saas_payment(text, text, int, timestamptz);
drop function if exists public.quote_saas_payment(uuid, text, text);
create or replace function public.subscription_ok(p_centre uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from centre_subscriptions cs where cs.centre_id = p_centre and (
      (cs.status = 'trialing' and cs.trial_ends_at > now())
   or (cs.status in ('active','past_due') and (cs.paid_until is null or cs.paid_until + interval '3 days' > now()))));
$$;
create or replace function public.has_feature(p_centre uuid, p_feature text)
returns boolean language sql stable security definer set search_path = public as $$
  select subscription_ok(p_centre) and (exists (
      select 1 from centre_subscriptions cs join plan_features pf on pf.plan = cs.plan
      where cs.centre_id = p_centre and pf.feature = p_feature)
    or exists (
      select 1 from centre_addons ad where ad.centre_id = p_centre and ad.addon = p_feature and ad.active));
$$;
create or replace function public.require_perm(p_centre uuid, p_perm text)
returns void language plpgsql stable security definer set search_path = public as $$
declare v_stack text;
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '28000'; end if;
  if not has_perm(p_centre, p_perm) then raise exception 'You do not have permission for this action' using errcode = '42501'; end if;
  if p_perm <> 'reports.view' and not subscription_ok(p_centre) then
    -- Finishing what was already running stays open: a game running when the plan ends can
    -- still be stopped, billed and paid, and the day's cash drawer closed. Checked on the real
    -- call stack, so only these functions (and what they call) get through; nothing new starts.
    get diagnostics v_stack = pg_context;
    if v_stack !~ '\mfunction (public\.)?(end_session|tab_preview|close_tab|add_payment|close_shift)\(' then
      raise exception 'XS402: Your XS Arena plan has ended. The owner can choose a plan in Settings → Plan to continue.' using errcode = '42501';
    end if;
  end if;
end $$;
create or replace function public._resource_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_limit int; v_n int;
begin
  if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
  select pf.limit_value into v_limit from centre_subscriptions cs join plan_features pf on pf.plan = cs.plan
   where cs.centre_id = new.centre_id and pf.feature = 'resources';
  if v_limit is null then return new; end if;
  select count(*) into v_n from resources where centre_id = new.centre_id and status = 'active' and id <> new.id;
  if v_n >= v_limit then
    raise exception 'XS402: Your plan allows % tables, consoles and tracks. Upgrade in Settings → Plan to add more.', v_limit using errcode = '42501';
  end if;
  return new;
end $$;
create or replace function public._staff_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_limit int; v_n int;
begin
  if new.status <> 'active' or new.role = 'owner' or (tg_op = 'UPDATE' and old.status = 'active' and old.role <> 'owner') then return new; end if;
  select pf.limit_value into v_limit from centre_subscriptions cs join plan_features pf on pf.plan = cs.plan
   where cs.centre_id = new.centre_id and pf.feature = 'staff_logins';
  if v_limit is null then return new; end if;
  select count(*) into v_n from centre_staff where centre_id = new.centre_id and status = 'active' and role <> 'owner' and id <> new.id;
  if v_n >= v_limit then
    raise exception 'XS402: Your plan allows % staff login(s) besides the owner. Upgrade in Settings → Plan to add more.', v_limit using errcode = '42501';
  end if;
  return new;
end $$;
create or replace function public.prepare_saas_payment(p_centre uuid, p_plan text, p_period text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c centres; pl plans; v_res int; v_staff int; v_res_lim int; v_staff_lim int; v_open int; v_email text; v_test boolean;
begin
  if auth.uid() is null then raise exception 'XS401: sign in required' using errcode = '42501'; end if;
  if not exists (select 1 from centre_staff where centre_id = p_centre and user_id = auth.uid() and status = 'active' and role = 'owner') then
    raise exception 'XS403: only the owner can pay for XS Arena' using errcode = '42501';
  end if;
  if p_period not in ('month','year') then raise exception 'XS422: choose monthly or yearly' using errcode = 'P0001'; end if;
  select * into pl from plans where code = p_plan;
  if not found then raise exception 'XS422: that plan is not available' using errcode = 'P0001'; end if;
  select * into c from centres where id = p_centre;

  select count(*) into v_res from resources where centre_id = p_centre and status = 'active';
  select limit_value into v_res_lim from plan_features where plan = p_plan and feature = 'resources';
  if v_res_lim is not null and v_res > v_res_lim then
    raise exception 'XS409: % allows % tables, consoles and tracks; you have %. Choose a bigger plan or remove some in the floor designer.', pl.name, v_res_lim, v_res using errcode = 'P0001';
  end if;
  select count(*) into v_staff from centre_staff where centre_id = p_centre and status = 'active' and role <> 'owner';
  select limit_value into v_staff_lim from plan_features where plan = p_plan and feature = 'staff_logins';
  if v_staff_lim is not null and v_staff > v_staff_lim then
    raise exception 'XS409: % allows % staff login(s) besides you; you have %. Choose a bigger plan or turn some off in Team.', pl.name, v_staff_lim, v_staff using errcode = 'P0001';
  end if;

  select count(*) into v_open from saas_payments where centre_id = p_centre and created_at > now() - interval '1 hour';
  if v_open >= 10 then raise exception 'XS429: too many payment attempts. Please wait a while and try again.' using errcode = 'P0001'; end if;
  select email into v_email from auth.users where id = auth.uid();
  select billing_test into v_test from centre_subscriptions where centre_id = p_centre;
  return jsonb_build_object(
    'centre_id', c.id, 'centre_name', c.name, 'centre_phone', c.phone, 'slug', c.slug,
    'user_id', auth.uid(), 'email', v_email,
    'plan', pl.code, 'plan_name', pl.name, 'period', p_period,
    'months', case when p_period = 'year' then 12 else 1 end,
    'amount_paise', case when p_period = 'year' then pl.price_year_paise else pl.price_month_paise end,
    'billing_test', coalesce(v_test, false));
end $$;
create or replace function public.apply_saas_payment(p_link_id text, p_payment_id text, p_amount_paise int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p saas_payments; s centre_subscriptions; v_from timestamptz; v_to timestamptz; v_left interval; v_ratio numeric;
begin
  select * into p from saas_payments where link_id = p_link_id for update;
  if not found then raise exception 'XS404: payment not found' using errcode = 'P0001'; end if;
  if p.status = 'paid' then
    return jsonb_build_object('applied', false, 'already', true, 'paid_until', p.period_end, 'centre_id', p.centre_id);
  end if;
  if p_amount_paise is distinct from p.amount_paise then
    raise exception 'XS409: paid amount % does not match %', p_amount_paise, p.amount_paise using errcode = 'P0001';
  end if;
  select * into s from centre_subscriptions where centre_id = p.centre_id for update;
  if coalesce(p.mode, 'test') <> 'live' and not coalesce(s.billing_test, false) then
    raise exception 'XS403: a test-mode payment cannot be applied to this centre' using errcode = '42501';
  end if;
  -- a new period starts when the current one ends (a trial's remaining days are kept)
  -- Days already bought are never lost, and never upgraded for free:
  --  * trial days left are kept in full (the new period starts when the trial ends);
  --  * paid days left on the same plan are kept in full;
  --  * paid days left on another plan are converted by monthly price
  --    (10 Starter days at ₹799 = 3.2 Pro days at ₹2,499), like XS Salon's saas_paid.
  v_from := greatest(now(), case when s.status = 'trialing' then s.trial_ends_at end);
  if s.status in ('active','past_due') and s.paid_until is not null and s.paid_until > v_from then
    v_left := s.paid_until - v_from;
    if s.plan is distinct from p.plan then
      select o.price_month_paise::numeric / n.price_month_paise into v_ratio
        from plans o, plans n where o.code = s.plan and n.code = p.plan;
      v_left := make_interval(secs => extract(epoch from v_left) * coalesce(v_ratio, 1));
    end if;
    v_from := v_from + v_left;
  end if;
  v_to := v_from + make_interval(months => p.months);
  update centre_subscriptions set plan = p.plan, status = 'active', paid_until = v_to, period = p.period, updated_at = now()
   where centre_id = p.centre_id;
  update saas_payments set status = 'paid', payment_id = p_payment_id, paid_at = now(), period_start = v_from, period_end = v_to
   where id = p.id;
  insert into audit_logs(centre_id, actor_user_id, action, entity, entity_id, data)
  values (p.centre_id, null, 'billing.paid', 'saas_payment', p.id,
          jsonb_build_object('plan', p.plan, 'amount_paise', p.amount_paise, 'months', p.months, 'mode', p.mode, 'payment_id', p_payment_id, 'paid_until', v_to));
  return jsonb_build_object('applied', true, 'already', false, 'paid_until', v_to, 'centre_id', p.centre_id, 'plan', p.plan);
end $$;
create or replace function public.centre_context(p_slug text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare c centres; st centre_staff; cs centre_subscriptions; v_plan text; v_ok boolean;
begin
  if auth.uid() is null then return null; end if;
  perform claim_invites();
  select * into c from centres where slug = p_slug;
  if not found then return null; end if;
  select * into st from centre_staff where centre_id = c.id and user_id = auth.uid() and status = 'active';
  if not found then return null; end if;
  select * into cs from centre_subscriptions where centre_id = c.id;
  v_plan := coalesce(cs.plan, 'pro');
  v_ok := subscription_ok(c.id);
  return jsonb_build_object(
    'centre', to_jsonb(c), 'me', to_jsonb(st),
    'subscription', case when cs.centre_id is null then null else to_jsonb(cs) - 'billing_test' || jsonb_build_object('ok', v_ok) end,
    'plan', v_plan,
    'permissions', coalesce((select jsonb_agg(permission) from role_permissions where role = st.role), '[]'::jsonb),
    'features', case when not v_ok then '[]'::jsonb else coalesce((select jsonb_agg(f) from (
        select feature f from plan_features where plan = v_plan
        union select addon from centre_addons where centre_id = c.id and active) x), '[]'::jsonb) end,
    'limits', coalesce((select jsonb_object_agg(feature, limit_value) from plan_features where plan = v_plan and limit_value is not null), '{}'::jsonb),
    'addons', coalesce((select jsonb_agg(addon) from centre_addons where centre_id = c.id and active), '[]'::jsonb));
end $$;
create or replace function public.feature_limit(p_centre uuid, p_feature text)
returns integer language sql stable security definer set search_path = public as $$
  select pf.limit_value from centre_subscriptions cs join plan_features pf on pf.plan = cs.plan
  where cs.centre_id = p_centre and pf.feature = p_feature;
$$;
revoke all on function public.apply_saas_payment(text, text, int) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  execute 'grant execute on function public.apply_saas_payment(text, text, int) to service_role';
end if; end $$;
-- paid periods: the paid end stays in centre_subscriptions.paid_until (kept in step by 0035), so the
-- old rule sees the same paid date. The list, the stored quotes and each centre's plan state are
-- kept for upgrading again: 0035 brings them back exactly, then books payments made while undone.
drop table if exists public._saas_periods_0035, public._saas_payments_0035, public._subscriptions_0035;
create table public._saas_periods_0035 as table public.saas_periods;
create table public._saas_payments_0035 as select id, quote, confirmed_at from public.saas_payments;
create table public._subscriptions_0035 as select centre_id, status, plan, period, paid_until from public.centre_subscriptions;
alter table public._saas_periods_0035 enable row level security;
alter table public._saas_payments_0035 enable row level security;
alter table public._subscriptions_0035 enable row level security;
drop function if exists public._end_notice(uuid);
drop function if exists public._book_period(uuid, timestamptz);
drop function if exists public._plan_quote(uuid, text, text, timestamptz, int);
drop function if exists public._plan_now(uuid);
drop function if exists public._plan_at(uuid, timestamptz);
drop function if exists public._access_end(uuid);
drop function if exists public._chain_end(uuid);
drop function if exists public._period_ahead(public.saas_periods, timestamptz);
drop function if exists public._period_value(public.saas_periods);
drop table if exists public.saas_periods;
drop function if exists public._extra_until(timestamptz);
drop function if exists public._add_months_ist(timestamptz, int);
drop function if exists public._extra_days();
drop table if exists public.saas_settings;
alter table public.saas_payments drop column if exists quote, drop column if exists confirmed_at;
commit;
