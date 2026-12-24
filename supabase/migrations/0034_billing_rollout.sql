-- XS Arena — switching on plan expiry (0033/0035) without locking anyone out on the day.
-- Xelorsoft's own demo and test centres: test payments allowed, and the demo/test centres we
-- use every day stay open (active, no end date). Real centres whose free trial has already
-- ended (or ends this month) get until 31 Dec 2026, 23:59 IST, or until the release day if that is
-- later, so the release itself makes nobody view-only (they then get the 2 extra days of 0035).
-- The same rule for every centre; Abhinand may still change the date before release.
-- Undo: supabase/rollback/0034_billing_rollout.down.sql (restores the values saved here)

create table if not exists public._subscriptions_before_0034 as
  select centre_id, status, paid_until, trial_ends_at, billing_test, now() as saved_at from public.centre_subscriptions;
alter table public._subscriptions_before_0034 enable row level security;

update public.centre_subscriptions cs set billing_test = true
  from public.centres c
 where c.id = cs.centre_id and (c.slug = 'xs-arena-demo' or c.slug like 'galaxy-gaming-arena%' or c.slug like 'setup-test-%' or c.slug like 'signup-test-%');

update public.centre_subscriptions cs set status = 'active', paid_until = null, updated_at = now()
  from public.centres c
 where c.id = cs.centre_id and (c.slug = 'xs-arena-demo' or c.slug like 'galaxy-gaming-arena%') and cs.status = 'trialing';

update public.centre_subscriptions
   set trial_ends_at = greatest(timestamptz '2026-12-31 23:59:59+05:30', now()), updated_at = now()
 where status = 'trialing' and not billing_test and trial_ends_at < greatest(timestamptz '2026-12-31 23:59:59+05:30', now());
