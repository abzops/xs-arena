-- XS Arena — when a trial or paid plan ends, and one list of paid periods behind every plan and money
-- sum. Abhinand's rules of 24 Dec 2026 (claude/xs-standard.md 3a), in the working form of XS Gym's
-- feat/trial-end-notice 561869b (migrations end_days + paid_periods), with its QA cases.
--
-- Rules
--   * ONE setting, saas_settings.extra_days (2): extra days after ANY trial or paid plan ends. The
--     last extra day ends at 23:59:59 India time of (last day covered + 2 days). An end in the middle
--     of a day covers that whole day; an end at exactly 00:00 covers the day before. During the
--     extra days the centre works normally (popup + line at the top); after them, view only.
--   * The extra days are not free. A normal payment, a renewal or a smaller plan is added after the
--     end of what the centre has (paid time or trial); the trial or old plan stays until then.
--     Paid after view-only began: from the payment time less the 2 days already used
--     (paid 5 Jan 10:00 for a month → ends 3 Feb 10:00).
--   * An upgrade (bigger plan, or yearly over monthly of the same plan) starts now, or when a running
--     trial ends; it closes every paid period still ahead and takes their exact unused value as
--     credit off the price. Credit above the price becomes extra days.
--   * A month is a full calendar month in India time from the start of an unbroken run:
--     31 Jan → 28 Feb → 31 Mar.
--   * The time the customer paid counts (Razorpay's payment time), not when its message arrived.
--   * The pay sheet and the payment use the same function, so the dates shown are the dates applied.
--   * Always true (tests/0024): cash paid = value used + value still ahead; periods never overlap;
--     a period's length = its value ÷ the plan price × its months.
-- Arena has no refunds, cancel button or hand-made periods yet; those parts of Gym's rule are not here.
-- This replaces 0033's "3 days' grace" and its day conversion on a plan change.
-- Undo: supabase/rollback/0035_end_days_and_periods.down.sql

-- ───────────────────────── the one setting ─────────────────────────
create table public.saas_settings (
  id          boolean primary key default true check (id),
  extra_days  int not null default 2 check (extra_days between 0 and 14),
  updated_at  timestamptz not null default now()
);
insert into public.saas_settings default values;
alter table public.saas_settings enable row level security;   -- read through functions only
comment on column public.saas_settings.extra_days is 'Extra days after any trial or paid plan ends (normal work, then view-only). Used by every screen and text.';

create function public._extra_days() returns int language sql stable security definer set search_path = public as $$
  select coalesce((select extra_days from saas_settings), 2);
$$;

-- Months on the India calendar: 1 March 00:30 IST + 1 month = 1 April 00:30 IST.
create function public._add_months_ist(p_from timestamptz, p_months int)
returns timestamptz language sql immutable set search_path = '' as $$
  select ((p_from at time zone 'Asia/Kolkata') + make_interval(months => p_months)) at time zone 'Asia/Kolkata';
$$;

-- Exclusive end of the extra days: midnight India time after the last extra day.
create function public._extra_until(p_end timestamptz)
returns timestamptz language sql stable security definer set search_path = public as $$
  select case when p_end is null then null when p_end = 'infinity' then 'infinity'::timestamptz else
    ((((p_end - interval '1 second') at time zone 'Asia/Kolkata')::date + _extra_days() + 1)::timestamp at time zone 'Asia/Kolkata') end;
$$;

-- ───────────────────────── the list of paid periods ─────────────────────────
create table public.saas_periods (
  id               uuid primary key default gen_random_uuid(),
  centre_id        uuid not null references public.centres(id) on delete cascade,
  payment_id       uuid unique references public.saas_payments(id) on delete cascade,
  plan             text not null references public.plans(code),
  period           text not null check (period in ('month','year')),
  months           int  not null check (months > 0),
  starts_at        timestamptz not null,
  ends_at          timestamptz not null check (ends_at >= starts_at),
  list_paise       int  not null check (list_paise > 0),        -- price of the plan for these months
  cash_paise       int  not null default 0 check (cash_paise >= 0),        -- money paid for it
  credit_in_paise  int  not null default 0 check (credit_in_paise >= 0),   -- unused value brought in by an upgrade
  credit_out_paise int  not null default 0 check (credit_out_paise >= 0),  -- unused value given to an upgrade
  anchor_at        timestamptz not null,                                   -- start of the unbroken run of full months
  anchor_months    int  not null default 0,                                -- months of that run before this period
  status           text not null default 'active' check (status in ('active','closed')),
  closed_by        uuid references public.saas_periods(id),
  created_at       timestamptz not null default now()
);
create index saas_periods_centre_idx on public.saas_periods (centre_id, starts_at);
alter table public.saas_periods enable row level security;
create policy saas_periods_read on public.saas_periods for select to authenticated
  using (exists (select 1 from centre_staff s where s.centre_id = saas_periods.centre_id and s.user_id = auth.uid() and s.status = 'active' and s.role = 'owner'));
grant select on public.saas_periods to authenticated;

alter table public.saas_payments add column quote jsonb, add column confirmed_at timestamptz;
comment on column public.saas_payments.paid_at is 'When the customer paid (Razorpay''s payment time).';
comment on column public.saas_payments.confirmed_at is 'When the payment reached XS Arena (webhook or check).';

create function public._period_value(x public.saas_periods) returns int language sql immutable set search_path = '' as $$
  select x.cash_paise + x.credit_in_paise;
$$;
-- Unused value of a period after p_at.
create function public._period_ahead(x public.saas_periods, p_at timestamptz) returns int language sql immutable set search_path = public as $$
  select case when x.ends_at <= p_at or x.ends_at <= x.starts_at then 0
              else floor(_period_value(x)::numeric * extract(epoch from (x.ends_at - greatest(p_at, x.starts_at)))
                         / extract(epoch from (x.ends_at - x.starts_at)))::int end;
$$;
create function public._chain_end(p_centre uuid) returns timestamptz language sql stable security definer set search_path = public as $$
  select max(ends_at) from saas_periods where centre_id = p_centre and status = 'active';
$$;

-- End of what the centre has: paid periods, trial, or an older paid date. 'infinity' = no end
-- (Xelorsoft's own demo, complimentary); null = no subscription at all, or 'cancelled' (Arena has no
-- cancel button: only Xelorsoft sets it, and it means no access; rule 3a.10's 2 days after a
-- cancellation needs a cancel date, added when a cancel feature is built).
create function public._access_end(p_centre uuid) returns timestamptz language sql stable security definer set search_path = public as $$
  select case
    when s.centre_id is null or s.status = 'cancelled' then null
    when s.status = 'active' and s.paid_until is null and _chain_end(p_centre) is null then 'infinity'::timestamptz
    else nullif(greatest(coalesce(_chain_end(p_centre), '-infinity'), coalesce(s.trial_ends_at, '-infinity'),
                         coalesce(s.paid_until, '-infinity')), '-infinity'::timestamptz) end
  from (select 1) one left join centre_subscriptions s on s.centre_id = p_centre;
$$;

-- Can the centre make changes now: before its end, or within the extra days.
create or replace function public.subscription_ok(p_centre uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(now() < _extra_until(_access_end(p_centre)), false);
$$;

-- Plan in force at p_at: the paid period covering it, then the trial, then the last paid period
-- (during the extra days), then the subscription's own plan.
create function public._plan_at(p_centre uuid, p_at timestamptz) returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select x.plan from saas_periods x where x.centre_id = p_centre and x.status = 'active'
       and x.starts_at <= p_at and p_at < x.ends_at order by x.starts_at desc limit 1),
    (select s.plan from centre_subscriptions s where s.centre_id = p_centre and p_at < s.trial_ends_at),
    (select x.plan from saas_periods x where x.centre_id = p_centre and x.status = 'active'
       and x.starts_at <= p_at order by x.ends_at desc limit 1),
    (select s.plan from centre_subscriptions s where s.centre_id = p_centre));
$$;
create function public._plan_now(p_centre uuid) returns text language sql stable security definer set search_path = public as $$
  select _plan_at(p_centre, now());
$$;

-- Features and limits follow the plan in force now.
create or replace function public.has_feature(p_centre uuid, p_feature text)
returns boolean language sql stable security definer set search_path = public as $$
  select subscription_ok(p_centre) and (exists (
      select 1 from plan_features pf where pf.plan = _plan_now(p_centre) and pf.feature = p_feature)
    or exists (
      select 1 from centre_addons ad where ad.centre_id = p_centre and ad.addon = p_feature and ad.active));
$$;
create or replace function public.feature_limit(p_centre uuid, p_feature text)
returns integer language sql stable security definer set search_path = public as $$
  select pf.limit_value from plan_features pf where pf.plan = _plan_now(p_centre) and pf.feature = p_feature;
$$;
create or replace function public._resource_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_limit int; v_n int;
begin
  if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active') then return new; end if;
  select pf.limit_value into v_limit from plan_features pf where pf.plan = _plan_now(new.centre_id) and pf.feature = 'resources';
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
  select pf.limit_value into v_limit from plan_features pf where pf.plan = _plan_now(new.centre_id) and pf.feature = 'staff_logins';
  if v_limit is null then return new; end if;
  select count(*) into v_n from centre_staff where centre_id = new.centre_id and status = 'active' and role <> 'owner' and id <> new.id;
  if v_n >= v_limit then
    raise exception 'XS402: Your plan allows % staff login(s) besides the owner. Upgrade in Settings → Plan to add more.', v_limit using errcode = '42501';
  end if;
  return new;
end $$;

-- ───────────────────────── the one money function ─────────────────────────
-- What a payment for (plan, period) does if the money arrives at p_at. Quoting (pay sheet): p_cash
-- is null. Applying: the cash actually paid is passed in, and the credit is worked out again from the
-- periods ahead at the payment time (another payment may have come in between).
create function public._plan_quote(p_centre uuid, p_plan text, p_period text, p_at timestamptz, p_cash int default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  s centre_subscriptions; pl plans;
  v_months int := case when p_period = 'year' then 12 else 1 end;
  v_list int; v_free timestamptz := p_at; v_u timestamptz;
  v_ahead uuid[]; v_first saas_periods; v_last saas_periods; v_up boolean := false;
  v_credit int := 0; v_cash int; v_value int;
  v_start timestamptz; v_end timestamptz; v_full timestamptz; v_anchor timestamptz; v_amonths int := 0;
  v_e timestamptz; v_kind text; v_valid timestamptz; v_had interval;
  v_rank_new int; v_rank_old int; v_atpay boolean := false;
  -- end of this India day: a start "when you pay" keeps its day on the pay sheet until midnight
  v_day_end timestamptz := (((p_at at time zone 'Asia/Kolkata')::date + 1)::timestamp at time zone 'Asia/Kolkata');
begin
  select * into s from centre_subscriptions where centre_id = p_centre;
  select * into pl from plans where code = p_plan;
  v_list := case when p_period = 'year' then pl.price_year_paise else pl.price_month_paise end;
  v_rank_new := pl.sort;
  -- a running trial: an upgrade waits for its end
  if p_at < s.trial_ends_at then v_free := s.trial_ends_at; end if;
  v_u := greatest(p_at, v_free);
  select coalesce(array_agg(x.id order by x.starts_at), '{}') into v_ahead
    from saas_periods x where x.centre_id = p_centre and x.status = 'active' and x.ends_at > v_u;
  select * into v_first from saas_periods x where x.centre_id = p_centre and x.status = 'active' and x.ends_at > v_u order by x.starts_at limit 1;
  if v_first.id is not null then
    select sort into v_rank_old from plans where code = v_first.plan;
    v_up := v_rank_new > v_rank_old or (p_plan = v_first.plan and p_period = 'year' and v_first.period = 'month');
  end if;

  if v_up then
    v_kind := 'upgrade';
    v_start := v_u;
    select coalesce(sum(_period_ahead(x, v_u)), 0)::int into v_credit from saas_periods x where x.id = any (v_ahead);
    v_cash := coalesce(p_cash, case when v_credit <= v_list - 100 then v_list - v_credit else v_list end);
    v_value := v_cash + v_credit;
    v_anchor := v_start;
    v_full := _add_months_ist(v_start, v_months);
    v_end := v_start + (v_full - v_start) * (v_value::float8 / v_list);
    v_atpay := not (v_u > p_at);
    v_valid := case when v_u > p_at then v_u else v_day_end end;
  else
    v_cash := coalesce(p_cash, v_list);
    v_value := v_cash;
    v_e := nullif(_access_end(p_centre), 'infinity');
    if v_e is null then
      v_start := p_at; v_atpay := true; v_valid := v_day_end;
    elsif p_at < _extra_until(v_e) then
      v_start := v_e; v_valid := _extra_until(v_e);              -- early, or within the extra days
    else
      -- view-only already: from the payment time less the extra days already used
      v_had := least(make_interval(days => _extra_days()), _extra_until(v_e) - v_e);
      v_start := p_at - v_had; v_atpay := true; v_valid := v_day_end;
    end if;
    select * into v_last from saas_periods x where x.centre_id = p_centre and x.status = 'active' order by x.ends_at desc limit 1;
    v_kind := 'new';
    if v_last.id is not null and v_start = v_last.ends_at then
      select sort into v_rank_old from plans where code = v_last.plan;
      v_kind := case when v_rank_new > v_rank_old or (p_plan = v_last.plan and p_period = 'year' and v_last.period = 'month') then 'upgrade'
                     when p_plan = v_last.plan then 'renewal' else 'new' end;
    end if;
    -- continue an unbroken run of full months (31 Jan → 28 Feb → 31 Mar)
    if v_last.id is not null and v_last.ends_at = v_start and _period_value(v_last) = v_last.list_paise and v_last.credit_out_paise = 0 then
      v_anchor := v_last.anchor_at; v_amonths := v_last.anchor_months + v_last.months;
    else
      v_anchor := v_start; v_amonths := 0;
    end if;
    v_full := _add_months_ist(v_anchor, v_amonths + v_months);
    v_end := case when v_value >= v_list then v_full else v_start + (v_full - v_start) * (v_value::float8 / v_list) end;
  end if;
  return jsonb_build_object('kind', v_kind, 'start', v_start, 'end', v_end, 'list', v_list, 'credit', v_credit,
    'cash', v_cash, 'value', v_value, 'months', v_months,
    'credit_from', case when v_up then to_jsonb(v_ahead) else '[]'::jsonb end,
    'anchor_at', v_anchor, 'anchor_months', v_amonths, 'valid_until', v_valid, 'starts_at_payment', v_atpay,
    'bonus_seconds', case when v_value > v_list then greatest(0, floor(extract(epoch from (v_end - _add_months_ist(v_start, v_months)))))::int else 0 end);
end $$;
revoke all on function public._plan_quote(uuid, text, text, timestamptz, int) from public, anon, authenticated;

-- Pay sheet: the owner's quote (dates and amount first), the same one the payment link uses.
create or replace function public.prepare_saas_payment(p_centre uuid, p_plan text, p_period text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c centres; pl plans; v_res int; v_staff int; v_res_lim int; v_staff_lim int; v_open int; v_email text; v_test boolean; q jsonb;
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
  q := _plan_quote(p_centre, p_plan, p_period, now());
  return jsonb_build_object(
    'centre_id', c.id, 'centre_name', c.name, 'centre_phone', c.phone, 'slug', c.slug,
    'user_id', auth.uid(), 'email', v_email,
    'plan', pl.code, 'plan_name', pl.name, 'period', p_period,
    'months', (q->>'months')::int,
    'amount_paise', (q->>'cash')::int,
    'list_paise', (q->>'list')::int,
    'billing_test', coalesce(v_test, false),
    'quote', q);
end $$;
revoke all on function public.prepare_saas_payment(uuid, text, text) from public, anon;
grant execute on function public.prepare_saas_payment(uuid, text, text) to authenticated;

-- The owner's pay sheet asks for the dates first (no link made, no rate limit).
create function public.quote_saas_payment(p_centre uuid, p_plan text, p_period text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (select 1 from centre_staff where centre_id = p_centre and user_id = auth.uid() and status = 'active' and role = 'owner') then
    raise exception 'XS403: only the owner can pay for XS Arena' using errcode = '42501';
  end if;
  if p_period not in ('month','year') or not exists (select 1 from plans where code = p_plan) then
    raise exception 'XS422: choose a plan and monthly or yearly' using errcode = 'P0001';
  end if;
  return _plan_quote(p_centre, p_plan, p_period, now()) - 'credit_from';
end $$;
revoke all on function public.quote_saas_payment(uuid, text, text) from public, anon;
grant execute on function public.quote_saas_payment(uuid, text, text) to authenticated;

-- The paid period one payment buys, at the time it was paid, written into the list (one place for
-- apply_saas_payment and for bringing payments back after an undo). Returns the quote used.
create function public._book_period(p_payment uuid, p_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p saas_payments; q jsonb; v_eff timestamptz; v_valid timestamptz; v_id uuid; x saas_periods; v_out int;
begin
  select * into p from saas_payments where id = p_payment;
  -- The pay sheet's dates hold until quote.valid_until (end of the extra days, end of the trial, or
  -- midnight for a start "when you pay"). Razorpay keeps a link open at least 15 minutes, so a link
  -- made just before that time can be paid just after it: such a payment gets the dates shown.
  v_valid := (p.quote->>'valid_until')::timestamptz;
  v_eff := case when v_valid is not null and p.created_at < v_valid and p_at >= v_valid then v_valid - interval '1 millisecond' else p_at end;
  q := _plan_quote(p.centre_id, p.plan, p.period, v_eff, p.amount_paise);

  insert into saas_periods(centre_id, payment_id, plan, period, months, starts_at, ends_at, list_paise, cash_paise, credit_in_paise, anchor_at, anchor_months)
  values (p.centre_id, p.id, p.plan, p.period, (q->>'months')::int, (q->>'start')::timestamptz, (q->>'end')::timestamptz,
          (q->>'list')::int, (q->>'cash')::int, (q->>'credit')::int, (q->>'anchor_at')::timestamptz, (q->>'anchor_months')::int)
  returning id into v_id;
  -- an upgrade closes every paid period still ahead and takes its unused value (written on both sides)
  if q->>'kind' = 'upgrade' and jsonb_array_length(q->'credit_from') > 0 then
    for x in select * from saas_periods where id in (select (jsonb_array_elements_text(q->'credit_from'))::uuid) for update loop
      v_out := _period_ahead(x, (q->>'start')::timestamptz);
      update saas_periods set status = 'closed', closed_by = v_id, credit_out_paise = v_out,
             ends_at = greatest(x.starts_at, least(x.ends_at, (q->>'start')::timestamptz))
       where id = x.id;
    end loop;
  end if;
  return q;
end $$;
revoke all on function public._book_period(uuid, timestamptz) from public, anon, authenticated;

-- Applying a payment (service role only). p_paid_at = Razorpay's payment time; a time we can't trust
-- (in the future, or before the link was made) falls back to now.
drop function public.apply_saas_payment(text, text, int);
create function public.apply_saas_payment(p_link_id text, p_payment_id text, p_amount_paise int, p_paid_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p saas_payments; s centre_subscriptions; q jsonb; v_at timestamptz; v_test boolean;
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
  v_at := case when p_paid_at is null or p_paid_at > now() + interval '5 minutes' or p_paid_at < p.created_at - interval '1 minute'
               then now() else p_paid_at end;
  q := _book_period(p.id, v_at);

  update centre_subscriptions
     set status = 'active', paid_until = _chain_end(p.centre_id), period = p.period,
         plan = case when (q->>'start')::timestamptz <= now() then p.plan else plan end, updated_at = now()
   where centre_id = p.centre_id;
  update saas_payments set status = 'paid', payment_id = p_payment_id, paid_at = v_at, confirmed_at = now(),
         period_start = (q->>'start')::timestamptz, period_end = (q->>'end')::timestamptz
   where id = p.id;
  insert into audit_logs(centre_id, actor_user_id, action, entity, entity_id, data)
  values (p.centre_id, null, 'billing.paid', 'saas_payment', p.id,
          jsonb_build_object('plan', p.plan, 'amount_paise', p.amount_paise, 'months', p.months, 'mode', p.mode, 'payment_id', p_payment_id,
                             'kind', q->>'kind', 'credit_paise', (q->>'credit')::int, 'starts_at', q->>'start', 'ends_at', q->>'end', 'paid_at', v_at));
  return jsonb_build_object('applied', true, 'already', false, 'paid_until', _chain_end(p.centre_id), 'centre_id', p.centre_id, 'plan', p.plan,
                            'starts_at', q->>'start', 'ends_at', q->>'end');
end $$;
revoke all on function public.apply_saas_payment(text, text, int, timestamptz) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  execute 'grant execute on function public.apply_saas_payment(text, text, int, timestamptz) to service_role';
end if; end $$;

-- ───────────────────────── the notice (popup + line at the top) ─────────────────────────
-- Same rule for trials and paid plans. null = nothing to say.
--   stage 'ending'    : ends within the next extra_days days (days_left 0 = today, 1 = tomorrow)
--   stage 'pay_by'    : ended, within the extra days (works as usual)
--   stage 'last_day'  : the last extra day
--   stage 'view_only' : after the extra days
create function public._end_notice(p_centre uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_end timestamptz; v_until timestamptz; v_kind text; v_stage text; v_days int;
  v_today date := (now() at time zone 'Asia/Kolkata')::date; v_last date; s centre_subscriptions;
begin
  if coalesce((select status from centres where id = p_centre), '') <> 'active' then return null; end if;   -- suspended by us
  select * into s from centre_subscriptions where centre_id = p_centre;
  v_end := _access_end(p_centre);
  if v_end is null or v_end = 'infinity' then return null; end if;
  v_kind := case when _chain_end(p_centre) >= coalesce(s.trial_ends_at, '-infinity') or coalesce(s.paid_until, '-infinity') > coalesce(s.trial_ends_at, '-infinity')
                 then 'plan' else 'trial' end;
  v_until := _extra_until(v_end);
  v_last := ((v_end - interval '1 second') at time zone 'Asia/Kolkata')::date;
  if now() < v_end then
    v_days := v_last - v_today;
    if v_days > _extra_days() then return null; end if;
    v_stage := 'ending';
  elsif now() < v_until then
    v_stage := case when v_today = ((v_until - interval '1 second') at time zone 'Asia/Kolkata')::date then 'last_day' else 'pay_by' end;
  else
    v_stage := 'view_only';
  end if;
  return jsonb_build_object('kind', v_kind, 'stage', v_stage, 'ends_at', v_end, 'days_left', v_days,
    'pay_by', v_until - interval '1 second', 'extra_days', _extra_days(), 'today', v_today);
end $$;
revoke all on function public._end_notice(uuid) from public, anon;

-- What the app sees: the plan in force now, the notice, and the paid end from the list.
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
  v_plan := coalesce(_plan_now(c.id), 'pro');
  v_ok := subscription_ok(c.id);
  return jsonb_build_object(
    'centre', to_jsonb(c), 'me', to_jsonb(st),
    'subscription', case when cs.centre_id is null then null else
       to_jsonb(cs) - 'billing_test' || jsonb_build_object('ok', v_ok, 'plan', v_plan, 'access_end', _access_end(c.id),
         'notice', _end_notice(c.id)) end,
    'plan', v_plan,
    'permissions', coalesce((select jsonb_agg(permission) from role_permissions where role = st.role), '[]'::jsonb),
    'features', case when not v_ok then '[]'::jsonb else coalesce((select jsonb_agg(f) from (
        select feature f from plan_features where plan = v_plan
        union select addon from centre_addons where centre_id = c.id and active) x), '[]'::jsonb) end,
    'limits', coalesce((select jsonb_object_agg(feature, limit_value) from plan_features where plan = v_plan and limit_value is not null), '{}'::jsonb),
    'addons', coalesce((select jsonb_agg(addon) from centre_addons where centre_id = c.id and active), '[]'::jsonb));
end $$;

revoke execute on function public._extra_days() from public, anon;
revoke execute on function public._extra_until(timestamptz) from public, anon;
revoke execute on function public._access_end(uuid) from public, anon;
revoke execute on function public._chain_end(uuid) from public, anon;
revoke execute on function public._plan_at(uuid, timestamptz) from public, anon;
revoke execute on function public._plan_now(uuid) from public, anon;
revoke execute on function public._period_ahead(public.saas_periods, timestamptz) from public, anon;
revoke execute on function public._period_value(public.saas_periods) from public, anon;
revoke execute on function public._add_months_ist(timestamptz, int) from public, anon;
revoke execute on function public._book_period(uuid, timestamptz) from public, anon, authenticated;

-- ───────────────────────── after an undo: bring the paid time back ─────────────────────────
-- The undo (rollback/0035…down.sql) keeps the list of paid periods, the stored quotes and each
-- centre's plan state in backup tables; the 0033 undo keeps the payments as _saas_payments_0033 and
-- 0033 brings them back. On a first upgrade none of these exist and nothing below happens.
--   * Saved periods come back exactly: same plan, dates, credit and unused value.
--   * A payment made while this was undone (paid under 0033's rule) has no saved period: it gets one
--     now by the rule above, at its payment time, after the saved ones, so nothing is counted twice.
do $$
declare c uuid; p saas_payments; q jsonb; v_cov text;
begin
  if to_regclass('public._saas_payments_0035') is not null then
    update saas_payments x set quote = b.quote, confirmed_at = b.confirmed_at from public._saas_payments_0035 b where b.id = x.id;
    drop table public._saas_payments_0035;
  end if;
  if to_regclass('public._saas_periods_0035') is not null then
    insert into saas_periods(id, centre_id, payment_id, plan, period, months, starts_at, ends_at, list_paise, cash_paise, credit_in_paise,
                             credit_out_paise, anchor_at, anchor_months, status, closed_by, created_at)
    select b.id, b.centre_id, b.payment_id, b.plan, b.period, b.months, b.starts_at, b.ends_at, b.list_paise, b.cash_paise, b.credit_in_paise,
           b.credit_out_paise, b.anchor_at, b.anchor_months, b.status, b.closed_by, b.created_at
      from public._saas_periods_0035 b
     where b.payment_id is null or exists (select 1 from saas_payments x where x.id = b.payment_id and x.status = 'paid');
    drop table public._saas_periods_0035;
  end if;
  for c in select distinct centre_id from saas_payments where status = 'paid' loop
    -- the plan state as it was just before the undo, and the paid end from the saved periods only
    if to_regclass('public._subscriptions_0035') is not null then
      update centre_subscriptions s set status = b.status, plan = b.plan, period = b.period
        from public._subscriptions_0035 b where b.centre_id = c and s.centre_id = c and exists (select 1 from saas_periods where centre_id = c);
    end if;
    update centre_subscriptions set paid_until = _chain_end(c),
           status = case when _chain_end(c) is not null then 'active' when status = 'active' and paid_until is not null then 'trialing' else status end
     where centre_id = c;
    -- payments made while undone, in the order they were paid
    for p in select * from saas_payments x where x.centre_id = c and x.status = 'paid'
               and not exists (select 1 from saas_periods y where y.payment_id = x.id) order by x.paid_at, x.created_at loop
      q := _book_period(p.id, coalesce(p.paid_at, p.created_at));
      update saas_payments set period_start = (q->>'start')::timestamptz, period_end = (q->>'end')::timestamptz where id = p.id;
      update centre_subscriptions set status = 'active', paid_until = _chain_end(c), period = p.period where centre_id = c;
      insert into audit_logs(centre_id, actor_user_id, action, entity, entity_id, data)
      values (c, null, 'billing.rebooked', 'saas_payment', p.id,
              jsonb_build_object('why', 'paid while 0035 was undone', 'starts_at', q->>'start', 'ends_at', q->>'end', 'credit_paise', (q->>'credit')::int));
    end loop;
    -- the plan in force now: the paid period covering now, else the trial (Pro), else the last paid plan
    select x.plan into v_cov from saas_periods x where x.centre_id = c and x.status = 'active' and x.starts_at <= now() and now() < x.ends_at
     order by x.starts_at desc limit 1;
    update centre_subscriptions s set plan = coalesce(v_cov, case when now() < s.trial_ends_at then 'pro' end,
             (select x.plan from saas_periods x where x.centre_id = c and x.status = 'active' order by x.ends_at desc limit 1), s.plan),
           updated_at = now()
     where s.centre_id = c;
  end loop;
  if to_regclass('public._subscriptions_0035') is not null then drop table public._subscriptions_0035; end if;
end $$;
