-- XS Arena — booking calendar grid: half-hour cells from opening to closing, free tables drop when a booking holds one,
-- cancelled bookings free it again, and only members of the centre can read it.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users(id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000931', 'owner.grid@test.local', '{"display_name":"Owner Grid"}'),
  ('00000000-0000-0000-0000-000000000932', 'stranger.grid@test.local', '{"display_name":"Stranger"}');

create or replace function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(p::text, ''), false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.reset() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create or replace function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise exception '%: expected % but got %', label, want, got; end if; end $$;
create or replace function pg_temp.expect_error(p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not ilike '%' || p_like || '%' then raise exception 'Expected error like "%" but got "%"', p_like, sqlerrm; end if;
    return;
  end;
  raise exception 'Expected an error like "%" for: %', p_like, p_sql;
end $$;
grant execute on all functions in schema pg_temp to authenticated;
create temp table t(k text primary key, v text);
grant all on t to authenticated;

do $$
declare c uuid; pool uuid; fl uuid; g jsonb; a jsonb; v_day date; v_at timestamptz; b uuid; tz text; idx int;
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000931');
  c := create_centre('Grid Arena');
  select id into pool from activities where centre_id = c and name = 'Pool';
  select id into fl from floors where centre_id = c limit 1;
  perform save_floor(c, jsonb_build_object('id', fl, 'resources', jsonb_build_array(
    jsonb_build_object('activity_id', pool, 'name', 'Pool 1', 'x', 0, 'y', 0, 'w', 260, 'h', 140),
    jsonb_build_object('activity_id', pool, 'name', 'Pool 2', 'x', 300, 'y', 0, 'w', 260, 'h', 140))));
  perform pg_temp.reset();
  update centres set open_time = '10:00', close_time = '22:00' where id = c;
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000931');
  select timezone into tz from centres where id = c;
  v_day := (now() at time zone tz)::date + 2;

  g := booking_day_grid(c, v_day);
  select x into a from jsonb_array_elements(g->'activities') x where x->>'id' = pool::text;
  perform pg_temp.eq('pool listed with 2 tables', (a->>'capacity')::int, 2);
  perform pg_temp.eq('24 half hours from 10:00 to 22:00', jsonb_array_length(a->'load'), 24);
  perform pg_temp.eq('opens at 10:00 local', ((g->>'open')::timestamptz at time zone tz)::time, '10:00'::time);
  perform pg_temp.eq('nothing booked yet', (select max(x::int) from jsonb_array_elements_text(a->'load') x), 0);

  -- a booking 18:00–19:00 takes one table in the 18:00 and 18:30 cells only
  v_at := (v_day + time '18:00') at time zone tz;
  b := (staff_create_booking(c, pool, v_at, 60, 2, 'Grid Guest', '9847066666')->'booking'->>'id')::uuid;
  g := booking_day_grid(c, v_day);
  select x into a from jsonb_array_elements(g->'activities') x where x->>'id' = pool::text;
  idx := 16; -- 10:00 + 16 × 30 min = 18:00
  perform pg_temp.eq('18:00 has 1 held', (a->'load'->>idx)::int, 1);
  perform pg_temp.eq('18:30 has 1 held', (a->'load'->>(idx + 1))::int, 1);
  perform pg_temp.eq('17:30 still free', (a->'load'->>(idx - 1))::int, 0);
  perform pg_temp.eq('19:00 free again', (a->'load'->>(idx + 2))::int, 0);

  -- cancelled bookings don't hold a table
  perform set_booking_status(c, b, 'cancelled');
  g := booking_day_grid(c, v_day);
  select x into a from jsonb_array_elements(g->'activities') x where x->>'id' = pool::text;
  perform pg_temp.eq('cancelled frees 18:00', (a->'load'->>idx)::int, 0);

  insert into t values ('c', c::text), ('d', v_day::text);
end $$;

-- someone from another centre can't read it
select pg_temp.as_user('00000000-0000-0000-0000-000000000932');
select pg_temp.expect_error(format('select booking_day_grid(%L, %L)', (select v from t where k = 'c'), (select v from t where k = 'd')), 'Not allowed');

select pg_temp.reset();
select 'booking day grid tests passed';
