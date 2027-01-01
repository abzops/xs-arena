-- XS Arena: online booking limits per device and per centre, limits on new TV codes, staff invites only
-- for a confirmed email (0037), and its undo then upgrade again.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
insert into auth.users(id, email, raw_user_meta_data, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000971', 'owner.limits@test.local', '{"display_name":"Owner Limits"}', now()),
  ('00000000-0000-0000-0000-000000000972', 'owner.other@test.local', '{"display_name":"Owner Other"}', now()),
  ('00000000-0000-0000-0000-000000000973', 'desk.invited@test.local', '{"display_name":"Desk"}', null);

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.as_anon(p_ip text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.headers', case when p_ip is null then '{}' else json_build_object('cf-connecting-ip', p_ip)::text end, false);
  execute 'set role anon';
end $$;
create or replace function pg_temp.reset() returns void language plpgsql as $$
begin execute 'reset role'; perform set_config('request.headers', '', false); end $$;
create or replace function pg_temp.expect_error(p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_like || '%' then raise exception 'Expected error like "%" but got "%"', p_like, sqlerrm; end if;
    return;
  end;
  raise exception 'Expected an error like "%" for: %', p_like, p_sql;
end $$;
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise exception '%: expected % but got %', label, want, got; end if; end $$;
-- an online booking on the public page: n-th hour tomorrow (India time), its own phone number
create or replace function pg_temp.book(p_slug text, p_act uuid, n int) returns jsonb language sql as $$
  select create_booking(p_slug, p_act, ((now() at time zone 'Asia/Kolkata')::date + 1 + make_interval(hours => n % 24)) at time zone 'Asia/Kolkata',
    60, 1, 'Guest ' || n, '+9198700' || lpad(n::text, 5, '0')) $$;
grant execute on all functions in schema pg_temp to authenticated, anon;
create temp table t(k text primary key, v text);
grant all on t to authenticated, anon;

-- two centres, open round the clock, each with lots of tables
do $$
declare c uuid; fl uuid; a uuid; r jsonb := '[]';
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000971');
  c := create_centre('Limits Arena');
  perform pg_temp.reset();
  update centres set open_time = '00:00', close_time = '00:00', require_customer = true where id = c;
  select id into a from activities where centre_id = c and name = 'Snooker';
  select id into fl from floors where centre_id = c;
  for i in 1..30 loop r := r || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'activity_id', a, 'name', 'T' || i)); end loop;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000971');
  perform save_floor(c, jsonb_build_object('id', fl, 'resources', r));
  perform pg_temp.reset();
  insert into t values ('c', c), ('a', a), ('slug', (select slug from centres where id = c));

  perform pg_temp.as_user('00000000-0000-0000-0000-000000000972');
  c := create_centre('Other Arena');
  perform pg_temp.reset();
  update centres set open_time = '00:00', close_time = '00:00' where id = c;
  select id into a from activities where centre_id = c and name = 'Snooker';
  select id into fl from floors where centre_id = c;
  r := '[]';
  for i in 1..30 loop r := r || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'activity_id', a, 'name', 'T' || i)); end loop;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000972');
  perform save_floor(c, jsonb_build_object('id', fl, 'resources', r));
  perform pg_temp.reset();
  insert into t values ('c2', c), ('a2', a), ('slug2', (select slug from centres where id = c));
end $$;

-- per device: 10 online bookings an hour, then "please call us"; another device still books
do $$
declare s text := (select v from t where k = 'slug'); a uuid := (select v from t where k = 'a')::uuid; c uuid := (select v from t where k = 'c')::uuid;
begin
  perform pg_temp.as_anon('203.0.113.7');
  for i in 1..10 loop perform pg_temp.book(s, a, i); end loop;
  perform pg_temp.expect_error(format('select pg_temp.book(%L, %L, 11)', s, a), 'Too many bookings right now');
  perform pg_temp.as_anon('203.0.113.8');
  perform pg_temp.book(s, a, 12);
  perform pg_temp.reset();
  perform pg_temp.eq('11 online bookings saved', (select count(*)::int from bookings where centre_id = c and source = 'online'), 11);
  perform pg_temp.eq('only a hash of the device is kept', (select count(*)::int from booking_throttle where ip_hash like '%203.0.113%'), 0);
end $$;

-- per centre: 60 an hour, also without a device address; another centre is not affected;
-- the desk can still book; counts older than a day are cleared
do $$
declare s text := (select v from t where k = 'slug'); a uuid := (select v from t where k = 'a')::uuid; c uuid := (select v from t where k = 'c')::uuid;
  s2 text := (select v from t where k = 'slug2'); a2 uuid := (select v from t where k = 'a2')::uuid;
begin
  insert into booking_throttle(centre_id, ip_hash, at) select c, md5(g::text), now() - interval '10 minutes' from generate_series(1, 49) g;
  perform pg_temp.as_anon(null);
  perform pg_temp.expect_error(format('select pg_temp.book(%L, %L, 13)', s, a), 'Too many bookings right now');
  perform pg_temp.as_anon('198.51.100.1');
  perform pg_temp.expect_error(format('select pg_temp.book(%L, %L, 14)', s, a), 'Too many bookings right now');
  perform pg_temp.book(s2, a2, 1);
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000971');
  perform staff_create_booking(c, a, ((now() at time zone 'Asia/Kolkata')::date + 2 + time '10:00') at time zone 'Asia/Kolkata', 60, 1, 'Phone guest', '+919870099999');
  perform pg_temp.reset();
  update booking_throttle set at = now() - interval '2 days' where centre_id = c;
  perform pg_temp.as_anon('198.51.100.1');
  perform pg_temp.book(s, a, 15);
  perform pg_temp.reset();
  perform pg_temp.eq('old counts cleared', (select count(*)::int from booking_throttle where centre_id = c), 1);
end $$;

-- new TV codes: 30 an hour per device, then wait; another device and a TV without an address still get one;
-- at most 2,000 open codes at once
do $$
declare x jsonb;
begin
  perform pg_temp.as_anon('192.0.2.50');
  for i in 1..30 loop x := tv_begin(); end loop;
  perform pg_temp.expect_error('select tv_begin()', 'Too many new TV codes');
  perform pg_temp.as_anon('192.0.2.51');
  x := tv_begin();
  perform pg_temp.eq('a code for another TV', length(x->>'code'), 6);
  perform pg_temp.as_anon(null);
  x := tv_begin();
  perform pg_temp.reset();
  insert into tv_screens(token_hash, pair_code, pair_expires_at)
    select md5('t' || g), null, now() + interval '10 minutes' from generate_series(1, 2000) g;
  perform pg_temp.as_anon('192.0.2.52');
  perform pg_temp.expect_error('select tv_begin()', 'try again in a minute');
  perform pg_temp.reset();
  delete from tv_screens where pair_code is null and paired_at is null;
  perform pg_temp.as_anon('192.0.2.52');
  x := tv_begin();
  perform pg_temp.reset();
end $$;

-- unused TV codes go when they expire (tv_begin, tv_link and the every-minute job)
do $$
declare x jsonb;
begin
  insert into tv_screens(token_hash, pair_code, pair_expires_at) values (md5('old1'), '111111', now() - interval '1 second'), (md5('old2'), '222222', now() - interval '1 second');
  perform pg_temp.as_anon('192.0.2.60'); x := tv_begin(); perform pg_temp.reset();
  perform pg_temp.eq('expired codes deleted by a new code', (select count(*)::int from tv_screens where paired_at is null and pair_expires_at < now()), 0);
  insert into tv_screens(token_hash, pair_code, pair_expires_at) values (md5('old3'), '333333', now() - interval '1 second');
  perform pg_temp.eq('the minute job deletes them', _tv_codes_expire(), 1);
  perform pg_temp.eq('an open code stays', (select count(*)::int from tv_screens where pair_code = x->>'code'), 1);
end $$;

-- wrong TV codes in Settings: nothing is linked, and each is counted for that person; after 10 in
-- 15 minutes they must wait, also with the right code; another person can still link
do $$
declare c uuid := (select v from t where k = 'c')::uuid; x jsonb; v uuid;
begin
  update plan_features set limit_value = null where feature = 'tv_display';
  insert into centre_staff(centre_id, user_id, role, display_name) values (c, '00000000-0000-0000-0000-000000000972', 'owner', 'Owner Two');
  perform pg_temp.as_anon('192.0.2.61'); x := tv_begin(); perform pg_temp.reset();
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000971');
  for i in 1..10 loop
    v := tv_link(c, lpad(((x->>'code')::int + i) % 1000000 || '', 6, '0'));
    if v is not null then raise exception 'a wrong code linked'; end if;
  end loop;
  perform pg_temp.expect_error(format('select tv_link(%L, %L)', c, x->>'code'), 'Too many wrong codes');
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000972');
  v := tv_link(c, x->>'code', 'Hall TV');
  perform pg_temp.reset();
  perform pg_temp.eq('another person links', (select paired_at is not null from tv_screens where id = v), true);
  perform pg_temp.eq('10 counted for the first person', (select count(*)::int from tv_throttle where kind = 'link_fail' and key_hash = '00000000-0000-0000-0000-000000000971'), 10);
  update tv_throttle set at = now() - interval '16 minutes' where kind = 'link_fail';
  perform pg_temp.as_anon('192.0.2.62'); x := tv_begin(); perform pg_temp.reset();
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000971');
  v := tv_link(c, x->>'code', 'Bar TV');
  perform pg_temp.reset();
  if v is null then raise exception 'after 15 minutes the right code links'; end if;
end $$;

-- staff invite by email: joins the account only after its email is confirmed
do $$
declare c uuid := (select v from t where k = 'c')::uuid;
begin
  insert into centre_staff(centre_id, role, display_name, email) values (c, 'front_desk', 'Desk', 'Desk.Invited@test.local');
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000973');
  perform pg_temp.eq('not confirmed: nothing joined', claim_invites(), 0);
  perform pg_temp.reset();
  perform pg_temp.eq('still open', (select user_id from centre_staff where centre_id = c and display_name = 'Desk'), null::uuid);
  update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-000000000973';
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000973');
  perform pg_temp.eq('confirmed: joined', claim_invites(), 1);
  perform pg_temp.reset();
end $$;

-- undo, then upgrade again: bookings, TV codes and staff unchanged; the limits come back
create temp table _before as
  select (select count(*) from bookings) b, (select count(*) from tv_screens) tv, (select count(*) from centre_staff where user_id is not null) st;
\ir ../rollback/0037_booking_and_tv_limits.down.sql
do $$ begin
  if to_regclass('public.booking_throttle') is not null or to_regclass('public.tv_throttle') is not null then raise exception 'undo left the count tables'; end if;
end $$;
do $$
declare s text := (select v from t where k = 'slug2'); a uuid := (select v from t where k = 'a2')::uuid;
begin
  perform pg_temp.as_anon('203.0.113.9');
  perform pg_temp.book(s, a, 3);   -- the old function books
  perform tv_begin();
  perform pg_temp.reset();
end $$;
\ir ../migrations/0037_booking_and_tv_limits.sql
do $$
declare s text := (select v from t where k = 'slug2'); a uuid := (select v from t where k = 'a2')::uuid;
begin
  if (select count(*) from bookings) <> (select b from _before) + 1 or (select count(*) from tv_screens) <> (select tv from _before) + 1
     or (select count(*) from centre_staff where user_id is not null) <> (select st from _before) then
    raise exception 'undo or upgrade again changed data';
  end if;
  perform pg_temp.as_anon('203.0.113.10');
  for i in 4..13 loop perform pg_temp.book(s, a, i); end loop;
  perform pg_temp.expect_error(format('select pg_temp.book(%L, %L, 14)', s, a), 'Too many bookings right now');
  perform pg_temp.reset();
end $$;
