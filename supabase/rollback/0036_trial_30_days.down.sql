-- Undo 0036: new centres get 14 days again. Trials already given keep their dates.
alter table public.centre_subscriptions alter column trial_ends_at set default now() + interval '14 days';
