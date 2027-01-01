-- 0037: limits on online bookings per centre, on new TV codes and on wrong TV codes; unused TV codes are
-- deleted when they expire; staff invites join only a confirmed email.
-- Undo: supabase/rollback/0037_booking_and_tv_limits.down.sql
begin;

-- The device a public request came from (Cloudflare's address header, else the first forwarded one).
-- Only a hash of it is stored, with the centre, for one day.
create or replace function public._client_ip()
returns text language plpgsql stable set search_path = public as $$
declare h json;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then return null; end;
  return coalesce(nullif(h->>'cf-connecting-ip', ''), nullif(trim(split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1)), ''));
end $$;
revoke all on function public._client_ip() from public, anon, authenticated;

-- ───────────────────────── online bookings: per device and per centre (as in XS Salon) ─────────────────────────
create table if not exists public.booking_throttle (
  id bigserial primary key,
  centre_id uuid not null references public.centres(id) on delete cascade,
  ip_hash text,
  at timestamptz not null default now()
);
create index if not exists booking_throttle_idx on public.booking_throttle(centre_id, at desc);
alter table public.booking_throttle enable row level security;
revoke all on public.booking_throttle from anon, authenticated;

create or replace function public._create_booking(c centres, p_activity uuid, p_start timestamptz, p_minutes int, p_party int,
  p_name text, p_phone text, p_note text, p_source text, p_game text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare a activities; v_phone text := normalize_phone(p_phone); v_token text; v_est bigint; b bookings; v_customer uuid; v_cap int; v_game text;
  v_ip text; v_hash text;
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
    -- per device: 10 an hour; per centre: 60 an hour (counted over successful online bookings).
    -- One booking at a time per centre from here to the end, so bookings sent together are counted too.
    perform pg_advisory_xact_lock(hashtextextended('xs-booking:' || c.id::text, 0));
    v_ip := _client_ip();
    v_hash := case when v_ip is not null then md5(c.id::text || v_ip) end;
    delete from booking_throttle where centre_id = c.id and at < now() - interval '1 day';
    if v_hash is not null and (select count(*) from booking_throttle where centre_id = c.id and ip_hash = v_hash and at > now() - interval '1 hour') >= 10
       or (select count(*) from booking_throttle where centre_id = c.id and at > now() - interval '1 hour') >= 60 then
      raise exception 'Too many bookings right now. Please call us.';
    end if;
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
  if p_source = 'online' then insert into booking_throttle(centre_id, ip_hash) values (c.id, v_hash); end if;
  return jsonb_build_object('token', v_token, 'booking', _booking_json(b, false));
end $$;

-- ───────────────────────── TV codes ─────────────────────────
create table if not exists public.tv_throttle (
  id bigserial primary key,
  kind text not null check (kind in ('begin', 'link_fail')),
  key_hash text,
  at timestamptz not null default now()
);
create index if not exists tv_throttle_idx on public.tv_throttle(kind, at desc);
alter table public.tv_throttle enable row level security;
revoke all on public.tv_throttle from anon, authenticated;

-- A new TV code: 30 an hour per device, and at most 2,000 open codes at once.
create or replace function public.tv_begin()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_code text; v_try int := 0;
  v_ip text := _client_ip(); v_hash text;
begin
  -- one new code at a time, so codes asked for together are counted too
  perform pg_advisory_xact_lock(hashtextextended('xs-tv-begin', 0));
  delete from tv_screens where paired_at is null and pair_expires_at < now();   -- unused codes go when they expire
  delete from tv_throttle where at < now() - interval '1 day';
  v_hash := case when v_ip is not null then md5('tv' || v_ip) end;
  if v_hash is not null and (select count(*) from tv_throttle where kind = 'begin' and key_hash = v_hash and at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many new TV codes. Wait a few minutes, then reload.';
  end if;
  if (select count(*) from tv_screens where paired_at is null and revoked_at is null and pair_expires_at > now()) >= 2000 then
    raise exception 'Please try again in a minute.';
  end if;
  loop
    v_code := lpad(floor(random() * 1000000)::int::text, 6, '0');
    exit when not exists (select 1 from tv_screens where pair_code = v_code and paired_at is null and revoked_at is null);
    v_try := v_try + 1; if v_try > 20 then raise exception 'Try again'; end if;
  end loop;
  insert into tv_screens(token_hash, pair_code, pair_expires_at) values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_code, now() + interval '15 minutes');
  insert into tv_throttle(kind, key_hash) values ('begin', v_hash);
  return jsonb_build_object('code', v_code, 'token', v_token, 'expires_at', now() + interval '15 minutes');
end $$;

-- Linking a TV (Settings): a wrong or old code is counted for the signed-in person, 10 in 15 minutes.
-- It returns nothing instead of an error, so the count is kept; the app says "That code is wrong or
-- has expired". The return type is unchanged (the screen's id when linked).
create or replace function public.tv_link(p_centre uuid, p_code text, p_name text default 'TV', p_mode text default 'staff')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_limit int; v_me text := auth.uid()::text;
begin
  perform require_perm(p_centre, 'settings.manage');
  perform require_feature(p_centre, 'tv_display');
  if p_mode not in ('staff','customer') then raise exception 'Invalid mode'; end if;
  perform pg_advisory_xact_lock(hashtextextended('xs-tv-link:' || v_me, 0));
  if (select count(*) from tv_throttle where kind = 'link_fail' and key_hash = v_me and at > now() - interval '15 minutes') >= 10 then
    raise exception 'Too many wrong codes. Wait 15 minutes, then reload the TV page for a new code.';
  end if;
  v_limit := feature_limit(p_centre, 'tv_display');
  if v_limit is not null and (select count(*) from tv_screens where centre_id = p_centre and revoked_at is null) >= v_limit then
    raise exception 'Your plan allows % TV screen(s). Remove one or upgrade.', v_limit;
  end if;
  delete from tv_screens where paired_at is null and pair_expires_at < now();
  update tv_screens set centre_id = p_centre, name = coalesce(nullif(trim(p_name),''),'TV'), mode = p_mode, paired_at = now(),
    paired_by = auth.uid(), pair_code = null
  where pair_code = trim(p_code) and paired_at is null and revoked_at is null and pair_expires_at > now()
  returning id into v_id;
  if v_id is null then
    insert into tv_throttle(kind, key_hash) values ('link_fail', v_me);
    return null;
  end if;
  perform log_audit(p_centre, 'link', 'tv', v_id, jsonb_build_object('name', p_name, 'mode', p_mode));
  return v_id;
end $$;

-- Unused TV codes are deleted when they expire: by tv_begin and tv_link, and every minute by pg_cron
-- where it is installed (as the alerts job in 0019).
create or replace function public._tv_codes_expire()
returns integer language sql volatile security definer set search_path = public as $$
  with d as (delete from tv_screens where paired_at is null and pair_expires_at < now() returning 1) select count(*)::int from d;
$$;
revoke all on function public._tv_codes_expire() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('tv-codes-expire', '* * * * *', 'select public._tv_codes_expire()');
  end if;
end $$;

-- ───────────────────────── staff invites ─────────────────────────
-- An invite by email joins an account only once that account's email is confirmed.
create or replace function public.claim_invites()
returns integer language plpgsql security definer set search_path = public as $$
declare v_email text; v_n int;
begin
  if auth.uid() is null then return 0; end if;
  select lower(email) into v_email from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if v_email is null then return 0; end if;
  update centre_staff s set user_id = auth.uid()
   where s.user_id is null and lower(s.email) = v_email and s.status = 'active'
     and not exists (select 1 from centre_staff x where x.centre_id = s.centre_id and x.user_id = auth.uid());
  get diagnostics v_n = row_count;
  return v_n;
end $$;

commit;
