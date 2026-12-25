-- XS Arena — plans 2026 (brochure) and Razorpay payment.
-- Prices; table and staff limits; trial expiry → read-only (XS402) while reading still works;
-- XS AI monthly limit; owner-only payment with plan-fit check; applying a payment (test-mode
-- guard, amount check, idempotent, period starts after the trial); booking page off when lapsed.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users(id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000941', 'owner.plans@test.local', '{"display_name":"Owner Plans"}'),
  ('00000000-0000-0000-0000-000000000942', 'desk.plans@test.local', '{"display_name":"Desk Plans"}');

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.reset() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise exception '%: expected % but got %', label, want, got; end if; end $$;
create or replace function pg_temp.expect_error(p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_like || '%' then raise exception 'Expected error like "%" but got "%"', p_like, sqlerrm; end if;
    return;
  end;
  raise exception 'Expected an error like "%" for: %', p_like, p_sql;
end $$;
grant execute on all functions in schema pg_temp to authenticated;
create temp table t(k text primary key, v text);
grant all on t to authenticated;

-- prices
select pg_temp.eq('starter month', (select price_month_paise from plans where code = 'starter'), 79900);
select pg_temp.eq('growth month', (select price_month_paise from plans where code = 'growth'), 199900);
select pg_temp.eq('pro month', (select price_month_paise from plans where code = 'pro'), 249900);
select pg_temp.eq('pro year', (select price_year_paise from plans where code = 'pro'), 2499000);
select pg_temp.eq('starter tables', (select limit_value from plan_features where plan = 'starter' and feature = 'resources'), 2);
select pg_temp.eq('growth tables', (select limit_value from plan_features where plan = 'growth' and feature = 'resources'), 6);
select pg_temp.eq('bookings on starter', exists (select 1 from plan_features where plan = 'starter' and feature = 'online_booking'), true);
select pg_temp.eq('no TV on growth', exists (select 1 from plan_features where plan = 'growth' and feature = 'tv_display'), false);
select pg_temp.eq('AI 300 on growth', (select limit_value from plan_features where plan = 'growth' and feature = 'xs_ai'), 300);

do $$
declare c uuid; pool uuid; fl uuid; v jsonb; d uuid; lnk text; s centre_subscriptions; i int;
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  c := create_centre('Plans Arena');
  select id into pool from activities where centre_id = c and name = 'Pool';
  select id into fl from floors where centre_id = c limit 1;
  perform pg_temp.reset();
  update centre_subscriptions set plan = 'starter' where centre_id = c;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');

  -- Starter: 2 tables fine, a 3rd refused
  perform save_floor(c, jsonb_build_object('id', fl, 'resources', jsonb_build_array(
    jsonb_build_object('activity_id', pool, 'name', 'Pool 1', 'x', 0, 'y', 0, 'w', 260, 'h', 140),
    jsonb_build_object('activity_id', pool, 'name', 'Pool 2', 'x', 300, 'y', 0, 'w', 260, 'h', 140))));
  perform pg_temp.eq('two tables saved', (select count(*)::int from resources where centre_id = c and status = 'active'), 2);
  perform pg_temp.expect_error(format('select save_floor(%L, %L::jsonb)', c, jsonb_build_object('id', fl, 'resources', (
    select jsonb_agg(jsonb_build_object('id', r.id, 'activity_id', r.activity_id, 'name', r.name, 'x', r.x, 'y', r.y, 'w', r.w, 'h', r.h))
      from resources r where r.centre_id = c and r.status = 'active')
    || jsonb_build_array(jsonb_build_object('activity_id', pool, 'name', 'Pool 3', 'x', 600, 'y', 0, 'w', 260, 'h', 140)))), 'allows 2 tables');
  perform pg_temp.eq('still two', (select count(*)::int from resources where centre_id = c and status = 'active'), 2);

  -- Starter: 1 staff login besides the owner
  perform save_staff(c, null, 'Desk One', 'front_desk');
  perform pg_temp.expect_error(format('select save_staff(%L, null, %L, %L)', c, 'Desk Two', 'front_desk'), 'plan allows 1 staff');

  -- XS AI is not in Starter
  perform pg_temp.expect_error(format('select ai_use(%L)', c), 'Growth and Pro');

  -- paying for Starter is fine (fits); Pro too; a non-owner can't pay
  v := prepare_saas_payment(c, 'starter', 'month');
  perform pg_temp.eq('starter price', (v->>'amount_paise')::int, 79900);
  v := prepare_saas_payment(c, 'pro', 'year');
  perform pg_temp.eq('pro year price', (v->>'amount_paise')::int, 2499000);
  perform pg_temp.eq('pro year months', (v->>'months')::int, 12);
  perform pg_temp.expect_error(format('select prepare_saas_payment(%L, %L, %L)', c, 'pro', 'week'), 'monthly or yearly');
  insert into t values ('c', c::text), ('pool', pool::text), ('fl', fl::text);
end $$;

-- Growth: AI counts to 300 a month
do $$
declare c uuid := (select v from t where k = 'c')::uuid; r jsonb;
begin
  perform pg_temp.reset();
  update centre_subscriptions set plan = 'growth' where centre_id = c;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  r := ai_use(c);
  perform pg_temp.eq('first AI command', (r->>'used')::int, 1);
  perform pg_temp.eq('AI limit', (r->>'limit')::int, 300);
  perform pg_temp.reset();
  update ai_usage set used = 300 where centre_id = c;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  perform pg_temp.expect_error(format('select ai_use(%L)', c), 'all 300 XS AI commands this month. Upgrade to Pro');
  perform pg_temp.eq('usage shows on plan page', (plan_usage(c)->>'ai_used')::int, 300);
end $$;
-- Pro at its fair-use limit: no "upgrade to Pro" (QA b2aa2a7 small point 2)
do $$
declare c uuid := (select v from t where k = 'c')::uuid; v_old text; v_used int;
begin
  perform pg_temp.reset();
  select plan into v_old from centre_subscriptions where centre_id = c;
  select used into v_used from ai_usage where centre_id = c order by month desc limit 1;
  update centre_subscriptions set plan = 'pro' where centre_id = c;
  update ai_usage set used = (select limit_value from plan_features where plan = 'pro' and feature = 'xs_ai') where centre_id = c;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  perform pg_temp.expect_error(format('select ai_use(%L)', c), 'They start again on the 1st');
  perform pg_temp.reset();
  update centre_subscriptions set plan = v_old where centre_id = c;
  update ai_usage set used = v_used where centre_id = c;
end $$;

-- Downgrade check: with 2 staff besides the owner, Starter (1) is refused
do $$
declare c uuid := (select v from t where k = 'c')::uuid;
begin
  perform pg_temp.reset();
  update centre_subscriptions set plan = 'pro' where centre_id = c;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  perform save_staff(c, null, 'Desk Two', 'front_desk');
  perform pg_temp.expect_error(format('select prepare_saas_payment(%L, %L, %L)', c, 'starter', 'month'), 'Starter allows 1 staff');
end $$;

-- Trial over → read-only
do $$
declare c uuid := (select v from t where k = 'c')::uuid; v jsonb;
begin
  perform pg_temp.reset();
  update centre_subscriptions set trial_ends_at = now() - interval '4 days' where centre_id = c;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  perform pg_temp.eq('not ok', subscription_ok(c), false);
  perform pg_temp.eq('features off', has_feature(c, 'floor'), false);
  perform pg_temp.expect_error(format('select record_expense(%L, %L, 5000, null, %L)', c, 'Tea', 'cash'), 'XS402');
  v := centre_context((select slug from centres where id = c));
  perform pg_temp.eq('context says not ok', (v->'subscription'->>'ok')::boolean, false);
  perform pg_temp.eq('no features listed', jsonb_array_length(v->'features'), 0);
  -- the owner can still start paying
  v := prepare_saas_payment(c, 'growth', 'month');
  perform pg_temp.eq('growth price', (v->>'amount_paise')::int, 199900);
end $$;

-- A game already running when the plan ends can still be stopped and billed (the desk can't be
-- left with a live timer). Nothing new can start.
do $$
declare c uuid := (select v from t where k = 'c')::uuid; r uuid; s uuid := gen_random_uuid(); v jsonb; tab uuid; b jsonb;
begin
  perform pg_temp.reset();
  update centre_subscriptions set trial_ends_at = now() + interval '1 day' where centre_id = c;
  select id into r from resources where centre_id = c and status = 'active' order by name limit 1;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  v := start_session(c, s, r, 1, null, '9847055555', 'Late Player', null, now() - interval '40 minutes');
  perform pg_temp.reset();
  update centre_subscriptions set trial_ends_at = now() - interval '4 days' where centre_id = c;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  perform pg_temp.expect_error(format('select start_session(%L, %L, %L)', c, gen_random_uuid(), (select id from resources where centre_id = c and status = 'active' and id <> r limit 1)), 'XS402');
  v := end_session(c, s);
  tab := (v->>'tab_id')::uuid;
  v := tab_preview(c, tab);
  b := close_tab(c, tab, 0, null, '[]'::jsonb, gen_random_uuid());
  perform pg_temp.eq('lapsed bill made', b->>'status', 'unpaid');
  perform add_payment(c, (b->>'bill_id')::uuid, 'cash', (b->>'total_paise')::bigint);
  perform pg_temp.eq('lapsed bill paid', (select status from bills where id = (b->>'bill_id')::uuid), 'paid');
  perform pg_temp.expect_error(format('select record_expense(%L, %L, 5000, null, %L)', c, 'Tea', 'cash'), 'XS402');
end $$;

-- Paying (service role): test-mode refused for a real centre; live applies; amount checked; idempotent
do $$
declare c uuid := (select v from t where k = 'c')::uuid; r jsonb; s centre_subscriptions; pid uuid;
begin
  perform pg_temp.reset();
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by)
  values (c, 'growth', 'month', 1, 199900, 'test', 'plink_test1', '00000000-0000-0000-0000-000000000941');
  perform pg_temp.expect_error($q$select apply_saas_payment('plink_test1', 'pay_1', 199900)$q$, 'test-mode');

  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by)
  values (c, 'growth', 'month', 1, 199900, 'live', 'plink_live1', '00000000-0000-0000-0000-000000000941') returning id into pid;
  perform pg_temp.expect_error($q$select apply_saas_payment('plink_live1', 'pay_2', 100)$q$, 'does not match');
  r := apply_saas_payment('plink_live1', 'pay_2', 199900);
  perform pg_temp.eq('applied', (r->>'applied')::boolean, true);
  select * into s from centre_subscriptions where centre_id = c;
  perform pg_temp.eq('now growth', s.plan, 'growth');
  perform pg_temp.eq('active', s.status, 'active');
  perform pg_temp.eq('about a month', s.paid_until > now() + interval '25 days' and s.paid_until < now() + interval '32 days', true);
  perform pg_temp.eq('works again', subscription_ok(c), true);
  r := apply_saas_payment('plink_live1', 'pay_2', 199900);
  perform pg_temp.eq('second time does nothing', (r->>'already')::boolean, true);
  perform pg_temp.eq('payment marked paid', (select status from saas_payments where id = pid), 'paid');

  -- a second month starts when the first ends
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by)
  values (c, 'growth', 'month', 1, 199900, 'live', 'plink_live2', '00000000-0000-0000-0000-000000000941');
  perform apply_saas_payment('plink_live2', 'pay_3', 199900);
  perform pg_temp.eq('two months', (select paid_until from centre_subscriptions where centre_id = c) > s.paid_until + interval '27 days', true);

  -- service only
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  perform pg_temp.expect_error($q$select apply_saas_payment('plink_live2', 'pay_3', 199900)$q$, 'permission denied');
end $$;

-- A trial's remaining days are kept when paying early; billing_test centres accept test payments
do $$
declare c uuid; r jsonb; s centre_subscriptions;
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  c := create_centre('Early Payer');
  perform pg_temp.reset();
  update centre_subscriptions set trial_ends_at = now() + interval '10 days', billing_test = true where centre_id = c;
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by)
  values (c, 'pro', 'year', 12, 2499000, 'test', 'plink_early', '00000000-0000-0000-0000-000000000941');
  r := apply_saas_payment('plink_early', 'pay_e', 2499000);
  select * into s from centre_subscriptions where centre_id = c;
  perform pg_temp.eq('year after trial end', s.paid_until > now() + interval '1 year 9 days' and s.paid_until < now() + interval '1 year 11 days', true);
  perform pg_temp.eq('period year', s.period, 'year');
end $$;

-- Paid plan ended: works through the 2 extra days (rule 3a, 24 Dec), then read-only; public booking page off
do $$
declare c uuid := (select v from t where k = 'c')::uuid;
begin
  perform pg_temp.reset();
  update centres set booking_enabled = true where id = c;
  -- time passes: every paid period moves back so the paid time ended 2 days ago, then 4 days ago
  -- (the list of paid periods is what counts since 0035; the trial is long over)
  update centre_subscriptions set trial_ends_at = now() - interval '60 days' where centre_id = c;
  update saas_periods set starts_at = starts_at - ((select max(ends_at) from saas_periods where centre_id = c) - (now() - interval '2 days')),
                          ends_at   = ends_at   - ((select max(ends_at) from saas_periods where centre_id = c) - (now() - interval '2 days'))
   where centre_id = c;
  update centre_subscriptions set paid_until = now() - interval '2 days' where centre_id = c;
  perform pg_temp.eq('within the 2 extra days', subscription_ok(c), true);
  update saas_periods set starts_at = starts_at - interval '2 days', ends_at = ends_at - interval '2 days' where centre_id = c;
  update centre_subscriptions set paid_until = now() - interval '4 days' where centre_id = c;
  perform pg_temp.eq('extra days over', subscription_ok(c), false);
  perform pg_temp.eq('no online booking when lapsed', has_feature(c, 'online_booking'), false);
end $$;

-- payments are visible to the owner only
do $$
declare c uuid := (select v from t where k = 'c')::uuid;
begin
  perform pg_temp.reset();
  insert into centre_staff(centre_id, user_id, display_name, role, status)
  values (c, '00000000-0000-0000-0000-000000000942', 'Desk Login', 'front_desk', 'active');
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000942');
  perform pg_temp.eq('desk sees no payments', (select count(*)::int from saas_payments where centre_id = c), 0);
  perform pg_temp.expect_error(format('select prepare_saas_payment(%L, %L, %L)', c, 'pro', 'month'), 'only the owner');
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000941');
  perform pg_temp.eq('owner sees payments', (select count(*)::int from saas_payments where centre_id = c) >= 2, true);
end $$;

select pg_temp.reset();
select 'plans and billing tests passed';
