-- XS Arena — staff booking calendar: how many tables each game has free in every half hour of a day,
-- using the same rule as taking a booking (_activity_load: held bookings + live games), so "free" here means bookable.
create or replace function public.booking_day_grid(p_centre uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c centres; v_open timestamptz; v_close timestamptz; v_step interval := interval '30 minutes';
begin
  if not is_centre_member(p_centre) then raise exception 'Not allowed'; end if;
  select * into c from centres where id = p_centre;
  v_open := (p_date + c.open_time) at time zone c.timezone;
  v_close := (p_date + c.close_time + case when c.close_time <= c.open_time then interval '1 day' else interval '0' end) at time zone c.timezone;
  return jsonb_build_object(
    'open', v_open, 'close', v_close, 'step_minutes', 30, 'server_time', now(),
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'name', a.name, 'color', a.color, 'capacity', _activity_capacity(a.id, false),
        'load', (select jsonb_agg(_activity_load(a.id, t, t + v_step) order by t)
                 from generate_series(v_open, v_close - v_step, v_step) t)
      ) order by a.sort, a.name)
      from activities a where a.centre_id = p_centre and a.active and _activity_capacity(a.id, false) > 0), '[]'));
end $$;
revoke execute on function public.booking_day_grid(uuid, date) from public, anon;
grant execute on function public.booking_day_grid(uuid, date) to authenticated;
