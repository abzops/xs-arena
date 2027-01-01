#!/usr/bin/env bash
# Limits with requests that arrive together (0037): online bookings from one device, new TV codes from
# one device, wrong TV codes from one person. Each batch starts in separate sessions at the same instant.
# Called by scripts/db-test.sh with its test database: scripts/limits-parallel-test.sh <database>
set -euo pipefail
DB="$1"
PSQL=(psql -v ON_ERROR_STOP=1 -q -X -At -d "$DB")
OWNER=00000000-0000-0000-0000-000000000991

"${PSQL[@]}" >/dev/null <<SQL
insert into auth.users(id, email, raw_user_meta_data) values ('$OWNER', 'owner.parallel@test.local', '{"display_name":"Owner Parallel"}');
do \$\$
declare c uuid; fl uuid; a uuid; r jsonb := '[]';
begin
  perform set_config('request.jwt.claim.sub', '$OWNER', false);
  set role authenticated;
  c := create_centre('Parallel Arena');
  reset role;
  update centres set open_time = '00:00', close_time = '00:00' where id = c;
  select id into a from activities where centre_id = c and name = 'Snooker';
  select id into fl from floors where centre_id = c;
  for i in 1..40 loop r := r || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'activity_id', a, 'name', 'P' || i)); end loop;
  set role authenticated;
  perform save_floor(c, jsonb_build_object('id', fl, 'resources', r));
  reset role;
  update plan_features set limit_value = null where feature = 'tv_display';
end \$\$;
SQL
C=$("${PSQL[@]}" -c "select id from centres where name = 'Parallel Arena'")
SLUG=$("${PSQL[@]}" -c "select slug from centres where id = '$C'")
ACT=$("${PSQL[@]}" -c "select id from activities where centre_id = '$C' and name = 'Snooker'")
AT=$("${PSQL[@]}" -c "select now() + interval '3 seconds'")

# 14 online bookings from one device, sent together: the limit is 10
for i in $(seq 1 14); do
  "${PSQL[@]}" >/dev/null 2>&1 <<SQL &
select pg_sleep_until('$AT');
select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.99"}', false);
set role anon;
select create_booking('$SLUG', '$ACT', ((now() at time zone 'Asia/Kolkata')::date + 1 + make_interval(hours => $i)) at time zone 'Asia/Kolkata',
  60, 1, 'Guest $i', '+91987110' || lpad('$i', 4, '0'));
SQL
done
wait
N=$("${PSQL[@]}" -c "select count(*) from bookings where centre_id = '$C' and source = 'online'")
[ "$N" = 10 ] || { echo "PARALLEL: $N of 14 bookings sent together were saved (limit 10)"; exit 1; }

# 35 new TV codes from one device, asked together: the limit is 30
AT=$("${PSQL[@]}" -c "select now() + interval '3 seconds'")
for i in $(seq 1 35); do
  "${PSQL[@]}" >/dev/null 2>&1 <<SQL &
select pg_sleep_until('$AT');
select set_config('request.headers', '{"cf-connecting-ip":"198.51.100.99"}', false);
set role anon;
select tv_begin();
SQL
done
wait
N=$("${PSQL[@]}" -c "select count(*) from tv_throttle where kind = 'begin' and key_hash = md5('tv198.51.100.99')")
[ "$N" = 30 ] || { echo "PARALLEL: $N of 35 TV codes asked together were made (limit 30)"; exit 1; }

# 14 wrong TV codes from one person, typed together: 10 are counted, the rest must wait
AT=$("${PSQL[@]}" -c "select now() + interval '3 seconds'")
for i in $(seq 1 14); do
  "${PSQL[@]}" >/dev/null 2>&1 <<SQL &
select pg_sleep_until('$AT');
select set_config('request.jwt.claim.sub', '$OWNER', false);
set role authenticated;
select tv_link('$C', '9' || lpad('$i', 5, '0'));
SQL
done
wait
N=$("${PSQL[@]}" -c "select count(*) from tv_throttle where kind = 'link_fail' and key_hash = '$OWNER'")
[ "$N" = 10 ] || { echo "PARALLEL: $N wrong TV codes typed together were tried (limit 10)"; exit 1; }
echo "parallel limits: 10 of 14 bookings, 30 of 35 TV codes, 10 of 14 wrong codes"
