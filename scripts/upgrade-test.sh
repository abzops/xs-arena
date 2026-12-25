#!/usr/bin/env bash
# The release as it will happen: the database as it is today (migrations up to 0032) with centres like
# today's, then 0033 → 0034 → 0035. Checks that the upgrade makes nobody view-only (G7- and K9-style
# real centres keep the access they have today), then undoes all three with supabase/rollback/*.down.sql,
# checks the old app works again, and upgrades again: the same result.
# Usage: PGHOST=... PGPORT=... PGUSER=postgres scripts/upgrade-test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB="xs_arena_upgrade_$$"
PSQL=(psql -v ON_ERROR_STOP=1 -q -X)
"${PSQL[@]}" -d postgres -c "create database $DB" >/dev/null
trap '"${PSQL[@]}" -d postgres -c "drop database if exists $DB" >/dev/null' EXIT
q() { "${PSQL[@]}" -d "$DB" "$@"; }

q <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $f$;
grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;
SQL

NEW="0033_plans_and_billing 0034_billing_rollout 0035_end_days_and_periods"
for f in supabase/migrations/*.sql; do
  case " $NEW " in *" $(basename "$f" .sql) "*) continue;; esac
  q -f "$f"
done
echo "today's database built (up to $(ls supabase/migrations | grep -v -E '003[345]' | tail -1))"

# Centres like today's live ones (made-up names): two real centres whose trials ended weeks ago but
# still work (nothing enforced today), one with 14 tables and 3 staff; Xelorsoft's demo and test
# centres; a centre suspended by us; a centre that signed up today.
q <<'SQL'
create temp table seed(slug text, status text, trial_end interval, tables int, staff int);
insert into seed values
  ('real-big',            'trialing', '-10 days', 14, 3),
  ('real-small',          'trialing', '-10 days',  2, 0),
  ('xs-arena-demo',       'trialing', '-20 days',  9, 1),
  ('galaxy-gaming-arena', 'trialing', '-15 days',  4, 0),
  ('setup-test-1',        'trialing', '-25 days',  1, 0),
  ('new-today',           'trialing', '14 days',   0, 0),
  ('paid-yearly',         'trialing', '-10 days',  3, 1),
  ('paid-upgrade',        'trialing', '-10 days',  2, 0),
  ('paid-early',          'trialing', '-10 days',  1, 0);
do $$
declare r record; u uuid; c uuid; a uuid; f uuid; i int;
begin
  for r in select * from seed loop
    u := gen_random_uuid();
    insert into auth.users(id, email) values (u, r.slug || '@upgrade.test');
    perform set_config('request.jwt.claim.sub', u::text, false);
    c := create_centre(initcap(replace(r.slug, '-', ' ')));
    perform set_config('request.jwt.claim.sub', '', false);
    update centres set slug = r.slug where id = c;
    update centre_subscriptions set status = r.status, trial_ends_at = now() + r.trial_end where centre_id = c;
    if r.tables > 0 then
      select id into a from activities where centre_id = c order by name limit 1;
      if a is null then insert into activities(centre_id, name) values (c, 'Pool') returning id into a; end if;
      select id into f from floors where centre_id = c limit 1;
      if f is null then insert into floors(centre_id) values (c) returning id into f; end if;
      for i in 1..r.tables loop insert into resources(centre_id, floor_id, activity_id, name) values (c, f, a, 'Table ' || i); end loop;
    end if;
    for i in 1..r.staff loop
      u := gen_random_uuid(); insert into auth.users(id, email) values (u, r.slug || i || '@upgrade.test');
      insert into centre_staff(centre_id, user_id, role, status, display_name) values (c, u, 'front_desk', 'active', 'Staff ' || i);
    end loop;
  end loop;
end $$;
insert into centres(name, slug, status) values ('Suspended By Us', 'suspended-by-us', 'suspended');
SQL

check_after_upgrade() {
  q -v label="$1" <<'SQL'
do $$
declare r record; n int := 0;
begin
  for r in select c.slug, c.status, (select count(*) from resources x where x.centre_id = c.id and x.status = 'active') tables
             from centres c join centre_subscriptions s on s.centre_id = c.id where c.status = 'active' loop
    if not subscription_ok((select id from centres where slug = r.slug)) then raise exception 'UPGRADE: % is view-only after the upgrade', r.slug; end if;
    if not has_feature((select id from centres where slug = r.slug), 'floor') then raise exception 'UPGRADE: % lost the floor', r.slug; end if;
    if _plan_now((select id from centres where slug = r.slug)) <> 'pro' and not exists (select 1 from saas_periods x join centres y on y.id = x.centre_id
         where y.slug = r.slug and x.status = 'active' and x.starts_at <= now() and now() < x.ends_at) then
      raise exception 'UPGRADE: % is not on Pro (its trial plan)', r.slug;
    end if;
    n := n + 1;
  end loop;
  if (select count(*) from resources x join centres c on c.id = x.centre_id where c.slug = 'real-big' and x.status = 'active') <> 14 then
    raise exception 'UPGRADE: real-big lost tables';
  end if;
  if (select count(*) from centre_staff s join centres c on c.id = s.centre_id where c.slug = 'real-big' and s.status = 'active' and s.role <> 'owner') <> 3 then
    raise exception 'UPGRADE: real-big lost staff logins';
  end if;
  -- real centres: until at least 31 Dec 2026 23:59 IST (or the release day), then the 2 extra days
  if (select trial_ends_at from centre_subscriptions s join centres c on c.id = s.centre_id where c.slug = 'real-big')
     < least(timestamptz '2026-12-31 23:59:59+05:30', now()) then raise exception 'UPGRADE: real-big trial date'; end if;
  -- Xelorsoft's demo stays open with no end date
  if _access_end((select id from centres where slug = 'xs-arena-demo')) <> 'infinity' then raise exception 'UPGRADE: demo has an end'; end if;
  if _end_notice((select id from centres where slug = 'suspended-by-us')) is not null then raise exception 'UPGRADE: suspended centre gets a notice'; end if;
  raise notice 'nobody view-only: % active centres checked', n;
end $$;
create temp table if not exists snap as select 1 as dummy where false;
SQL
}
snapshot() {
  q -At <<'SQL'
select string_agg(format('%s|%s|%s|%s|%s', c.slug, s.status, s.plan, date_trunc('second', s.trial_ends_at), subscription_ok(c.id)), E'\n' order by c.slug)
  from centres c join centre_subscriptions s on s.centre_id = c.id;
SQL
}

for m in $NEW; do q -f "supabase/migrations/$m.sql"; done
echo "upgraded: 0033 → 0034 → 0035"
check_after_upgrade first
FIRST=$(snapshot)

# payments after the upgrade: real-small and paid-early pay Starter early, paid-yearly pays Growth
# yearly (₹19,990, QA's case), paid-upgrade pays Starter, then upgrades to Growth (credit, closed period)
q <<'SQL'
create or replace function public._test_pay(p_slug text, p_plan text, p_period text, p_link text) returns jsonb language plpgsql as $f$
declare c uuid := (select id from centres where slug = p_slug); o uuid := (select user_id from centre_staff where centre_id = c and role = 'owner'); q jsonb;
begin
  perform set_config('request.jwt.claim.sub', o::text, false);
  q := quote_saas_payment(c, p_plan, p_period);
  perform set_config('request.jwt.claim.sub', '', false);
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by, quote)
  values (c, p_plan, p_period, (q->>'months')::int, (q->>'cash')::int, 'live', p_link, o, q);
  return apply_saas_payment(p_link, 'pay_' || p_link, (q->>'cash')::int);
end $f$;
do $$ begin
  perform public._test_pay('real-small', 'starter', 'month', 'pl_upgrade_1');
  perform public._test_pay('paid-early', 'starter', 'month', 'pl_early_1');
  perform public._test_pay('paid-yearly', 'growth', 'year', 'pl_yearly_1');
  perform public._test_pay('paid-upgrade', 'starter', 'month', 'pl_up_1');
  perform public._test_pay('paid-upgrade', 'growth', 'month', 'pl_up_2');
end $$;
SQL
# Everything about money: payments, every period (closed ones too, with credit in and out), and each
# centre's plan state and access. After an undo and an upgrade again this must be the same.
money() {
  q -At <<'SQL'
select coalesce(string_agg(x, E'\n' order by x), '') from (
  select format('pay %s|%s|%s|%s|%s|%s|%s|%s', p.link_id, p.status, p.plan, p.period, p.amount_paise, p.paid_at, p.period_start, p.period_end) x
    from saas_payments p
  union all
  select format('period %s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s', p.link_id, x.plan, x.period, x.starts_at, x.ends_at, x.list_paise, x.cash_paise,
                x.credit_in_paise, x.credit_out_paise, x.status, (select y.link_id from saas_periods z join saas_payments y on y.id = z.payment_id where z.id = x.closed_by),
                _period_ahead(x, timestamptz '2027-01-15 12:00+05:30'))
    from saas_periods x join saas_payments p on p.id = x.payment_id
  union all
  select format('centre %s|%s|%s|%s|%s|%s|%s|%s', c.slug, s.status, s.plan, s.period, s.paid_until, _plan_now(c.id), _access_end(c.id), subscription_ok(c.id))
    from centres c join centre_subscriptions s on s.centre_id = c.id where exists (select 1 from saas_payments p where p.centre_id = c.id)) t;
SQL
}
# the rules that always hold (credit in = credit out, cash in periods = money paid, no overlap)
rules() {
  q -v label="$1" <<'SQL'
do $$
declare c uuid; prev saas_periods; x saas_periods;
begin
  for c in select distinct centre_id from saas_payments loop
    if (select coalesce(sum(credit_in_paise), 0) from saas_periods where centre_id = c) <> (select coalesce(sum(credit_out_paise), 0) from saas_periods where centre_id = c) then
      raise exception 'RULES: credit in <> out for %', c; end if;
    if (select coalesce(sum(cash_paise), 0) from saas_periods where centre_id = c) <> (select coalesce(sum(amount_paise), 0) from saas_payments where centre_id = c and status = 'paid') then
      raise exception 'RULES: money counted twice or lost for %', c; end if;
    if exists (select 1 from saas_payments p where p.centre_id = c and p.status = 'paid' and (select count(*) from saas_periods y where y.payment_id = p.id) <> 1) then
      raise exception 'RULES: a payment without exactly one period for %', c; end if;
    prev := null;
    for x in select * from saas_periods where centre_id = c and status = 'active' order by starts_at loop
      if prev.id is not null and x.starts_at < prev.ends_at then raise exception 'RULES: periods overlap for %', c; end if;
      prev := x;
    end loop;
  end loop;
end $$;
SQL
}
rules "after the payments"
MONEY1=$(money)
[ "$(echo "$MONEY1" | grep -c '^period')" = 5 ] || { echo "expected 5 periods"; echo "$MONEY1"; exit 1; }
echo "$MONEY1" | grep -q '^period pl_up_1|starter|month|.*|closed|pl_up_2|' || { echo "the upgrade did not close Starter"; echo "$MONEY1"; exit 1; }

PAID=$(q -At -c "select date_trunc('second', paid_until) from centre_subscriptions s join centres c on c.id = s.centre_id where c.slug = 'real-small'")

q -f supabase/rollback/0035_end_days_and_periods.down.sql
AFTER35=$(q -At -c "select date_trunc('second', paid_until) || '|' || subscription_ok(c.id) from centre_subscriptions s join centres c on c.id = s.centre_id where c.slug = 'real-small'")
[ "$AFTER35" = "$PAID|true" ] || { echo "UNDO 0035: paid date or access changed ($AFTER35 vs $PAID|true)"; exit 1; }
echo "undo 0035: the paid date stays, access the same ($AFTER35)"
q -f supabase/rollback/0034_billing_rollout.down.sql
q -f supabase/rollback/0033_plans_and_billing.down.sql
q <<'SQL'
do $$
begin
  if to_regclass('public.saas_periods') is not null or to_regclass('public.ai_usage') is not null then raise exception 'UNDO: tables left'; end if;
  if to_regclass('public._saas_payments_0033') is null then raise exception 'UNDO: money records not kept'; end if;
  if (select count(*) from plan_features) = 0 then raise exception 'UNDO: plan features not restored'; end if;
  if not has_feature((select id from centres where slug = 'real-big'), 'floor') then raise exception 'UNDO: old app broken'; end if;
  if (select trial_ends_at from centre_subscriptions s join centres c on c.id = s.centre_id where c.slug = 'real-big') > now() then
    raise exception 'UNDO: trial dates not restored';
  end if;
end $$;
SQL
echo "undo 0035 → 0034 → 0033: today's app and data are back (money records kept as _saas_payments_0033)"

# upgrade again: the same result as the first time, and every payment and paid period comes back
# (QA b2aa2a7 fault 2: the kept payments are no longer thrown away)
for m in $NEW; do q -f "supabase/migrations/$m.sql"; done
check_after_upgrade again
SECOND=$(snapshot)
if [ "$FIRST" != "$SECOND" ]; then
  # the expected difference: the centres that paid (their trial date is the same, the plan state follows the payments)
  diff <(echo "$FIRST" | grep -v -E '^(real-small|paid-)') <(echo "$SECOND" | grep -v -E '^(real-small|paid-)') || { echo "UPGRADE AGAIN differs"; exit 1; }
fi
MONEY2=$(money)
diff <(echo "$MONEY1") <(echo "$MONEY2") || { echo "UPGRADE AGAIN: payments or paid periods differ"; exit 1; }
rules "upgrade again"
q -At -c "select count(*) from pg_tables where tablename in ('_saas_payments_0033','_saas_periods_0035','_saas_payments_0035','_subscriptions_0035')" | grep -qx 0 \
  || { echo "kept tables left behind"; exit 1; }
echo "upgrade again: same result; all 5 payments and 5 paid periods back (plan, dates, credit, unused value)"

# a payment made while 0035 is undone (0033's rule), then 0035 again: the saved periods come back
# exactly and the new payment gets one period by the new rule, counted once
q -f supabase/rollback/0035_end_days_and_periods.down.sql
q <<'SQL'
do $$
declare c uuid := (select id from centres where slug = 'paid-yearly'); o uuid := (select user_id from centre_staff where centre_id = c and role = 'owner');
begin
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by)
  values (c, 'growth', 'month', 1, 199900, 'live', 'pl_while_undone', o);
  perform apply_saas_payment('pl_while_undone', 'pay_while_undone', 199900);
end $$;
SQL
q -f supabase/migrations/0035_end_days_and_periods.sql
rules "paid while undone"
MONEY3=$(money)
diff <(echo "$MONEY1" | grep '^period') <(echo "$MONEY3" | grep '^period' | grep -v '^period pl_while_undone') \
  || { echo "PAID WHILE UNDONE: the saved periods changed"; exit 1; }
YEND=$(echo "$MONEY1" | grep '^period pl_yearly_1' | cut -d'|' -f5)
echo "$MONEY3" | grep -q "^period pl_while_undone|growth|month|$YEND|" || { echo "PAID WHILE UNDONE: not added after the yearly period"; echo "$MONEY3" | grep -E 'pl_yearly_1|pl_while_undone'; exit 1; }
echo "$MONEY3" | grep -q "^pay pl_while_undone|paid|growth|month|199900|.*|$YEND|" || { echo "PAID WHILE UNDONE: payment dates not updated"; exit 1; }
# and once more through a full undo and upgrade: still the same
MONEY3=$(money)
q -f supabase/rollback/0035_end_days_and_periods.down.sql
q -f supabase/rollback/0034_billing_rollout.down.sql
q -f supabase/rollback/0033_plans_and_billing.down.sql
for m in $NEW; do q -f "supabase/migrations/$m.sql"; done
rules "second undo and upgrade"
diff <(echo "$MONEY3") <(money) || { echo "SECOND UNDO AND UPGRADE: payments or paid periods differ"; exit 1; }
echo "paid while undone: added once after the saved periods, which came back unchanged (twice)"
echo "UPGRADE TEST PASSED"
