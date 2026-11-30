-- XS Arena — cloth colour per table: saved with the floor, kept when not sent, shown to the floor / booking page, checked.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users(id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000921', 'owner.cl@test.local', '{"display_name":"Owner CL"}');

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
declare c uuid; pool uuid; fl uuid; v jsonb; r1 uuid; r2 uuid; st jsonb;
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-000000000921');
  c := create_centre('Cloth Arena');
  select id into pool from activities where centre_id = c and name = 'Pool';
  select id into fl from floors where centre_id = c limit 1;

  -- a red table and one with no colour (uses the game's usual colour)
  v := save_floor(c, jsonb_build_object('id', fl, 'resources', jsonb_build_array(
    jsonb_build_object('activity_id', pool, 'name', 'Pool 1', 'x', 0, 'y', 0, 'w', 260, 'h', 140, 'cloth', 'red'),
    jsonb_build_object('activity_id', pool, 'name', 'Pool 2', 'x', 300, 'y', 0, 'w', 260, 'h', 140))));
  select id into r1 from resources where centre_id = c and name = 'Pool 1';
  select id into r2 from resources where centre_id = c and name = 'Pool 2';
  perform pg_temp.eq('red saved', (select cloth from resources where id = r1), 'red');
  perform pg_temp.eq('no colour = null', (select cloth from resources where id = r2), null::text);

  -- the floor reads it back
  st := floor_state(c);
  perform pg_temp.eq('floor shows the cloth', (select x->>'cloth' from jsonb_array_elements(st->'resources') x where x->>'name' = 'Pool 1'), 'red');

  -- saving again without "cloth" keeps it; sending it changes or clears it
  v := save_floor(c, jsonb_build_object('id', fl, 'resources', jsonb_build_array(
    jsonb_build_object('id', r1, 'activity_id', pool, 'name', 'Pool 1', 'x', 10),
    jsonb_build_object('id', r2, 'activity_id', pool, 'name', 'Pool 2', 'cloth', 'beige'))));
  perform pg_temp.eq('kept when not sent', (select cloth from resources where id = r1), 'red');
  perform pg_temp.eq('beige set', (select cloth from resources where id = r2), 'beige');
  v := save_floor(c, jsonb_build_object('id', fl, 'resources', jsonb_build_array(
    jsonb_build_object('id', r1, 'activity_id', pool, 'name', 'Pool 1', 'cloth', ''),
    jsonb_build_object('id', r2, 'activity_id', pool, 'name', 'Pool 2'))));
  perform pg_temp.eq('cleared back to usual colour', (select cloth from resources where id = r1), null::text);

  insert into t values ('c', c::text), ('fl', fl::text), ('pool', pool::text), ('r2', r2::text);
end $$;

-- an unknown colour is refused
select pg_temp.expect_error(format($q$select save_floor(%L, jsonb_build_object('id', %L::uuid, 'resources', jsonb_build_array(
  jsonb_build_object('id', %L::uuid, 'activity_id', %L::uuid, 'name', 'Pool 2', 'cloth', 'pink')))) $q$,
  (select v from t where k = 'c'), (select v from t where k = 'fl'), (select v from t where k = 'r2'), (select v from t where k = 'pool')),
  'Unknown cloth colour');

select pg_temp.reset();
select 'table cloth tests passed';
