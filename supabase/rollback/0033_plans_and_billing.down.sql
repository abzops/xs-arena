-- Undo of 0033_plans_and_billing.sql. Built by scripts/make-rollback.py from the earlier migrations (exact old text).
-- Run in one transaction; tested by scripts/upgrade-test.sh (upgrade, undo, upgrade again).
begin;
create or replace function public.require_perm(p_centre uuid, p_perm text)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '28000'; end if;
  if not has_perm(p_centre, p_perm) then raise exception 'You do not have permission for this action' using errcode = '42501'; end if;
end $$;
create or replace function public.has_feature(p_centre uuid, p_feature text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
      select 1 from centre_subscriptions cs join plan_features pf on pf.plan = cs.plan
      where cs.centre_id = p_centre and pf.feature = p_feature and cs.status in ('trialing','active','past_due'))
    or exists (
      select 1 from centre_addons ad join centre_subscriptions cs on cs.centre_id = ad.centre_id
      where ad.centre_id = p_centre and ad.addon = p_feature and ad.active and cs.status in ('trialing','active','past_due'));
$$;
create or replace function public.centre_context(p_slug text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare c centres; st centre_staff; cs centre_subscriptions; v_plan text;
begin
  if auth.uid() is null then return null; end if;
  perform claim_invites();
  select * into c from centres where slug = p_slug;
  if not found then return null; end if;
  select * into st from centre_staff where centre_id = c.id and user_id = auth.uid() and status = 'active';
  if not found then return null; end if;
  select * into cs from centre_subscriptions where centre_id = c.id;
  v_plan := coalesce(cs.plan, 'pro');
  return jsonb_build_object(
    'centre', to_jsonb(c), 'me', to_jsonb(st), 'subscription', case when cs.centre_id is null then null else to_jsonb(cs) end, 'plan', v_plan,
    'permissions', coalesce((select jsonb_agg(permission) from role_permissions where role = st.role), '[]'::jsonb),
    'features', coalesce((select jsonb_agg(f) from (
        select feature f from plan_features where plan = v_plan
        union select addon from centre_addons where centre_id = c.id and active) x), '[]'::jsonb),
    'addons', coalesce((select jsonb_agg(addon) from centre_addons where centre_id = c.id and active), '[]'::jsonb));
end $$;
create or replace function public.save_staff(
  p_centre uuid, p_staff uuid, p_display_name text, p_role text, p_title text default null,
  p_phone text default null, p_email text default null, p_color text default '#8b8b93', p_status text default 'active')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_old centre_staff; v_limit int; v_logins int;
begin
  perform require_perm(p_centre, 'staff.manage');
  if p_role not in ('owner','manager','front_desk') then raise exception 'Invalid role'; end if;
  if p_status not in ('active','inactive') then raise exception 'Invalid status'; end if;
  if p_staff is not null then
    select * into v_old from centre_staff where id = p_staff and centre_id = p_centre for update;
    if not found then raise exception 'Team member not found'; end if;
    if v_old.role = 'owner' and (p_role <> 'owner' or p_status <> 'active')
       and (select count(*) from centre_staff where centre_id = p_centre and role = 'owner' and status = 'active') <= 1 then
      raise exception 'A centre must keep at least one active owner';
    end if;
    if v_old.user_id = auth.uid() and p_status <> 'active' then raise exception 'You cannot deactivate yourself'; end if;
    update centre_staff set display_name = trim(p_display_name), role = p_role, title = nullif(trim(p_title),''),
      phone = nullif(trim(p_phone),''),
      email = case when v_old.user_id is null then nullif(lower(trim(p_email)),'') else email end,
      color = coalesce(p_color,'#8b8b93'), status = p_status
    where id = p_staff;
    v_id := p_staff;
    perform log_audit(p_centre, 'update', 'staff', v_id, to_jsonb(v_old));
  else
    -- plan limit on staff logins (owner counts)
    v_limit := feature_limit(p_centre, 'staff_logins');
    select count(*) into v_logins from centre_staff where centre_id = p_centre and status = 'active';
    if v_limit is not null and v_logins >= v_limit then
      raise exception 'Your plan allows % team members. Upgrade to add more.', v_limit;
    end if;
    insert into centre_staff(centre_id, display_name, role, title, phone, email, color, status, sort)
    values (p_centre, trim(p_display_name), p_role, nullif(trim(p_title),''), nullif(trim(p_phone),''),
      nullif(lower(trim(p_email)),''), coalesce(p_color,'#8b8b93'), coalesce(p_status,'active'),
      (select coalesce(max(sort),0)+1 from centre_staff where centre_id = p_centre))
    returning id into v_id;
    -- link immediately if that email already has an account
    update centre_staff set user_id = u.id from auth.users u
     where centre_staff.id = v_id and centre_staff.email is not null and lower(u.email) = centre_staff.email
       and not exists (select 1 from centre_staff x where x.centre_id = p_centre and x.user_id = u.id);
    perform log_audit(p_centre, 'create', 'staff', v_id, jsonb_build_object('name', p_display_name, 'role', p_role));
  end if;
  return v_id;
end $$;
create or replace function public._enforce_snacks_addon()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- create_centre adds a starter snack list in the same transaction; that stays, ready for when the add-on is turned on
  if tg_table_name = 'products' and tg_op = 'INSERT' and (select created_at from centres where id = new.centre_id) = now() then
    return new;
  end if;
  if not has_feature(new.centre_id, 'snacks') then
    raise exception 'Snacks & stock is an add-on. The owner can add it from Settings → Plan.';
  end if;
  return new;
end $$;
drop policy if exists centres_update on public.centres;
create policy centres_update on public.centres for update to authenticated using (has_perm(id,'settings.manage')) with check (has_perm(id,'settings.manage'));
drop policy if exists customers_upd on public.customers;
create policy customers_upd on public.customers for update to authenticated using (has_perm(centre_id,'customers.manage')) with check (has_perm(centre_id,'customers.manage'));
drop policy if exists prod_ins on public.products;
create policy prod_ins on public.products for insert to authenticated with check (has_perm(centre_id,'inventory.manage'));
drop policy if exists prod_upd on public.products;
create policy prod_upd on public.products for update to authenticated using (has_perm(centre_id,'inventory.manage')) with check (has_perm(centre_id,'inventory.manage'));
drop trigger if exists resources_plan_limit on public.resources;
drop trigger if exists centre_staff_plan_limit on public.centre_staff;
drop function if exists public._resource_limit();
drop function if exists public._staff_limit();
drop function if exists public.apply_saas_payment(text, text, int);
drop function if exists public.prepare_saas_payment(uuid, text, text);
drop function if exists public.plan_usage(uuid);
drop function if exists public.ai_use(uuid);
drop function if exists public.subscription_ok(uuid);
-- money records are kept (renamed), never dropped
alter table if exists public.saas_payments rename to _saas_payments_0033;
drop table if exists public.ai_usage;
delete from public.plan_features;
insert into public.plan_features select * from public._plan_features_before_0033;
drop table public._plan_features_before_0033;
alter table public.centre_subscriptions drop column if exists billing_test, drop column if exists period;
alter table public.plans drop column if exists price_month_paise, drop column if exists price_year_paise, drop column if exists tagline;
revoke select on public.plans from anon;
commit;
