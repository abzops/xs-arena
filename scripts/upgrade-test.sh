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
  ('new-today',           'trialing', '14 days',   0, 0);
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
    if _plan_now((select id from centres where slug = r.slug)) <> 'pro' then raise exception 'UPGRADE: % is not on Pro (its trial plan)', r.slug; end if;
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

# a payment after the upgrade (real-small pays Starter early), then undo everything
q <<'SQL'
do $$
declare c uuid := (select id from centres where slug = 'real-small'); o uuid := (select user_id from centre_staff where centre_id = c and role = 'owner'); q jsonb;
begin
  perform set_config('request.jwt.claim.sub', o::text, false);
  q := quote_saas_payment(c, 'starter', 'month');
  perform set_config('request.jwt.claim.sub', '', false);
  insert into saas_payments(centre_id, plan, period, months, amount_paise, mode, link_id, created_by, quote)
  values (c, 'starter', 'month', 1, (q->>'cash')::int, 'live', 'pl_upgrade_1', o, q);
  perform apply_saas_payment('pl_upgrade_1', 'pay_upgrade_1', (q->>'cash')::int);
end $$;
SQL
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

# upgrade again: the same result as the first time
q -c "drop table public._saas_payments_0033"
for m in $NEW; do q -f "supabase/migrations/$m.sql"; done
check_after_upgrade again
SECOND=$(snapshot)
if [ "$FIRST" != "$SECOND" ]; then
  # the one expected difference: real-small paid in between (its trial date is the same, plan may differ)
  diff <(echo "$FIRST" | grep -v '^real-small') <(echo "$SECOND" | grep -v '^real-small') || { echo "UPGRADE AGAIN differs"; exit 1; }
fi
echo "upgrade again: same result"
echo "UPGRADE TEST PASSED"
