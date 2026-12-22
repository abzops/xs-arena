-- XS Arena — switching on plan expiry (0033) without locking anyone out on the day.
-- Xelorsoft's own demo and test centres: test payments allowed, and the demo/test centres we
-- use every day stay open (active, no end date). Real centres whose free trial has already
-- ended (or ends this month) get until 31 Dec 2026, 23:59 IST to choose a plan.
update public.centre_subscriptions cs set billing_test = true
  from public.centres c
 where c.id = cs.centre_id and (c.slug = 'xs-arena-demo' or c.slug like 'galaxy-gaming-arena%' or c.slug like 'setup-test-%' or c.slug like 'signup-test-%');

update public.centre_subscriptions cs set status = 'active', paid_until = null, updated_at = now()
  from public.centres c
 where c.id = cs.centre_id and (c.slug = 'xs-arena-demo' or c.slug like 'galaxy-gaming-arena%') and cs.status = 'trialing';

update public.centre_subscriptions set trial_ends_at = '2026-12-31 23:59:59+05:30', updated_at = now()
 where status = 'trialing' and not billing_test and trial_ends_at < '2026-12-31 23:59:59+05:30';
