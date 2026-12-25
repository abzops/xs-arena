-- XS Arena — plans that match the brochure, and Razorpay payment for them.
-- Undo: supabase/rollback/0033_plans_and_billing.down.sql
--
-- Prices (per centre, ₹ a month / a year — yearly = 10 months):
--   Starter ₹799 / ₹7,990 · Growth ₹1,999 / ₹19,990 · Pro ₹2,499 / ₹24,990
-- Limits (brochure 2026):
--   tables, consoles & tracks  2 / 6 / unlimited     staff logins besides the owner  1 / 3 / unlimited
--   floor, bills, UPI, shifts, online bookings, waiting list, expenses: every plan
--   XS AI  — / 300 a month / unlimited (fair use 3,000)    TV board: Pro
--   loyalty, RC fleet, full reports: Growth and Pro (not in the brochure; unchanged)
--
-- Access: a trial runs to trial_ends_at; a paid plan runs to paid_until plus 3 days' grace.
-- After that the centre can still sign in, see and export everything, but every change is
-- refused with XS402 until the owner pays (Settings → Plan). Payments come only from Razorpay
-- (Edge Functions arena-billing / arena-billing-webhook); the browser's word is never trusted.

-- ───────────────────────── 1. Prices ─────────────────────────
alter table public.plans add column if not exists price_month_paise integer;
alter table public.plans add column if not exists price_year_paise integer;
alter table public.plans add column if not exists tagline text;
update public.plans set price_month_paise = 79900,  price_year_paise = 799000,  tagline = 'Up to 2 tables'  where code = 'starter';
update public.plans set price_month_paise = 199900, price_year_paise = 1999000, tagline = 'Up to 6 tables'  where code = 'growth';
update public.plans set price_month_paise = 249900, price_year_paise = 2499000, tagline = 'Unlimited'       where code = 'pro';
alter table public.plans alter column price_month_paise set not null, alter column price_year_paise set not null;
grant select on public.plans to anon;   -- public pricing on the landing page

-- ───────────────────────── 2. Features and limits ─────────────────────────
-- kept for the undo script (supabase/rollback/0033_plans_and_billing.down.sql)
create table if not exists public._plan_features_before_0033 as table public.plan_features;
alter table public._plan_features_before_0033 enable row level security;
delete from public.plan_features;
insert into public.plan_features(plan, feature, limit_value)
select p.plan, f.feature, null from (values ('starter'), ('growth'), ('pro')) p(plan)
  cross join (values ('floor'), ('billing'), ('expenses'), ('waitlist'), ('reports_basic'), ('online_booking')) f(feature);
insert into public.plan_features(plan, feature, limit_value) values
  ('starter','resources',2),    ('growth','resources',6),    ('pro','resources',null),
  ('starter','staff_logins',1), ('growth','staff_logins',3), ('pro','staff_logins',null),
  ('growth','xs_ai',300),       ('pro','xs_ai',3000),
  ('growth','loyalty',null),    ('pro','loyalty',null),
  ('growth','rc_fleet',null),   ('pro','rc_fleet',null),
  ('growth','reports_full',null), ('pro','reports_full',null),
  ('growth','auto_whatsapp',500), ('pro','auto_whatsapp',2000),
  ('pro','tv_display',null);

-- ───────────────────────── 3. Subscription state ─────────────────────────
alter table public.centre_subscriptions add column if not exists billing_test boolean not null default false;
alter table public.centre_subscriptions add column if not exists period text check (period in ('month','year'));

-- Can the centre work right now? (trial running, or paid with 3 days' grace)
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

-- Every change goes through require_perm; when the plan has ended, only reading is allowed.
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

-- Direct table writes follow the plan too (these four are the only write policies; everything
-- else goes through functions that call require_perm). After a plan ends the owner can still
-- read everything, but can't change centre settings, customers or snacks until they pay.
-- The plan is checked in WITH CHECK (not USING) so a blocked change is an error the app shows,
-- not a silent "0 rows updated". Functions (billing, loyalty) run as owner and are not affected.
drop policy if exists centres_update on public.centres;
create policy centres_update on public.centres for update to authenticated
  using (has_perm(id, 'settings.manage')) with check (has_perm(id, 'settings.manage') and subscription_ok(id));
drop policy if exists customers_upd on public.customers;
create policy customers_upd on public.customers for update to authenticated
  using (has_perm(centre_id, 'customers.manage')) with check (has_perm(centre_id, 'customers.manage') and subscription_ok(centre_id));
drop policy if exists prod_ins on public.products;
create policy prod_ins on public.products for insert to authenticated
  with check (has_perm(centre_id, 'inventory.manage') and subscription_ok(centre_id));
drop policy if exists prod_upd on public.products;
create policy prod_upd on public.products for update to authenticated
  using (has_perm(centre_id, 'inventory.manage')) with check (has_perm(centre_id, 'inventory.manage') and subscription_ok(centre_id));

-- has_feature() is now false once the plan ends, so the snacks add-on check (0027) would blame
-- the add-on. Say what is really wrong.
create or replace function public._enforce_snacks_addon()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- create_centre adds a starter snack list in the same transaction; that stays, ready for when the add-on is turned on
  if tg_table_name = 'products' and tg_op = 'INSERT' and (select created_at from centres where id = new.centre_id) = now() then
    return new;
  end if;
  if not subscription_ok(new.centre_id) then
    raise exception 'XS402: Your XS Arena plan has ended. The owner can choose a plan in Settings → Plan to continue.' using errcode = '42501';
  end if;
  if not has_feature(new.centre_id, 'snacks') then
    raise exception 'Snacks & stock is an add-on. The owner can add it from Settings → Plan.';
  end if;
  return new;
end $$;

-- ───────────────────────── 4. Limits ─────────────────────────
-- Tables, consoles and tracks: checked whenever one becomes active (designer, setup, AI, anything).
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
drop trigger if exists resources_plan_limit on public.resources;
create trigger resources_plan_limit before insert or update of status on public.resources
  for each row execute function public._resource_limit();

-- Staff logins: the owner doesn't count.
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
drop trigger if exists centre_staff_plan_limit on public.centre_staff;
create trigger centre_staff_plan_limit before insert or update of status, role on public.centre_staff
  for each row execute function public._staff_limit();

-- save_staff had its own count (owner included); the trigger above replaces it.
do $$ declare v_src text; begin
  select pg_get_functiondef(p.oid) into v_src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'save_staff' limit 1;
  if v_src is not null and position('feature_limit(p_centre, ''staff_logins'')' in v_src) > 0 then
    v_src := replace(v_src, 'v_limit := feature_limit(p_centre, ''staff_logins'');', 'v_limit := null; -- checked by centre_staff_plan_limit');
    execute v_src;
  end if;
end $$;

-- XS AI: commands counted per calendar month (centre's time zone).
create table if not exists public.ai_usage (
  centre_id uuid not null references public.centres(id) on delete cascade,
  month date not null,
  used integer not null default 0,
  primary key (centre_id, month)
);
alter table public.ai_usage enable row level security;
create policy ai_usage_read on public.ai_usage for select to authenticated using (is_centre_member(centre_id));
grant select on public.ai_usage to authenticated;

create or replace function public.ai_use(p_centre uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_limit int; v_month date; v_used int; tz text;
begin
  perform require_perm(p_centre, 'floor.operate');
  if not has_feature(p_centre, 'xs_ai') then
    raise exception 'XS402: XS AI is part of the Growth and Pro plans. Upgrade in Settings → Plan.' using errcode = '42501';
  end if;
  select timezone into tz from centres where id = p_centre;
  v_month := date_trunc('month', now() at time zone coalesce(tz, 'Asia/Kolkata'))::date;
  v_limit := feature_limit(p_centre, 'xs_ai');
  insert into ai_usage(centre_id, month, used) values (p_centre, v_month, 0) on conflict do nothing;
  select used into v_used from ai_usage where centre_id = p_centre and month = v_month for update;
  if v_limit is not null and v_used >= v_limit then
    -- Pro is the biggest plan: no "upgrade" for it (QA b2aa2a7 small point 2)
    if v_limit >= coalesce((select limit_value from plan_features where plan = 'pro' and feature = 'xs_ai'), 0) then
      raise exception 'XS429: You have used all % XS AI commands this month. They start again on the 1st; until then, use the buttons.', v_limit using errcode = 'P0001';
    end if;
    raise exception 'XS429: You have used all % XS AI commands this month. Upgrade to Pro for more, or use the buttons.', v_limit using errcode = 'P0001';
  end if;
  update ai_usage set used = used + 1 where centre_id = p_centre and month = v_month;
  return jsonb_build_object('used', v_used + 1, 'limit', v_limit);
end $$;
revoke execute on function public.ai_use(uuid) from public, anon;
grant execute on function public.ai_use(uuid) to authenticated;

-- ───────────────────────── 5. Payments ─────────────────────────
create table if not exists public.saas_payments (
  id           uuid primary key default gen_random_uuid(),
  centre_id    uuid not null references public.centres(id),
  plan         text not null references public.plans(code),
  period       text not null check (period in ('month','year')),
  months       int  not null check (months between 1 and 36),
  amount_paise int  not null check (amount_paise >= 100),
  status       text not null default 'created' check (status in ('created','paid','expired','cancelled','failed')),
  mode         text check (mode in ('test','live')),
  link_id      text unique,
  link_url     text,
  payment_id   text unique,
  created_by   uuid not null,
  created_at   timestamptz not null default now(),
  paid_at      timestamptz,
  period_start timestamptz,
  period_end   timestamptz
);
create index if not exists saas_payments_centre_idx on public.saas_payments (centre_id, created_at desc);
-- Upgrading again after an undo: the undo kept the payments as _saas_payments_0033; bring them back
-- (same ids, so 0035 finds their paid periods). Not there on a first upgrade.
do $$ begin
  if to_regclass('public._saas_payments_0033') is not null then
    insert into public.saas_payments(id, centre_id, plan, period, months, amount_paise, status, mode, link_id, link_url, payment_id,
                                     created_by, created_at, paid_at, period_start, period_end)
    select id, centre_id, plan, period, months, amount_paise, status, mode, link_id, link_url, payment_id,
           created_by, created_at, paid_at, period_start, period_end
      from public._saas_payments_0033
    on conflict (id) do nothing;
    drop table public._saas_payments_0033;
  end if;
end $$;
alter table public.saas_payments enable row level security;
create policy saas_payments_read on public.saas_payments for select to authenticated
  using (exists (select 1 from centre_staff s where s.centre_id = saas_payments.centre_id and s.user_id = auth.uid() and s.status = 'active' and s.role = 'owner'));
grant select on public.saas_payments to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  execute 'grant select, insert, update on public.saas_payments to service_role';
end if; end $$;

-- Owner only. Checks the plan fits what the centre already has, then returns what the link needs.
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
revoke all on function public.prepare_saas_payment(uuid, text, text) from public, anon;
grant execute on function public.prepare_saas_payment(uuid, text, text) to authenticated;

-- Service role only: Razorpay says the link is paid → switch plan and extend.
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
revoke all on function public.apply_saas_payment(text, text, int) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  execute 'grant execute on function public.apply_saas_payment(text, text, int) to service_role';
end if; end $$;

-- ───────────────────────── 6. What the app sees ─────────────────────────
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

-- Usage numbers for the Plan page.
create or replace function public.plan_usage(p_centre uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare tz text;
begin
  if not is_centre_member(p_centre) then raise exception 'Not allowed'; end if;
  select timezone into tz from centres where id = p_centre;
  return jsonb_build_object(
    'resources', (select count(*) from resources where centre_id = p_centre and status = 'active'),
    'staff', (select count(*) from centre_staff where centre_id = p_centre and status = 'active' and role <> 'owner'),
    'ai_used', coalesce((select used from ai_usage where centre_id = p_centre
        and month = date_trunc('month', now() at time zone coalesce(tz, 'Asia/Kolkata'))::date), 0));
end $$;
revoke execute on function public.plan_usage(uuid) from public, anon;
grant execute on function public.plan_usage(uuid) to authenticated;

revoke execute on function public.subscription_ok(uuid) from public, anon;
grant execute on function public.subscription_ok(uuid) to authenticated;
revoke execute on function public._resource_limit() from public, anon, authenticated;
revoke execute on function public._staff_limit() from public, anon, authenticated;
