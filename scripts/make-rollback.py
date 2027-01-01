"""Builds the undo scripts in supabase/rollback/ from the migrations themselves, so an undo always puts
back the exact earlier function text. Run: python3 scripts/make-rollback.py (commit the output)."""
import pathlib, re
M = pathlib.Path(__file__).resolve().parent.parent / 'supabase' / 'migrations'
R = M.parent / 'rollback'

def fn(file, name):
    s = (M / file).read_text()
    m = list(re.finditer(r'create (or replace )?function public\.' + re.escape(name) + r'\(', s))
    if not m: raise SystemExit(f'{name} not in {file}')
    i = m[-1].start()
    a = s.index('$$', i); b = s.index('$$;', a + 2) + 3
    return 'create or replace function' + s[i:b].split('function', 1)[1] + '\n'

def policy(file, name):
    s = (M / file).read_text()
    m = re.search(r'create policy ' + name + r' [^;]*;', s)
    return f'drop policy if exists {name} on ' + re.search(r' on (public\.\w+)', m.group(0)).group(1) + ';\n' + m.group(0) + '\n'

HEAD = '-- Undo of {m}. Built by scripts/make-rollback.py from the earlier migrations (exact old text).\n-- Run in one transaction; tested by scripts/upgrade-test.sh (upgrade, undo, upgrade again).\nbegin;\n'

# 0035 → back to 0033/0034
out = [HEAD.format(m='0035_end_days_and_periods.sql')]
out.append('drop function if exists public.apply_saas_payment(text, text, int, timestamptz);\n')
out.append('drop function if exists public.quote_saas_payment(uuid, text, text);\n')
for name in ['subscription_ok', 'has_feature', 'require_perm', '_resource_limit', '_staff_limit', 'prepare_saas_payment', 'apply_saas_payment', 'centre_context']:
    out.append(fn('0033_plans_and_billing.sql', name))
out.append(fn('0001_foundation.sql', 'feature_limit'))
out.append("""revoke all on function public.apply_saas_payment(text, text, int) from public, anon, authenticated;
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
""")
(R / '0035_end_days_and_periods.down.sql').write_text(''.join(out))

# 0034 → the values saved before it
(R / '0034_billing_rollout.down.sql').write_text(HEAD.format(m='0034_billing_rollout.sql') + """update public.centre_subscriptions cs
   set status = b.status, paid_until = b.paid_until, trial_ends_at = b.trial_ends_at, billing_test = b.billing_test, updated_at = now()
  from public._subscriptions_before_0034 b
 where b.centre_id = cs.centre_id;
drop table public._subscriptions_before_0034;
commit;
""")

# 0033 → the app before plans 2026
out = [HEAD.format(m='0033_plans_and_billing.sql')]
out.append(fn('0001_foundation.sql', 'require_perm'))
out.append(fn('0026_pilot_feedback.sql', 'has_feature'))
out.append(fn('0026_pilot_feedback.sql', 'centre_context'))
out.append(fn('0002_functions.sql', 'save_staff'))
out.append(fn('0027_enforce_customer_and_snacks.sql', '_enforce_snacks_addon'))
for p in ['centres_update', 'customers_upd', 'prod_ins', 'prod_upd']:
    out.append(policy('0001_foundation.sql', p))
out.append("""drop trigger if exists resources_plan_limit on public.resources;
drop trigger if exists centre_staff_plan_limit on public.centre_staff;
drop function if exists public._resource_limit();
drop function if exists public._staff_limit();
drop function if exists public.apply_saas_payment(text, text, int);
drop function if exists public.prepare_saas_payment(uuid, text, text);
drop function if exists public.plan_usage(uuid);
drop function if exists public.ai_use(uuid);
drop function if exists public.subscription_ok(uuid);
-- money records are kept (renamed), never dropped
alter table if exists public.saas_payments rename to _saas_payments_0033;
drop table if exists public.ai_usage;
delete from public.plan_features;
insert into public.plan_features select * from public._plan_features_before_0033;
drop table public._plan_features_before_0033;
alter table public.centre_subscriptions drop column if exists billing_test, drop column if exists period;
alter table public.plans drop column if exists price_month_paise, drop column if exists price_year_paise, drop column if exists tagline;
revoke select on public.plans from anon;
commit;
""")
(R / '0033_plans_and_billing.down.sql').write_text(''.join(out))

# 0037 → back to 0036: the earlier function texts; the two count tables go
out = [HEAD.format(m='0037_booking_and_tv_limits.sql')]
out.append(fn('0026_pilot_feedback.sql', '_create_booking'))
out.append(fn('0008_billing.sql', 'tv_begin'))
out.append(fn('0008_billing.sql', 'tv_link'))
out.append(fn('0002_functions.sql', 'claim_invites'))
out.append("do $$ begin\n  if exists (select 1 from pg_extension where extname = 'pg_cron') then\n    if exists (select 1 from cron.job where jobname = 'tv-codes-expire') then perform cron.unschedule('tv-codes-expire'); end if;\n  end if;\nend $$;\ndrop function if exists public._tv_codes_expire();\n")
out.append('drop table if exists public.booking_throttle, public.tv_throttle;\ndrop function if exists public._client_ip();\ncommit;\n')
(R / '0037_booking_and_tv_limits.down.sql').write_text(''.join(out))
print('written', sorted(p.name for p in R.iterdir()))
