-- The free trial is 30 days for new centres (Abhinand, 26 Dec 2026; it was 14).
-- New sign-ups only: this changes the default, and no centre's own end date.
-- Undo: supabase/rollback/0036_trial_30_days.down.sql
alter table public.centre_subscriptions alter column trial_ends_at set default now() + interval '30 days';
