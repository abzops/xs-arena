-- Undo of 0037_booking_and_tv_limits.sql. Built by scripts/make-rollback.py from the earlier migrations (exact old text).
-- Run in one transaction; tested by scripts/upgrade-test.sh (upgrade, undo, upgrade again).
begin;
create or replace function public._create_booking(c centres, p_activity uuid, p_start timestamptz, p_minutes int, p_party int,
  p_name text, p_phone text, p_note text, p_source text, p_game text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare a activities; v_phone text := normalize_phone(p_phone); v_token text; v_est bigint; b bookings; v_customer uuid; v_cap int; v_game text;
begin
  select * into a from activities where id = p_activity and centre_id = c.id and active;
  if not found then raise exception 'Choose a game'; end if;
  if p_source = 'online' and not a.online_bookable then raise exception '% can''t be booked online. Walk in or call us.', a.name; end if;
  if nullif(trim(coalesce(p_name,'')),'') is null then raise exception 'Enter your name'; end if;
  if v_phone is null or v_phone !~ '^\+?[0-9]{8,15}$' then raise exception 'Enter a valid phone number'; end if;
  select max(capacity) into v_cap from resources where activity_id = a.id and status = 'active';
  if coalesce(p_party, 1) < 1 or coalesce(p_party, 1) > coalesce(v_cap, 1) then raise exception 'At most % players for %', coalesce(v_cap,1), a.name; end if;
  perform _check_booking_time(c, p_start, p_minutes, p_source = 'staff');
  v_game := _resolve_game(a.id, p_game);

  if p_source = 'online' then
    if (select count(*) from bookings where centre_id = c.id and phone = v_phone and status in ('confirmed','arrived') and ends_at > now()) >= 3 then
      raise exception 'You already have 3 bookings coming up. Call us to book more.';
    end if;
    if (select count(*) from bookings where centre_id = c.id and phone = v_phone and created_at > now() - interval '10 minutes') >= 5 then
      raise exception 'Too many tries. Please wait a few minutes.';
    end if;
  end if;

  perform 1 from activities where id = a.id for update;
  if not _can_fit_game(a.id, v_game, p_start, p_start + make_interval(mins => p_minutes), p_source = 'online') then
    raise exception 'Sorry, that time was just taken. Please pick another.';
  end if;

  v_customer := _customer_by_phone(c.id, p_name, v_phone, case when p_source = 'online' then 'online' else 'phone' end);
  v_est := _booking_estimate(a.id, p_start, p_minutes, coalesce(p_party,1));
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into bookings(centre_id, activity_id, customer_id, name, phone, party_size, starts_at, ends_at, minutes, source,
    estimate_paise, advance_paise, code, token_hash, note, created_by, game)
  values (c.id, a.id, v_customer, trim(p_name), v_phone, coalesce(p_party,1), p_start, p_start + make_interval(mins => p_minutes), p_minutes,
    p_source, v_est, case when p_source = 'online' then (ceil(v_est * c.booking_advance_bp / 10000.0 / 100) * 100)::bigint else 0 end,
    _booking_code(c.id), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), nullif(trim(coalesce(p_note,'')),''), auth.uid(), v_game)
  returning * into b;
  return jsonb_build_object('token', v_token, 'booking', _booking_json(b, false));
end $$;
create or replace function public.tv_begin()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_code text; v_try int := 0;
begin
  delete from tv_screens where paired_at is null and pair_expires_at < now() - interval '1 day';
  loop
    v_code := lpad(floor(random() * 1000000)::int::text, 6, '0');
    exit when not exists (select 1 from tv_screens where pair_code = v_code and paired_at is null and revoked_at is null);
    v_try := v_try + 1; if v_try > 20 then raise exception 'Try again'; end if;
  end loop;
  insert into tv_screens(token_hash, pair_code, pair_expires_at) values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_code, now() + interval '15 minutes');
  return jsonb_build_object('code', v_code, 'token', v_token, 'expires_at', now() + interval '15 minutes');
end $$;
create or replace function public.tv_link(p_centre uuid, p_code text, p_name text default 'TV', p_mode text default 'staff')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_limit int;
begin
  perform require_perm(p_centre, 'settings.manage');
  perform require_feature(p_centre, 'tv_display');
  if p_mode not in ('staff','customer') then raise exception 'Invalid mode'; end if;
  v_limit := feature_limit(p_centre, 'tv_display');
  if v_limit is not null and (select count(*) from tv_screens where centre_id = p_centre and revoked_at is null) >= v_limit then
    raise exception 'Your plan allows % TV screen(s). Remove one or upgrade.', v_limit;
  end if;
  update tv_screens set centre_id = p_centre, name = coalesce(nullif(trim(p_name),''),'TV'), mode = p_mode, paired_at = now(),
    paired_by = auth.uid(), pair_code = null
  where pair_code = trim(p_code) and paired_at is null and revoked_at is null and pair_expires_at > now()
  returning id into v_id;
  if v_id is null then raise exception 'That code is wrong or has expired. Reload the TV page for a new code.'; end if;
  perform log_audit(p_centre, 'link', 'tv', v_id, jsonb_build_object('name', p_name, 'mode', p_mode));
  return v_id;
end $$;
create or replace function public.claim_invites()
returns integer language plpgsql security definer set search_path = public as $$
declare v_email text; v_n int;
begin
  if auth.uid() is null then return 0; end if;
  select lower(email) into v_email from auth.users where id = auth.uid();
  if v_email is null then return 0; end if;
  update centre_staff s set user_id = auth.uid()
   where s.user_id is null and lower(s.email) = v_email and s.status = 'active'
     and not exists (select 1 from centre_staff x where x.centre_id = s.centre_id and x.user_id = auth.uid());
  get diagnostics v_n = row_count;
  return v_n;
end $$;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'tv-codes-expire') then perform cron.unschedule('tv-codes-expire'); end if;
  end if;
end $$;
drop function if exists public._tv_codes_expire();
drop table if exists public.booking_throttle, public.tv_throttle;
drop function if exists public._client_ip();
commit;
