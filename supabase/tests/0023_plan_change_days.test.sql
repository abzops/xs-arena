-- XS Arena — what a payment buys, after 0035 (Abhinand's rules of 24 Dec, xs-standard 3a), with
-- XS Gym's case table (feat/trial-end-notice 561869b: test_end_days, test_qa_g4, test_periods)
-- written for Arena's prices (₹799 / ₹1,999 / ₹2,499 a month; yearly = 10 months).
-- now() is fixed inside each DO block (one transaction), so the expected dates are exact.
-- After every money case the always-true rules are checked (pg_temp.rules).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create temp table owners(centre_id uuid primary key, user_id uuid);
grant all on owners to authenticated;

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.reset() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise exception '%: expected % but got %', label, want, got; end if; end $$;
create or replace function pg_temp.near(label text, got timestamptz, want timestamptz) returns void language plpgsql as $$
begin if got is null or abs(extract(epoch from got - want)) > 1 then raise exception '%: expected % but got %', label, want, got; end if; end $$;
create or replace function pg_temp.expect_error(p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_like || '%' then raise exception 'Expected error like "%" but got "%"', p_like, sqlerrm; end if;
    return;
  end;
  raise exception 'Expected an error like "%" for: %', p_like, p_sql;
end $$;
-- a centre (as the owner), then set its subscription as the service would
create or replace function pg_temp.centre(p_name text, p_plan text, p_status text, p_paid_until timestamptz, p_trial_end timestamptz)
returns uuid language plpgsql as $$
declare c uuid; u uuid := gen_random_uuid();
begin
  -- each case has its own owner (an account may only create a few centres)
  insert into auth.users(id, email, raw_user_meta_data) values (u, u || '@days.test.local', '{"display_name":"Owner Days"}');
  perform pg_temp.as_user(u);
  c := create_centre(p_name);
  perform pg_temp.reset();
  insert into owners values (c, u);
  perform pg_temp.reset();
  update centre_subscriptions set plan = p_plan, status = p_status, paid_until = p_paid_until,
         trial_ends_at = coalesce(p_trial_end, now() - interval '30 days') where centre_id = c;
  return c;
end $$;
grant execute on all functions in schema pg_temp to authenticated;


-- Time passes for one centre: every date moves d earlier.
create or replace function pg_temp.pass(c uuid, d interval) returns void language plpgsql as $$
begin
  update saas_periods set starts_at = starts_at - d, ends_at = ends_at - d, anchor_at = anchor_at - d where centre_id = c;
  update centre_subscriptions set trial_ends_at = trial_ends_at - d, paid_until = paid_until - d where centre_id = c;
  update saas_payments set created_at = created_at - d, paid_at = paid_at - d where centre_id = c;
end $$;
-- The pay sheet's quote, as the owner sees it.
create or replace function pg_temp.quote(c uuid, p_plan text, p_period text) returns jsonb language plpgsql as $$
declare q jsonb;
begin
  perform pg_temp.as_user((select user_id from owners where centre_id = c));
  q := quote_saas_payment(c, p_plan, p_period);
  perform pg_temp.reset();
  return q;
end $$;
-- A payment link for what the pay sheet quoted, paid at p_paid (null = now), applied as the webhook does.
create or replace function pg_temp.pay_at(c uuid, p_plan text, p_period text, p_link text, p_paid timestamptz) returns jsonb language plpgsql as $$
declare q jsonb; r jsonb;
begin
  q := pg_temp.quote(c, p_plan, p_period);
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by, quote, created_at)
  values (c, p_plan, p_period, (q->>'months')::int, (q->>'cash')::int, 'live', p_link, (select user_id from owners where centre_id = c), q,
          least(now(), coalesce(p_paid, now()) - interval '1 minute'));
  r := apply_saas_payment(p_link, 'pay_' || p_link, (q->>'cash')::int, p_paid);
  -- the dates shown before paying are the dates applied (same function, same moment)
  if p_paid is null and ((r->>'starts_at')::timestamptz <> (q->>'start')::timestamptz or (r->>'ends_at')::timestamptz <> (q->>'end')::timestamptz) then
    raise exception 'RULE %: shown % – %, applied % – %', p_link, q->>'start', q->>'end', r->>'starts_at', r->>'ends_at';
  end if;
  return q;
end $$;
create or replace function pg_temp.pay(c uuid, p_plan text, p_period text, p_link text) returns jsonb language plpgsql as $$
begin return pg_temp.pay_at(c, p_plan, p_period, p_link, null); end $$;
-- The rules that always hold for one centre (XS Gym's invariants without refunds).
create or replace function pg_temp.rules(c uuid, p_where text) returns void language plpgsql as $$
declare x saas_periods; prev saas_periods; v_in bigint; v_out bigint; v_ratio float8;
begin
  select coalesce(sum(credit_in_paise), 0), coalesce(sum(credit_out_paise), 0) into v_in, v_out from saas_periods where centre_id = c;
  if v_in <> v_out then raise exception 'RULE % [%]: credit in % <> credit out %', c, p_where, v_in, v_out; end if;
  if (select coalesce(sum(cash_paise), 0) from saas_periods where centre_id = c)
     <> (select coalesce(sum(amount_paise), 0) from saas_payments where centre_id = c and status = 'paid') then
    raise exception 'RULE % [%]: cash in periods <> money paid', c, p_where;
  end if;
  for x in select * from saas_periods where centre_id = c order by starts_at loop
    if x.status = 'closed' and x.credit_out_paise > _period_value(x) then raise exception 'RULE % [%]: gave % of %', c, p_where, x.credit_out_paise, _period_value(x); end if;
    if x.status = 'active' then
      if prev.id is not null and x.starts_at < prev.ends_at then raise exception 'RULE % [%]: periods overlap', c, p_where; end if;
      -- a month is 28–31 days (full calendar months in a run), so compare with an average month
      v_ratio := extract(epoch from (x.ends_at - x.starts_at)) / (x.months * 30.437 * 86400)
                 / (_period_value(x)::float8 / x.list_paise);
      if v_ratio < 0.9 or v_ratio > 1.1 then raise exception 'RULE % [%]: length % for value %/%', c, p_where, x.ends_at - x.starts_at, _period_value(x), x.list_paise; end if;
      prev := x;
    end if;
  end loop;
  if (select paid_until from centre_subscriptions where centre_id = c) is distinct from _chain_end(c) and _chain_end(c) is not null then
    raise exception 'RULE % [%]: paid_until <> end of the list', c, p_where;
  end if;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- ================================================================ the rule
do $$
begin
  perform pg_temp.eq('one setting: 2 days', _extra_days(), 2);
  -- an end in the middle of a day covers that day; then 2 more days, to 23:59:59 India time
  perform pg_temp.eq('mid-day end', _extra_until('2027-01-15 14:00+05:30'), '2027-01-18 00:00+05:30'::timestamptz);
  perform pg_temp.eq('midnight end covers the day before', _extra_until('2027-01-16 00:00+05:30'), '2027-01-18 00:00+05:30'::timestamptz);
  -- months on the India calendar (QA G4 fault 3) and full months (31 Jan → 28 Feb → 31 Mar)
  perform pg_temp.eq('1 Mar 00:30 IST + 1 month', _add_months_ist('2027-03-01 00:30+05:30', 1), '2027-04-01 00:30+05:30'::timestamptz);
  perform pg_temp.eq('31 Jan + 1', _add_months_ist('2027-01-31 12:00+05:30', 1), '2027-02-28 12:00+05:30'::timestamptz);
  perform pg_temp.eq('31 Jan + 2', _add_months_ist('2027-01-31 12:00+05:30', 2), '2027-03-31 12:00+05:30'::timestamptz);
end $$;


-- ================================================================ notices (popup + line at the top)
-- Trial ending in 2 days, tomorrow, today (never "0 days": days_left 0 is shown as "today");
-- ended (pay by …), last extra day, view only; suspended centres and Xelorsoft's demo: nothing.
do $$
declare c uuid; n jsonb; today_ist date := (now() at time zone 'Asia/Kolkata')::date;
  noon timestamptz := ((today_ist)::timestamp + interval '12 hours') at time zone 'Asia/Kolkata';
begin
  c := pg_temp.centre('Days Notice', 'pro', 'trialing', null, noon + interval '5 days');
  perform pg_temp.eq('no notice 5 days before', _end_notice(c), null::jsonb);
  update centre_subscriptions set trial_ends_at = noon + interval '2 days' where centre_id = c;
  n := _end_notice(c);
  perform pg_temp.eq('ending', n->>'stage', 'ending'); perform pg_temp.eq('in 2 days', (n->>'days_left')::int, 2);
  perform pg_temp.eq('trial kind', n->>'kind', 'trial');
  update centre_subscriptions set trial_ends_at = noon + interval '1 day' where centre_id = c;
  perform pg_temp.eq('tomorrow', (_end_notice(c)->>'days_left')::int, 1);
  update centre_subscriptions set trial_ends_at = now() + interval '1 minute' where centre_id = c;
  perform pg_temp.eq('today = 0', (_end_notice(c)->>'days_left')::int, 0);
  update centre_subscriptions set trial_ends_at = noon - interval '1 day' where centre_id = c;
  n := _end_notice(c);
  perform pg_temp.eq('pay by', n->>'stage', 'pay_by');
  perform pg_temp.eq('pay by = 23:59:59 IST of end day + 2', (n->>'pay_by')::timestamptz,
    ((today_ist + 1)::timestamp + interval '23:59:59') at time zone 'Asia/Kolkata');   -- ended yesterday: + 2 days = tomorrow
  perform pg_temp.eq('server date for once-a-day', n->>'today', today_ist::text);
  update centre_subscriptions set trial_ends_at = noon - interval '2 days' where centre_id = c;
  perform pg_temp.eq('last day', _end_notice(c)->>'stage', 'last_day');
  perform pg_temp.eq('still works on the last day', subscription_ok(c), true);
  update centre_subscriptions set trial_ends_at = noon - interval '3 days' where centre_id = c;
  perform pg_temp.eq('view only', _end_notice(c)->>'stage', 'view_only');
  perform pg_temp.eq('view only = not ok', subscription_ok(c), false);
  update centres set status = 'suspended' where id = c;
  perform pg_temp.eq('suspended: nothing', _end_notice(c), null::jsonb);
  update centres set status = 'active' where id = c;
  update centre_subscriptions set status = 'active', paid_until = null, trial_ends_at = now() - interval '9 days' where centre_id = c;
  perform pg_temp.eq('complimentary (demo): nothing', _end_notice(c), null::jsonb);
end $$;

-- ================================================================ four payment cases after a trial (test_end_days 1–4)
-- 1. Early: trial ends in 3 days, Starter paid now → added after the trial; the trial (Pro) stays until then.
do $$
declare c uuid; q jsonb;
begin
  c := pg_temp.centre('Days Early', 'pro', 'trialing', null, now() + interval '3 days');
  q := pg_temp.pay(c, 'starter', 'month', 'pl_early');
  perform pg_temp.near('starts at trial end', (q->>'start')::timestamptz, now() + interval '3 days');
  perform pg_temp.near('a full month', (q->>'end')::timestamptz, _add_months_ist(now() + interval '3 days', 1));
  perform pg_temp.eq('Pro until then', _plan_now(c), 'pro');
  perform pg_temp.eq('Starter from then', _plan_at(c, now() + interval '4 days'), 'starter');
  perform pg_temp.rules(c, 'early');
end $$;
-- 2. Within the 2 extra days: trial ended yesterday → starts when the trial ended (the 2 days are not free).
do $$
declare c uuid; q jsonb; e timestamptz := now() - interval '1 day';
begin
  c := pg_temp.centre('Days Within', 'pro', 'trialing', null, e);
  perform pg_temp.eq('still works', subscription_ok(c), true);
  q := pg_temp.pay(c, 'growth', 'month', 'pl_within');
  perform pg_temp.near('from the old end', (q->>'start')::timestamptz, e);
  perform pg_temp.near('end', (q->>'end')::timestamptz, _add_months_ist(e, 1));
  perform pg_temp.rules(c, 'within');
end $$;
-- 3. After view-only began: from the payment time less the 2 days already used (Abhinand: paid 5 Jan
--    10:00 for a month → ends 3 Feb 10:00).
do $$
declare c uuid; q jsonb;
begin
  c := pg_temp.centre('Days Late', 'pro', 'trialing', null, now() - interval '10 days');
  perform pg_temp.eq('view only', subscription_ok(c), false);
  q := pg_temp.pay(c, 'starter', 'month', 'pl_late');
  perform pg_temp.near('payment time less 2 days', (q->>'start')::timestamptz, now() - interval '2 days');
  perform pg_temp.near('a month from there', (q->>'end')::timestamptz, _add_months_ist(now() - interval '2 days', 1));
  perform pg_temp.eq('works again', subscription_ok(c), true);
  perform pg_temp.eq('Starter now', _plan_now(c), 'starter');
  perform pg_temp.rules(c, 'late');
end $$;
-- Abhinand's example in fixed dates (quote at a given time): trial ended 31 Dec 23:59:59, paid 5 Jan 10:00 → 3 Feb 10:00.
do $$
declare c uuid; q jsonb;
begin
  c := pg_temp.centre('Days Example', 'pro', 'trialing', null, '2027-12-31 23:59:59+05:30');
  q := _plan_quote(c, 'starter', 'month', '2028-01-05 10:00+05:30');
  perform pg_temp.eq('starts 3 Jan 10:00', (q->>'start')::timestamptz, '2028-01-03 10:00+05:30'::timestamptz);
  perform pg_temp.eq('ends 3 Feb 10:00', (q->>'end')::timestamptz, '2028-02-03 10:00+05:30'::timestamptz);
end $$;
-- 4. The time the customer paid counts: paid within the extra days, message arrives after view-only began.
do $$
declare c uuid; q jsonb; e timestamptz := now() - interval '10 days';
begin
  c := pg_temp.centre('Days Paid Time', 'pro', 'trialing', null, e);
  q := pg_temp.pay_at(c, 'starter', 'month', 'pl_paidtime', e + interval '1 day');
  perform pg_temp.near('starts when the trial ended', (select period_start from saas_payments where link_id = 'pl_paidtime'), e);
  perform pg_temp.near('paid_at kept', (select paid_at from saas_payments where link_id = 'pl_paidtime'), e + interval '1 day');
  perform pg_temp.eq('confirmed now', (select confirmed_at from saas_payments where link_id = 'pl_paidtime') = now(), true);
  perform pg_temp.rules(c, 'paid time');
end $$;
-- A payment time we cannot trust (in the future) falls back to when we heard of it.
do $$
declare c uuid; q jsonb;
begin
  c := pg_temp.centre('Days Future Time', 'pro', 'trialing', null, now() - interval '10 days');
  q := pg_temp.pay_at(c, 'starter', 'month', 'pl_future', now() + interval '3 days');
  perform pg_temp.near('paid_at = now', (select paid_at from saas_payments where link_id = 'pl_future'), now());
end $$;

-- ================================================================ renewals and month ends
-- Renewal paid early keeps every day and continues the run of full months.
do $$
declare c uuid; q1 jsonb; q2 jsonb;
begin
  c := pg_temp.centre('Days Renew', 'pro', 'trialing', null, now() - interval '10 days');
  q1 := pg_temp.pay(c, 'growth', 'month', 'pl_r1');
  q2 := pg_temp.pay(c, 'growth', 'month', 'pl_r2');
  perform pg_temp.eq('renewal', q2->>'kind', 'renewal');
  perform pg_temp.near('starts at the old end', (q2->>'start')::timestamptz, (q1->>'end')::timestamptz);
  perform pg_temp.near('two full months from the first start', (q2->>'end')::timestamptz, _add_months_ist((q1->>'start')::timestamptz, 2));
  perform pg_temp.rules(c, 'renew');
end $$;
-- 31 Jan → 28 Feb → 31 Mar (a paid plan that ended 28 Feb, renewed within the extra days).
do $$
declare c uuid; q jsonb; pid uuid;
begin
  c := pg_temp.centre('Days Month End', 'pro', 'trialing', null, '2027-01-31 12:00+05:30');
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by, status)
  values (c, 'starter', 'month', 1, 79900, 'live', 'pl_me1', (select user_id from owners where centre_id = c), 'paid') returning id into pid;
  insert into saas_periods(centre_id, payment_id, plan, period, months, starts_at, ends_at, list_paise, cash_paise, anchor_at, anchor_months)
  values (c, pid, 'starter', 'month', 1, '2027-01-31 12:00+05:30', '2027-02-28 12:00+05:30', 79900, 79900, '2027-01-31 12:00+05:30', 0);
  q := _plan_quote(c, 'starter', 'month', '2027-03-01 09:00+05:30');
  perform pg_temp.eq('from 28 Feb', (q->>'start')::timestamptz, '2027-02-28 12:00+05:30'::timestamptz);
  perform pg_temp.eq('to 31 Mar', (q->>'end')::timestamptz, '2027-03-31 12:00+05:30'::timestamptz);
end $$;
-- Yearly paid within the extra days of a trial: a full year from the trial end.
do $$
declare c uuid; q jsonb; e timestamptz := now() - interval '1 day';
begin
  c := pg_temp.centre('Days Year', 'pro', 'trialing', null, e);
  q := pg_temp.pay(c, 'pro', 'year', 'pl_year');
  perform pg_temp.near('a year', (q->>'end')::timestamptz, _add_months_ist(e, 12));
  perform pg_temp.eq('price', (q->>'cash')::int, 2499000);
  perform pg_temp.rules(c, 'year');
end $$;

-- ================================================================ shown before paying = applied (QA b2aa2a7 fault 1)
-- The quote says whether its start is fixed or "when you pay", and until when its dates hold.
do $$
declare c uuid; q jsonb; v_midnight timestamptz := ((((now() at time zone 'Asia/Kolkata')::date + 1)::timestamp) at time zone 'Asia/Kolkata');
begin
  c := pg_temp.centre('Shown Early', 'pro', 'trialing', null, now() + interval '3 days');
  q := pg_temp.quote(c, 'starter', 'month');
  perform pg_temp.eq('early: fixed start', (q->>'starts_at_payment')::boolean, false);
  perform pg_temp.eq('early: holds until the extra days end', (q->>'valid_until')::timestamptz, _extra_until(now() + interval '3 days'));
  c := pg_temp.centre('Shown Extra', 'pro', 'trialing', null, now() - interval '1 day');
  q := pg_temp.quote(c, 'starter', 'month');
  perform pg_temp.eq('in the extra days: fixed start', (q->>'starts_at_payment')::boolean, false);
  c := pg_temp.centre('Shown Late', 'pro', 'trialing', null, now() - interval '10 days');
  q := pg_temp.quote(c, 'starter', 'month');
  perform pg_temp.eq('view only: start when you pay', (q->>'starts_at_payment')::boolean, true);
  perform pg_temp.eq('view only: holds until midnight India time', (q->>'valid_until')::timestamptz, v_midnight);
  perform pg_temp.pay(c, 'starter', 'month', 'pl_shown_late');
  q := pg_temp.quote(c, 'growth', 'month');
  perform pg_temp.eq('upgrade now: start when you pay', (q->>'starts_at_payment')::boolean, true);
  perform pg_temp.eq('upgrade now: holds until midnight', (q->>'valid_until')::timestamptz, v_midnight);
  c := pg_temp.centre('Shown Trial Up', 'pro', 'trialing', null, now() + interval '5 days');
  perform pg_temp.pay(c, 'starter', 'month', 'pl_shown_t1');
  q := pg_temp.quote(c, 'growth', 'month');
  perform pg_temp.eq('upgrade after the trial: fixed start', (q->>'starts_at_payment')::boolean, false);
end $$;
-- QA's case: pay sheet in the last extra minutes (start = trial end), link made at 23:55, paid at
-- 00:05 (Razorpay keeps a link open at least 15 minutes). He gets the dates he was shown, not
-- "payment time less 2 days".
do $$
declare c uuid; q jsonb; r jsonb;
  v_until timestamptz := ((((now() at time zone 'Asia/Kolkata')::date)::timestamp) at time zone 'Asia/Kolkata');   -- last midnight
  e timestamptz := v_until - interval '2 days' - interval '1 second';                                          -- trial end, 2 days 1 s before it
begin
  if now() < v_until + interval '6 minutes' then v_until := v_until - interval '1 day'; e := e - interval '1 day'; end if;
  c := pg_temp.centre('Shown Midnight', 'pro', 'trialing', null, e);
  perform pg_temp.eq('valid until that midnight', _extra_until(e), v_until);
  q := _plan_quote(c, 'starter', 'month', v_until - interval '5 minutes');
  perform pg_temp.eq('sheet: starts at the trial end', (q->>'start')::timestamptz, e);
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by, quote, created_at)
  values (c, 'starter', 'month', 1, (q->>'cash')::int, 'live', 'pl_midnight', (select user_id from owners where centre_id = c), q, v_until - interval '5 minutes');
  r := apply_saas_payment('pl_midnight', 'pay_midnight', (q->>'cash')::int, v_until + interval '5 minutes');
  perform pg_temp.eq('applied start = shown start', (r->>'starts_at')::timestamptz, (q->>'start')::timestamptz);
  perform pg_temp.eq('applied end = shown end', (r->>'ends_at')::timestamptz, (q->>'end')::timestamptz);
  perform pg_temp.eq('Razorpay''s payment time is still recorded', (select paid_at from saas_payments where link_id = 'pl_midnight'), v_until + interval '5 minutes');
  perform pg_temp.rules(c, 'midnight');
  -- a link made after the dates stopped holding gets the new rule (the server refuses an old sheet)
  c := pg_temp.centre('Shown After Midnight', 'pro', 'trialing', null, e);
  q := _plan_quote(c, 'starter', 'month', v_until + interval '1 minute');
  perform pg_temp.eq('after midnight: start when you pay', (q->>'starts_at_payment')::boolean, true);
  perform pg_temp.eq('after midnight: payment time less 2 days', (q->>'start')::timestamptz, v_until + interval '1 minute' - interval '2 days');
end $$;
-- A start "when you pay", link made 23:55, paid 00:05: the start keeps the India day shown.
do $$
declare c uuid; q jsonb; r jsonb;
  v_mid timestamptz := ((((now() at time zone 'Asia/Kolkata')::date)::timestamp) at time zone 'Asia/Kolkata');
  day_of text := 'YYYY-MM-DD';
begin
  if now() < v_mid + interval '6 minutes' then v_mid := v_mid - interval '1 day'; end if;
  c := pg_temp.centre('Shown Day', 'pro', 'trialing', null, v_mid - interval '20 days');
  q := _plan_quote(c, 'starter', 'month', v_mid - interval '5 minutes');
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by, quote, created_at)
  values (c, 'starter', 'month', 1, (q->>'cash')::int, 'live', 'pl_day', (select user_id from owners where centre_id = c), q, v_mid - interval '5 minutes');
  r := apply_saas_payment('pl_day', 'pay_day', (q->>'cash')::int, v_mid + interval '5 minutes');
  perform pg_temp.eq('start keeps its India day', to_char((r->>'starts_at')::timestamptz at time zone 'Asia/Kolkata', day_of), to_char((q->>'start')::timestamptz at time zone 'Asia/Kolkata', day_of));
  perform pg_temp.eq('end keeps its India day', to_char((r->>'ends_at')::timestamptz at time zone 'Asia/Kolkata', day_of), to_char((q->>'end')::timestamptz at time zone 'Asia/Kolkata', day_of));
  perform pg_temp.rules(c, 'day');
end $$;

-- ================================================================ upgrades (QA G4 fault 2, test_periods QA 1)
-- Upgrade while a paid month runs: starts now, the unused Starter value comes off the price.
do $$
declare c uuid; q1 jsonb; q2 jsonb; v_left int;
begin
  c := pg_temp.centre('Days Upgrade', 'pro', 'trialing', null, now() - interval '10 days');
  q1 := pg_temp.pay(c, 'starter', 'month', 'pl_up1');
  perform pg_temp.pass(c, interval '10 days');
  v_left := floor(79900::numeric * extract(epoch from ((q1->>'end')::timestamptz - interval '10 days' - now()))
                  / extract(epoch from ((q1->>'end')::timestamptz - (q1->>'start')::timestamptz)))::int;
  q2 := pg_temp.pay(c, 'growth', 'month', 'pl_up2');
  perform pg_temp.eq('upgrade', q2->>'kind', 'upgrade');
  perform pg_temp.near('starts now', (q2->>'start')::timestamptz, now());
  perform pg_temp.eq('credit = unused Starter value', (q2->>'credit')::int, v_left);
  perform pg_temp.eq('pays the rest', (q2->>'cash')::int, 199900 - v_left);
  perform pg_temp.near('a full Growth month', (q2->>'end')::timestamptz, _add_months_ist(now(), 1));
  perform pg_temp.eq('Growth now', _plan_now(c), 'growth');
  perform pg_temp.eq('Starter closed', (select status from saas_periods where payment_id = (select id from saas_payments where link_id = 'pl_up1')), 'closed');
  perform pg_temp.rules(c, 'upgrade');
end $$;
-- QA 1: Starter, then Growth, then Pro on the same day: only Growth's unused value counts at the end.
do $$
declare c uuid; q jsonb; q3 jsonb; v_g saas_periods;
begin
  c := pg_temp.centre('Days Up Twice', 'pro', 'trialing', null, now() - interval '10 days');
  q := pg_temp.pay(c, 'starter', 'month', 'pl_t1');
  q := pg_temp.pay(c, 'growth', 'month', 'pl_t2');
  select * into v_g from saas_periods where payment_id = (select id from saas_payments where link_id = 'pl_t2');
  q3 := pg_temp.pay(c, 'pro', 'month', 'pl_t3');
  perform pg_temp.eq('credit = Growth value only', (q3->>'credit')::int, _period_ahead(v_g, now()));
  perform pg_temp.eq('nothing counted twice', (select count(*) from saas_periods where centre_id = c and status = 'active'), 1::bigint);
  perform pg_temp.rules(c, 'up twice');
end $$;
-- The reviewer's case (23 Dec): Starter yearly, then Pro monthly the same day. The unused Starter value
-- (more than the Pro price) is not refunded as cash: the full price is paid and the value becomes extra
-- Pro days, shown before paying. Value for value: ₹7,990 + ₹2,499 of Pro, not 396 days of Pro.
do $$
declare c uuid; q1 jsonb; q2 jsonb; v_left int;
begin
  c := pg_temp.centre('Days Year To Month', 'pro', 'trialing', null, now() - interval '10 days');
  q1 := pg_temp.pay(c, 'starter', 'year', 'pl_y1');
  v_left := (select _period_ahead(x, now()) from saas_periods x where payment_id = (select id from saas_payments where link_id = 'pl_y1'));
  q2 := pg_temp.pay(c, 'pro', 'month', 'pl_y2');
  perform pg_temp.eq('full price paid', (q2->>'cash')::int, 249900);
  perform pg_temp.eq('credit = unused Starter year', (q2->>'credit')::int, v_left);
  perform pg_temp.near('length = value ÷ Pro price × a month', (q2->>'end')::timestamptz,
    now() + (_add_months_ist(now(), 1) - now()) * (((q2->>'cash')::int + (q2->>'credit')::int)::float8 / 249900));
  perform pg_temp.eq('far less than 396 days', (q2->>'end')::timestamptz < now() + interval '140 days', true);
  perform pg_temp.eq('extra days shown', (q2->>'bonus_seconds')::int > 0, true);
  perform pg_temp.rules(c, 'year to month');
end $$;
-- Same plan, yearly over monthly, is an upgrade.
do $$
declare c uuid; q jsonb;
begin
  c := pg_temp.centre('Days Month To Year', 'pro', 'trialing', null, now() - interval '10 days');
  q := pg_temp.pay(c, 'growth', 'month', 'pl_my1');
  q := pg_temp.pay(c, 'growth', 'year', 'pl_my2');
  perform pg_temp.eq('upgrade', q->>'kind', 'upgrade');
  perform pg_temp.eq('pays the year less the unused month', (q->>'cash')::int < 1999000, true);
  perform pg_temp.rules(c, 'month to year');
end $$;
-- Upgrade during a trial waits for the trial end (free days kept), no credit to take.
do $$
declare c uuid; q jsonb;
begin
  c := pg_temp.centre('Days Trial Up', 'pro', 'trialing', null, now() + interval '5 days');
  q := pg_temp.pay(c, 'starter', 'month', 'pl_tu1');
  q := pg_temp.pay(c, 'pro', 'month', 'pl_tu2');
  perform pg_temp.near('starts at the trial end', (q->>'start')::timestamptz, now() + interval '5 days');
  perform pg_temp.eq('Pro (trial) until then', _plan_now(c), 'pro');
  perform pg_temp.rules(c, 'trial up');
end $$;

-- ================================================================ downgrade and second early payment (QA 3)
-- A smaller plan paid while Pro runs is added after the end; Pro stays until then.
do $$
declare c uuid; q1 jsonb; q2 jsonb;
begin
  c := pg_temp.centre('Days Downgrade', 'pro', 'trialing', null, now() - interval '10 days');
  q1 := pg_temp.pay(c, 'pro', 'month', 'pl_d1');
  q2 := pg_temp.pay(c, 'starter', 'month', 'pl_d2');
  perform pg_temp.near('after the Pro month', (q2->>'start')::timestamptz, (q1->>'end')::timestamptz);
  perform pg_temp.eq('full Starter price', (q2->>'cash')::int, 79900);
  perform pg_temp.eq('Pro now', _plan_now(c), 'pro');
  perform pg_temp.eq('Starter later', _plan_at(c, (q1->>'end')::timestamptz + interval '1 hour'), 'starter');
  perform pg_temp.rules(c, 'downgrade');
end $$;

-- ================================================================ the same webhook twice
do $$
declare c uuid; q jsonb; first timestamptz; r jsonb;
begin
  c := pg_temp.centre('Days Twice', 'pro', 'trialing', null, now() - interval '10 days');
  q := pg_temp.pay(c, 'growth', 'month', 'pl_twice');
  first := (select paid_until from centre_subscriptions where centre_id = c);
  r := apply_saas_payment('pl_twice', 'pay_pl_twice', (q->>'cash')::int);
  perform pg_temp.eq('already', (r->>'already')::boolean, true);
  perform pg_temp.eq('same date', (select paid_until from centre_subscriptions where centre_id = c), first);
  perform pg_temp.eq('one period', (select count(*) from saas_periods where centre_id = c), 1::bigint);
  perform pg_temp.rules(c, 'twice');
end $$;

-- ================================================================ random: many centres, many steps, rules after each
do $$
declare c uuid; i int; j int; v_plan text; v_period text; v_q jsonb; plans text[] := array['starter','growth','pro'];
begin
  perform setseed(0.24);
  for i in 1..6 loop
    c := pg_temp.centre('Days Random ' || i, 'pro', 'trialing', null, now() + make_interval(days => (random() * 20 - 10)::int));
    for j in 1..8 loop
      v_plan := plans[1 + floor(random() * 3)::int]; v_period := case when random() < 0.25 then 'year' else 'month' end;
      v_q := pg_temp.pay(c, v_plan, v_period, format('pl_rand_%s_%s', i, j));
      perform pg_temp.rules(c, format('random %s step %s (%s %s %s)', i, j, v_plan, v_period, v_q->>'kind'));
      perform pg_temp.pass(c, make_interval(days => floor(random() * 40)::int));
      perform pg_temp.rules(c, format('random %s after time passed', i));
    end loop;
  end loop;
end $$;

-- After the plan ends, direct changes to centre settings, customers and snacks are refused
-- with an error (not silently ignored); before that they work; reading still works.
do $$
declare c uuid; cust uuid; n int;
begin
  c := pg_temp.centre('Days Lapsed Edits', 'growth', 'active', now() + interval '10 days', null);
  insert into customers(centre_id, customer_no, phone, full_name) values (c, 1, '+919800000951', 'Old Name') returning id into cust;
  perform pg_temp.as_user((select user_id from owners where centre_id = c));
  update centres set phone = '9800000001' where id = c;
  get diagnostics n = row_count; perform pg_temp.eq('settings while paid', n, 1);
  insert into products(centre_id, name, price_paise) values (c, 'Coke', 4000);
  update customers set full_name = 'New Name' where id = cust;
  get diagnostics n = row_count; perform pg_temp.eq('customer while paid', n, 1);

  perform pg_temp.reset();
  update centre_subscriptions set paid_until = now() - interval '4 days' where centre_id = c;
  perform pg_temp.as_user((select user_id from owners where centre_id = c));
  perform pg_temp.expect_error(format('update centres set phone = %L where id = %L', '9800000002', c), 'row-level security');
  perform pg_temp.expect_error(format('update customers set full_name = %L where id = %L', 'Lapsed', cust), 'row-level security');
  perform pg_temp.expect_error(format('insert into products(centre_id, name, price_paise) values (%L, %L, 2000)', c, 'Chips'), 'row-level security');
  -- a snack price change hits the snacks check first: it must name the plan, not the add-on
  perform pg_temp.expect_error(format('update products set price_paise = 1 where centre_id = %L', c), 'plan has ended');
  perform pg_temp.eq('still readable', (select full_name from customers where id = cust), 'New Name');
  perform pg_temp.reset();
end $$;

\echo 'plan change days tests passed'
