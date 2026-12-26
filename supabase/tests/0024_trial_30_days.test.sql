-- XS Arena — a new centre gets a 30-day trial, and the change of length (0036) moves nobody's date.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
insert into auth.users(id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000961', 'owner.trial@test.local', '{"display_name":"Owner Trial"}');
do $$
declare c uuid; d interval; old timestamptz := now() + interval '3 days';
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000961', false);
  c := create_centre('Trial Arena');
  select trial_ends_at - now() into d from centre_subscriptions where centre_id = c;
  if d is distinct from interval '30 days' then raise exception 'new centre: expected a 30-day trial, got %', d; end if;
  update centre_subscriptions set trial_ends_at = old where centre_id = c;
end $$;
create temp table _ends as select centre_id, trial_ends_at from centre_subscriptions;
\ir ../rollback/0036_trial_30_days.down.sql
\ir ../migrations/0036_trial_30_days.sql
do $$ begin
  if exists (select 1 from centre_subscriptions s join _ends e using (centre_id) where s.trial_ends_at is distinct from e.trial_ends_at)
  then raise exception '0036 moved a trial date'; end if;
end $$;
