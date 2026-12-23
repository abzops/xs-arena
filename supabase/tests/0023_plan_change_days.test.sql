-- XS Arena — what happens to days already bought when a payment arrives (plans 2026).
-- Paid days left on the same plan are kept; on another plan they are converted by monthly price
-- (like XS Salon's saas_paid); trial days left are kept in full; the same webhook twice changes
-- nothing. Then: after a plan ends, direct changes to settings, customers and snacks are refused.
-- now() is fixed inside each DO block (one transaction), so the expected dates are exact.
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
-- a live payment link for a plan, applied as the webhook would; returns the new paid_until
create or replace function pg_temp.pay(c uuid, p_plan text, p_period text, p_link text) returns timestamptz language plpgsql as $$
declare v_amount int; v_months int := case when p_period = 'year' then 12 else 1 end;
begin
  select case when p_period = 'year' then price_year_paise else price_month_paise end into v_amount from plans where code = p_plan;
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by)
  values (c, p_plan, p_period, v_months, v_amount, 'live', p_link, (select user_id from owners where centre_id = c));
  perform apply_saas_payment(p_link, 'pay_' || p_link, v_amount);
  return (select paid_until from centre_subscriptions where centre_id = c);
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- Upgrade: 10 paid Starter days left → Pro month. 10 × 799 / 2,499 = 3.197 Pro days, then the month.
do $$
declare c uuid; got timestamptz;
begin
  c := pg_temp.centre('Days Upgrade', 'starter', 'active', now() + interval '10 days', null);
  got := pg_temp.pay(c, 'pro', 'month', 'pl_up');
  perform pg_temp.near('upgrade', got, now() + make_interval(secs => 10 * 86400 * 799.0 / 2499) + interval '1 month');
  perform pg_temp.eq('now pro', (select plan from centre_subscriptions where centre_id = c), 'pro');
end $$;

-- Downgrade: 10 paid Pro days left → Starter month. 10 × 2,499 / 799 = 31.28 Starter days, then the month.
do $$
declare c uuid; got timestamptz;
begin
  c := pg_temp.centre('Days Downgrade', 'pro', 'active', now() + interval '10 days', null);
  got := pg_temp.pay(c, 'starter', 'month', 'pl_down');
  perform pg_temp.near('downgrade', got, now() + make_interval(secs => 10 * 86400 * 2499.0 / 799) + interval '1 month');
end $$;

-- The reviewer's case: Starter yearly (₹7,990) then Pro monthly (₹2,499) must not give 396 days of Pro.
do $$
declare c uuid; y timestamptz; got timestamptz;
begin
  c := pg_temp.centre('Days Year To Month', 'pro', 'trialing', null, now() - interval '1 day');
  y := pg_temp.pay(c, 'starter', 'year', 'pl_y1');
  perform pg_temp.near('a year of starter', y, now() + interval '1 year');
  got := pg_temp.pay(c, 'pro', 'month', 'pl_y2');
  perform pg_temp.near('year to month, plan changed', got,
    now() + make_interval(secs => extract(epoch from (y - now())) * 799.0 / 2499) + interval '1 month');
  perform pg_temp.eq('far less than 396 days', got < now() + interval '150 days', true);
end $$;

-- Yearly → monthly on another plan, downward: Growth year then Starter month.
do $$
declare c uuid; y timestamptz; got timestamptz;
begin
  c := pg_temp.centre('Days Growth Year', 'growth', 'active', null, null);
  update centre_subscriptions set paid_until = now() - interval '5 days' where centre_id = c;   -- lapsed, so the year starts now
  y := pg_temp.pay(c, 'growth', 'year', 'pl_g1');
  perform pg_temp.near('growth year from now', y, now() + interval '1 year');
  got := pg_temp.pay(c, 'starter', 'month', 'pl_g2');
  perform pg_temp.near('growth year → starter', got,
    now() + make_interval(secs => extract(epoch from (y - now())) * 1999.0 / 799) + interval '1 month');
end $$;

-- Same plan renewal keeps every day: 10 Growth days left + a month.
do $$
declare c uuid; got timestamptz;
begin
  c := pg_temp.centre('Days Renew', 'growth', 'active', now() + interval '10 days', null);
  got := pg_temp.pay(c, 'growth', 'month', 'pl_renew');
  perform pg_temp.near('renewal', got, now() + interval '10 days' + interval '1 month');
end $$;

-- Paying during the trial: trial days are kept in full, even when the plan changes (trial is Pro).
do $$
declare c uuid; got timestamptz;
begin
  c := pg_temp.centre('Days Trial', 'pro', 'trialing', null, now() + interval '5 days');
  got := pg_temp.pay(c, 'starter', 'month', 'pl_trial');
  perform pg_temp.near('trial kept', got, now() + interval '5 days' + interval '1 month');
  perform pg_temp.eq('now active', (select status from centre_subscriptions where centre_id = c), 'active');
end $$;

-- The same webhook arriving twice: second time changes nothing, no extra days.
do $$
declare c uuid; first timestamptz; r jsonb;
begin
  c := pg_temp.centre('Days Twice', 'starter', 'active', now() + interval '3 days', null);
  first := pg_temp.pay(c, 'pro', 'month', 'pl_twice');
  r := apply_saas_payment('pl_twice', 'pay_pl_twice', 249900);
  perform pg_temp.eq('already', (r->>'already')::boolean, true);
  perform pg_temp.eq('same date', (select paid_until from centre_subscriptions where centre_id = c), first);
  perform pg_temp.eq('one paid row', (select count(*) from saas_payments where link_id = 'pl_twice' and status = 'paid'), 1::bigint);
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
