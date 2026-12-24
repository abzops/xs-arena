-- Undo of 0034_billing_rollout.sql. Built by scripts/make-rollback.py from the earlier migrations (exact old text).
-- Run in one transaction; tested by scripts/upgrade-test.sh (upgrade, undo, upgrade again).
begin;
update public.centre_subscriptions cs
   set status = b.status, paid_until = b.paid_until, trial_ends_at = b.trial_ends_at, billing_test = b.billing_test, updated_at = now()
  from public._subscriptions_before_0034 b
 where b.centre_id = cs.centre_id;
drop table public._subscriptions_before_0034;
commit;
