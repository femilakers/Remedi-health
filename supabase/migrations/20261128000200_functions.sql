-- ReMedi Health — helper functions, triggers and server-side operations (RPCs)
--
-- Every operation that changes stock, eligibility or workflow status runs here as a
-- SECURITY DEFINER function so the rules cannot be bypassed from the browser.
-- Business constants (kept in sync with src/domain/constants.ts):
--   * minimum remaining shelf life to list / approve / dispatch surplus: 30 days
--   * consumption window used for projected-unused estimates: 90 days

-- ---------------------------------------------------------------------------
-- Identity helpers
-- ---------------------------------------------------------------------------
create or replace function public.current_profile_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.current_facility_id() returns uuid
language sql stable security definer set search_path = public as $$
  select p.facility_id
  from public.profiles p
  join public.facility_memberships m
    on m.user_id = p.id and m.facility_id = p.facility_id and m.status = 'active'
  where p.id = auth.uid()
$$;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'platform_admin' from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.is_reviewer() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('platform_admin','clinical_reviewer') from public.profiles where id = auth.uid()), false)
$$;

-- True when the caller has an ACTIVE membership in their current facility with one of the roles.
create or replace function public.has_facility_role(p_roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    join public.facility_memberships m
      on m.user_id = p.id and m.facility_id = p.facility_id and m.status = 'active'
    where p.id = auth.uid() and m.role = any (p_roles)
  )
$$;

create or replace function public.facility_is_verified(p_facility uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select verification_status = 'verified' from public.facilities where id = p_facility), false)
$$;

-- ---------------------------------------------------------------------------
-- Notifications (internal)
-- ---------------------------------------------------------------------------
create or replace function public.notify_user(
  p_user uuid, p_facility uuid, p_type text, p_severity text, p_title text, p_body text,
  p_link text, p_entity_type text, p_entity_id uuid, p_dedupe text
) returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, facility_id, type, severity, title, body, link, entity_type, entity_id, dedupe_key)
  values (p_user, p_facility, p_type, p_severity, p_title, p_body, p_link, p_entity_type, p_entity_id, p_dedupe)
  on conflict (user_id, dedupe_key) do nothing
$$;

-- Notify active members of a facility (optionally only some roles).
create or replace function public.notify_facility(
  p_facility uuid, p_roles text[], p_type text, p_severity text, p_title text, p_body text,
  p_link text, p_entity_type text, p_entity_id uuid, p_dedupe text
) returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select user_id from public.facility_memberships
    where facility_id = p_facility and status = 'active' and (p_roles is null or role = any (p_roles))
  loop
    perform public.notify_user(r.user_id, p_facility, p_type, p_severity, p_title, p_body, p_link, p_entity_type, p_entity_id, p_dedupe);
  end loop;
end $$;

-- Notify users holding a platform-level role (platform_admin / clinical_reviewer).
create or replace function public.notify_role(
  p_roles text[], p_type text, p_severity text, p_title text, p_body text,
  p_link text, p_entity_type text, p_entity_id uuid, p_dedupe text
) returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from public.profiles where role = any (p_roles) loop
    perform public.notify_user(r.id, null, p_type, p_severity, p_title, p_body, p_link, p_entity_type, p_entity_id, p_dedupe);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Audit trail
-- ---------------------------------------------------------------------------
create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  changes jsonb;
begin
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into changes
    from jsonb_each(to_jsonb(new))
    where key <> 'updated_at' and (to_jsonb(old) -> key) is distinct from value;
    if changes = '{}'::jsonb then return new; end if;
  end if;

  insert into public.audit_logs (actor_id, facility_id, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    coalesce(nullif(r ->> 'facility_id', ''), r ->> 'supplying_facility_id', r ->> 'from_facility_id',
             case when tg_table_name = 'facilities' then r ->> 'id' end)::uuid,
    lower(tg_op),
    tg_table_name,
    (r ->> 'id')::uuid,
    case when tg_op = 'UPDATE' then jsonb_build_object('changed', changes) else jsonb_build_object('row', r) end
  );
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['facilities','facility_memberships','medicines','medicine_batches','surplus_listings',
                           'redistribution_requests','transfer_records','maternal_safety_references',
                           'medication_reviews','quality_reports','adr_reports']
  loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()',
                   t || '_audit', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Profile lifecycle and guards
-- ---------------------------------------------------------------------------
-- New auth users always start as facility_staff with no facility. Roles are never taken
-- from client-supplied metadata.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id,
          coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(new.email, '@', 1)),
          new.email)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or current_setting('app.privileged', true) = 'on' or public.is_platform_admin() then
    return new;
  end if;
  if new.role is distinct from old.role or new.facility_id is distinct from old.facility_id then
    raise exception 'Role and facility can only be changed through membership approval';
  end if;
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_update();

create or replace function public.guard_facility_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or current_setting('app.privileged', true) = 'on' or public.is_platform_admin() then
    return new;
  end if;
  if new.verification_status is distinct from old.verification_status
     or new.code is distinct from old.code or new.is_demo is distinct from old.is_demo then
    raise exception 'Only platform administrators can change verification status';
  end if;
  return new;
end $$;

create trigger facilities_guard before update on public.facilities
  for each row execute function public.guard_facility_update();

-- ---------------------------------------------------------------------------
-- Facility registration, membership and verification
-- ---------------------------------------------------------------------------
create or replace function public.register_facility(
  p_name text, p_type text, p_state text, p_lga text default null, p_address text default null,
  p_license text default null, p_email text default null, p_phone text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'Not authenticated'; end if;
  if exists (select 1 from facility_memberships where user_id = v_uid and status in ('active','pending')) then
    raise exception 'You already belong to, or have requested to join, a facility';
  end if;

  insert into facilities (code, name, facility_type, state, lga, address, license_number, contact_email, contact_phone, created_by)
  values ('NG-' || upper(substr(md5(gen_random_uuid()::text), 1, 6)), trim(p_name), p_type, trim(p_state),
          nullif(trim(p_lga), ''), nullif(trim(p_address), ''), nullif(trim(p_license), ''),
          nullif(trim(p_email), ''), nullif(trim(p_phone), ''), v_uid)
  returning id into v_id;

  insert into facility_memberships (user_id, facility_id, role, status, approved_at)
  values (v_uid, v_id, 'hospital_admin', 'active', now());

  perform set_config('app.privileged', 'on', true);
  update profiles
     set facility_id = v_id,
         role = case when role in ('platform_admin','clinical_reviewer') then role else 'hospital_admin' end
   where id = v_uid;
  perform set_config('app.privileged', 'off', true);

  perform notify_role(array['platform_admin'], 'system', 'info', 'Facility awaiting verification',
                      trim(p_name) || ' has registered and is awaiting verification.', '/facilities',
                      'facility', v_id, 'facility-registered-' || v_id);
  return v_id;
end $$;

create or replace function public.request_membership(p_facility_code text, p_role text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_fac facilities; v_id uuid;
begin
  if v_uid is null then raise exception 'Not authenticated'; end if;
  if p_role not in ('pharmacist','facility_staff','clinical_reviewer') then
    raise exception 'You can request the pharmacist, facility staff or clinical reviewer role';
  end if;
  select * into v_fac from facilities where code = upper(trim(p_facility_code));
  if not found then raise exception 'No facility found with that code'; end if;
  if exists (select 1 from facility_memberships where user_id = v_uid and status in ('active','pending')) then
    raise exception 'You already belong to, or have requested to join, a facility';
  end if;

  insert into facility_memberships (user_id, facility_id, role, status)
  values (v_uid, v_fac.id, p_role, 'pending')
  on conflict (user_id, facility_id) do update set role = excluded.role, status = 'pending', approved_by = null, approved_at = null
  returning id into v_id;

  perform notify_facility(v_fac.id, array['hospital_admin'], 'membership', 'info', 'New membership request',
                          'A user has requested to join as ' || replace(p_role, '_', ' ') || '.', '/facility',
                          'membership', v_id, 'membership-' || v_id);
  return v_id;
end $$;

create or replace function public.decide_membership(p_membership_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare m facility_memberships;
begin
  select * into m from facility_memberships where id = p_membership_id for update;
  if not found then raise exception 'Membership not found'; end if;
  if not (is_platform_admin() or (current_facility_id() = m.facility_id and has_facility_role(array['hospital_admin']))) then
    raise exception 'Only the facility administrator can decide membership requests';
  end if;
  if m.user_id = auth.uid() then raise exception 'You cannot approve your own membership'; end if;

  update facility_memberships
     set status = case when p_approve then 'active' else 'revoked' end,
         approved_by = auth.uid(), approved_at = now()
   where id = m.id;

  perform set_config('app.privileged', 'on', true);
  if p_approve then
    update profiles
       set facility_id = m.facility_id,
           role = case when role = 'platform_admin' then role else m.role end
     where id = m.user_id;
  else
    update profiles set facility_id = null where id = m.user_id and facility_id = m.facility_id;
  end if;
  perform set_config('app.privileged', 'off', true);

  perform notify_user(m.user_id, m.facility_id, 'membership', 'info',
                      case when p_approve then 'Membership approved' else 'Membership not approved' end,
                      null, '/', 'membership', m.id, 'membership-decision-' || m.id);
end $$;

create or replace function public.set_facility_verification(p_facility_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then raise exception 'Only platform administrators can verify facilities'; end if;
  if p_status not in ('pending','verified','rejected','suspended') then raise exception 'Invalid status'; end if;

  perform set_config('app.privileged', 'on', true);
  update facilities
     set verification_status = p_status, verification_note = nullif(trim(p_note), ''),
         verified_at = case when p_status = 'verified' then now() else verified_at end,
         verified_by = case when p_status = 'verified' then auth.uid() else verified_by end
   where id = p_facility_id;
  perform set_config('app.privileged', 'off', true);
  if not found then raise exception 'Facility not found'; end if;

  -- A suspended or rejected facility cannot keep surplus open on the network.
  if p_status in ('rejected','suspended') then
    update surplus_listings set status = 'withdrawn' where facility_id = p_facility_id and status in ('open','reserved');
  end if;

  perform notify_facility(p_facility_id, array['hospital_admin'], 'system',
                          case when p_status = 'verified' then 'info' else 'warning' end,
                          'Facility verification: ' || p_status, nullif(trim(p_note), ''), '/facility',
                          'facility', p_facility_id, 'facility-verification-' || p_facility_id || '-' || p_status);
end $$;

-- ---------------------------------------------------------------------------
-- Inventory operations
-- ---------------------------------------------------------------------------
create or replace function public.committed_batch_quantity(p_batch_id uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(quantity_available) from surplus_listings where batch_id = p_batch_id and status = 'open'), 0)
       + coalesce((select sum(r.quantity_approved) from redistribution_requests r
                   join surplus_listings l on l.id = r.listing_id
                   where l.batch_id = p_batch_id and r.status = 'approved'
                     and not exists (select 1 from transfer_records t where t.request_id = r.id)), 0)
$$;

create or replace function public.add_medicine_batch(
  p_medicine_id uuid, p_batch_number text, p_quantity integer, p_expiry date,
  p_manufacturing date default null, p_supplier text default null, p_manufacturer text default null,
  p_storage_compliant boolean default true
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_med medicines; v_id uuid;
begin
  select * into v_med from medicines where id = p_medicine_id;
  if not found or v_med.facility_id is distinct from current_facility_id() then
    raise exception 'Medicine not found in your facility';
  end if;
  if not has_facility_role(array['hospital_admin','pharmacist','facility_staff']) then
    raise exception 'You do not have permission to receive stock';
  end if;
  if coalesce(trim(p_batch_number), '') = '' then raise exception 'Batch number is required'; end if;
  if p_quantity is null or p_quantity < 0 then raise exception 'Quantity must be zero or more'; end if;
  if p_expiry is null then raise exception 'Expiry date is required'; end if;
  if p_manufacturing is not null and p_manufacturing >= p_expiry then
    raise exception 'Manufacturing date must be before expiry date';
  end if;

  insert into medicine_batches (medicine_id, facility_id, batch_number, supplier, manufacturer, quantity,
                                manufacturing_date, expiry_date, storage_compliant, status, created_by)
  values (v_med.id, v_med.facility_id, trim(p_batch_number), nullif(trim(p_supplier), ''),
          coalesce(nullif(trim(p_manufacturer), ''), v_med.manufacturer), p_quantity, p_manufacturing, p_expiry,
          coalesce(p_storage_compliant, true), case when p_quantity = 0 then 'depleted' else 'active' end, auth.uid())
  returning id into v_id;

  if p_quantity > 0 then
    insert into inventory_transactions (facility_id, medicine_id, batch_id, tx_type, quantity_change, quantity_after, reason, performed_by)
    values (v_med.facility_id, v_med.id, v_id, 'receipt', p_quantity, p_quantity, 'Batch received', auth.uid());
  end if;
  return v_id;
end $$;

create or replace function public.record_stock_movement(
  p_batch_id uuid, p_type text, p_quantity integer, p_reason text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b medicine_batches; v_change integer; v_new integer; v_committed integer; v_fefo text; v_reason text := nullif(trim(p_reason), '');
begin
  select * into b from medicine_batches where id = p_batch_id for update;
  if not found or b.facility_id is distinct from current_facility_id() then
    raise exception 'Batch not found in your facility';
  end if;
  if p_type not in ('receipt','dispense','adjustment','disposal') then raise exception 'Unsupported movement type'; end if;
  if p_type in ('adjustment','disposal') and not has_facility_role(array['hospital_admin','pharmacist']) then
    raise exception 'Only pharmacists and facility administrators can record % movements', p_type;
  end if;
  if not has_facility_role(array['hospital_admin','pharmacist','facility_staff']) then
    raise exception 'You do not have permission to record stock movements';
  end if;
  if p_quantity is null or p_quantity = 0 then raise exception 'Quantity must not be zero'; end if;
  if p_type <> 'adjustment' and p_quantity < 0 then raise exception 'Quantity must be positive'; end if;
  if p_type in ('adjustment','disposal') and v_reason is null then raise exception 'A reason is required for % movements', p_type; end if;

  v_change := case p_type when 'receipt' then p_quantity when 'adjustment' then p_quantity else -p_quantity end;
  v_new := b.quantity + v_change;
  if v_new < 0 then
    raise exception 'Insufficient stock: batch % has % units', b.batch_number, b.quantity;
  end if;

  if p_type = 'receipt' and b.status in ('recalled','disposed') then
    raise exception 'Cannot receive stock into a % batch', b.status;
  end if;

  if p_type = 'dispense' then
    if b.status in ('quarantined','recalled','damaged','disposed') then
      raise exception 'Cannot dispense from a % batch', b.status;
    end if;
    if b.expiry_date < current_date then raise exception 'Cannot dispense from an expired batch'; end if;
    -- FEFO: First Expiry, First Out
    select batch_number into v_fefo from medicine_batches
     where medicine_id = b.medicine_id and id <> b.id and status = 'active' and quantity > 0
       and expiry_date >= current_date and expiry_date < b.expiry_date
     order by expiry_date limit 1;
    if v_fefo is not null and v_reason is null then
      raise exception 'FEFO: batch % expires earlier. Provide a reason to dispense out of order.', v_fefo;
    end if;
  end if;

  v_committed := committed_batch_quantity(b.id);
  if v_change < 0 and v_new < v_committed then
    raise exception '% units of this batch are committed to redistribution. Withdraw or reduce the listing first.', v_committed;
  end if;

  update medicine_batches
     set quantity = v_new,
         status = case
           when p_type = 'disposal' and v_new = 0 then 'disposed'
           when v_new = 0 and status = 'active' then 'depleted'
           when v_new > 0 and status = 'depleted' then 'active'
           else status end
   where id = b.id;

  insert into inventory_transactions (facility_id, medicine_id, batch_id, tx_type, quantity_change, quantity_after, reason, performed_by)
  values (b.facility_id, b.medicine_id, b.id, p_type, v_change, v_new, v_reason, auth.uid());

  return jsonb_build_object('quantity_after', v_new, 'fefo_override', v_fefo is not null);
end $$;

-- Quarantine, recall, damage or release a batch, and record storage compliance.
create or replace function public.set_batch_status(
  p_batch_id uuid, p_status text, p_reason text default null, p_storage_compliant boolean default null
) returns void language plpgsql security definer set search_path = public as $$
declare b medicine_batches; r record;
begin
  select * into b from medicine_batches where id = p_batch_id for update;
  if not found or b.facility_id is distinct from current_facility_id() then raise exception 'Batch not found in your facility'; end if;
  if not has_facility_role(array['hospital_admin','pharmacist']) then
    raise exception 'Only pharmacists and facility administrators can change batch status';
  end if;
  if p_status not in ('active','quarantined','recalled','damaged') then raise exception 'Invalid batch status'; end if;
  if b.status in ('disposed') then raise exception 'Disposed batches cannot change status'; end if;
  if p_status <> 'active' and nullif(trim(p_reason), '') is null then raise exception 'A reason is required'; end if;

  update medicine_batches
     set status = case when p_status = 'active' and quantity = 0 then 'depleted' else p_status end,
         status_reason = nullif(trim(p_reason), ''),
         storage_compliant = coalesce(p_storage_compliant, storage_compliant)
   where id = b.id;

  -- An ineligible batch must leave the redistribution network immediately.
  if p_status <> 'active' or coalesce(p_storage_compliant, b.storage_compliant) = false then
    for r in
      select rr.* from redistribution_requests rr join surplus_listings l on l.id = rr.listing_id
      where l.batch_id = b.id and rr.status in ('pending','approved')
        and not exists (select 1 from transfer_records t where t.request_id = rr.id)
    loop
      update redistribution_requests set status = 'cancelled',
             review_notes = coalesce(review_notes || E'\n', '') || 'Cancelled automatically: source batch became ineligible.'
       where id = r.id;
      perform notify_facility(r.requesting_facility_id, array['hospital_admin','pharmacist'], 'request_decision', 'warning',
                              'Redistribution request cancelled',
                              'The source batch is no longer eligible for redistribution.', '/redistribution',
                              'redistribution_request', r.id, 'request-autocancel-' || r.id);
    end loop;
    update surplus_listings set status = 'withdrawn' where batch_id = b.id and status in ('open','reserved');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Redistribution network
-- ---------------------------------------------------------------------------
create or replace function public.assert_batch_eligible(b medicine_batches) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_days integer := b.expiry_date - current_date; v_med medicines;
begin
  select * into v_med from medicines where id = b.medicine_id;
  if b.status <> 'active' then raise exception 'Batch is not eligible: status is %', b.status; end if;
  if v_days < 0 then raise exception 'Batch is not eligible: it has expired'; end if;
  if v_days < 30 then raise exception 'Batch is not eligible: at least 30 days of shelf life are required (% remaining)', v_days; end if;
  if not b.storage_compliant then raise exception 'Batch is not eligible: storage conditions are not confirmed as compliant'; end if;
  if exists (
    select 1 from quality_reports q
    where q.status <> 'closed'
      and (q.batch_id = b.id
           or (q.batch_number is not null and lower(q.batch_number) = lower(b.batch_number)
               and lower(q.medicine_name) in (lower(v_med.name), lower(v_med.generic_name))))
  ) then
    raise exception 'Batch is not eligible: an open quality report exists for this batch';
  end if;
end $$;

create or replace function public.create_surplus_listing(p_batch_id uuid, p_quantity integer, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  b medicine_batches; m medicines; v_id uuid; v_days integer; v_avg numeric; v_earlier integer; v_capacity numeric; v_unused integer;
begin
  select * into b from medicine_batches where id = p_batch_id for update;
  if not found or b.facility_id is distinct from current_facility_id() then raise exception 'Batch not found in your facility'; end if;
  if not has_facility_role(array['hospital_admin','pharmacist']) then
    raise exception 'Only pharmacists and facility administrators can list surplus';
  end if;
  if not facility_is_verified(b.facility_id) then raise exception 'Your facility must be verified before listing surplus'; end if;
  perform assert_batch_eligible(b);
  if p_quantity is null or p_quantity <= 0 then raise exception 'Quantity must be positive'; end if;
  if p_quantity > b.quantity - committed_batch_quantity(b.id) then
    raise exception 'Only % uncommitted units are available in this batch', b.quantity - committed_batch_quantity(b.id);
  end if;

  select * into m from medicines where id = b.medicine_id;
  v_days := b.expiry_date - current_date;

  -- Projected unused stock (documented in docs/SUSTAINABILITY.md):
  -- average daily dispensing over 90 days * days to expiry, minus stock in batches that
  -- expire earlier (FEFO consumes those first).
  select coalesce(sum(-quantity_change), 0) / 90.0 into v_avg
    from inventory_transactions
   where medicine_id = b.medicine_id and tx_type = 'dispense' and created_at >= now() - interval '90 days';
  select coalesce(sum(quantity), 0) into v_earlier
    from medicine_batches
   where medicine_id = b.medicine_id and id <> b.id and status = 'active' and expiry_date >= current_date and expiry_date < b.expiry_date;
  v_capacity := greatest(0, v_avg * v_days - v_earlier);
  v_unused := greatest(0, b.quantity - floor(v_capacity))::integer;

  insert into surplus_listings (facility_id, batch_id, medicine_id, medicine_name, generic_name, category, dosage_form, strength,
                                batch_number, manufacturer, expiry_date, storage_requirements, requires_cold_chain,
                                quantity_listed, quantity_available, projected_unused_at_listing, notes, listed_by)
  values (b.facility_id, b.id, m.id, m.name, m.generic_name, m.category, m.dosage_form, m.strength, b.batch_number,
          coalesce(b.manufacturer, m.manufacturer), b.expiry_date, m.storage_requirements, m.requires_cold_chain,
          p_quantity, p_quantity, v_unused, nullif(trim(p_notes), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.withdraw_surplus_listing(p_listing_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare l surplus_listings; r record;
begin
  select * into l from surplus_listings where id = p_listing_id for update;
  if not found or l.facility_id is distinct from current_facility_id() then raise exception 'Listing not found in your facility'; end if;
  if not has_facility_role(array['hospital_admin','pharmacist']) then raise exception 'Permission denied'; end if;
  if l.status not in ('open','reserved') then raise exception 'Listing is already %', l.status; end if;

  for r in select * from redistribution_requests rr
           where rr.listing_id = l.id and rr.status in ('pending','approved')
             and not exists (select 1 from transfer_records t where t.request_id = rr.id)
  loop
    update redistribution_requests set status = 'cancelled',
           review_notes = coalesce(review_notes || E'\n', '') || 'Cancelled: listing withdrawn by supplying facility.'
     where id = r.id;
    perform notify_facility(r.requesting_facility_id, array['hospital_admin','pharmacist'], 'request_decision', 'warning',
                            'Redistribution request cancelled', 'The supplying facility withdrew the listing.', '/redistribution',
                            'redistribution_request', r.id, 'request-withdrawn-' || r.id);
  end loop;
  update surplus_listings set status = 'withdrawn' where id = l.id;
end $$;

create or replace function public.request_redistribution(p_listing_id uuid, p_quantity integer, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare l surplus_listings; v_fac uuid := current_facility_id(); v_id uuid;
begin
  if v_fac is null then raise exception 'You must belong to a facility'; end if;
  if not has_facility_role(array['hospital_admin','pharmacist']) then
    raise exception 'Only pharmacists and facility administrators can request medicines';
  end if;
  if not facility_is_verified(v_fac) then raise exception 'Your facility must be verified before requesting medicines'; end if;
  select * into l from surplus_listings where id = p_listing_id for update;
  if not found or l.status <> 'open' then raise exception 'Listing is not open'; end if;
  if l.facility_id = v_fac then raise exception 'You cannot request your own listing'; end if;
  if l.expiry_date - current_date < 30 then raise exception 'Listing no longer has enough remaining shelf life'; end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Quantity must be positive'; end if;
  if p_quantity > l.quantity_available then raise exception 'Only % units are available', l.quantity_available; end if;
  if char_length(coalesce(trim(p_reason), '')) < 10 then raise exception 'Please give a reason of at least 10 characters'; end if;

  insert into redistribution_requests (listing_id, requesting_facility_id, supplying_facility_id, quantity_requested, reason, requested_by)
  values (l.id, v_fac, l.facility_id, p_quantity, trim(p_reason), auth.uid())
  returning id into v_id;

  perform notify_facility(l.facility_id, array['hospital_admin','pharmacist'], 'redistribution_request', 'info',
                          'New redistribution request',
                          p_quantity || ' units of ' || l.medicine_name || ' (batch ' || l.batch_number || ') requested.',
                          '/redistribution', 'redistribution_request', v_id, 'request-new-' || v_id);
  return v_id;
end $$;

create or replace function public.review_redistribution_request(
  p_request_id uuid, p_approve boolean, p_quantity_approved integer default null,
  p_notes text default null, p_regulatory_confirmation boolean default false
) returns void language plpgsql security definer set search_path = public as $$
declare r redistribution_requests; l surplus_listings; b medicine_batches; v_qty integer;
begin
  select * into r from redistribution_requests where id = p_request_id for update;
  if not found or r.supplying_facility_id is distinct from current_facility_id() then raise exception 'Request not found'; end if;
  if not has_facility_role(array['hospital_admin','pharmacist']) then raise exception 'Permission denied'; end if;
  if r.status <> 'pending' then raise exception 'Request is already %', r.status; end if;

  if not p_approve then
    update redistribution_requests set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(),
           review_notes = nullif(trim(p_notes), '') where id = r.id;
  else
    if not coalesce(p_regulatory_confirmation, false) then
      raise exception 'Confirm that professional and regulatory approval for this transfer has been obtained';
    end if;
    if not facility_is_verified(r.requesting_facility_id) then raise exception 'Requesting facility is not verified'; end if;
    select * into l from surplus_listings where id = r.listing_id for update;
    if l.status <> 'open' then raise exception 'Listing is no longer open'; end if;
    select * into b from medicine_batches where id = l.batch_id;
    perform assert_batch_eligible(b);
    v_qty := coalesce(p_quantity_approved, r.quantity_requested);
    if v_qty <= 0 or v_qty > r.quantity_requested then raise exception 'Approved quantity must be between 1 and the requested quantity'; end if;
    if v_qty > l.quantity_available then raise exception 'Only % units remain on the listing', l.quantity_available; end if;

    update surplus_listings
       set quantity_available = quantity_available - v_qty,
           status = case when quantity_available - v_qty = 0 then 'reserved' else status end
     where id = l.id;
    update redistribution_requests
       set status = 'approved', quantity_approved = v_qty, regulatory_confirmation = true,
           reviewed_by = auth.uid(), reviewed_at = now(), review_notes = nullif(trim(p_notes), '')
     where id = r.id;
  end if;

  perform notify_facility(r.requesting_facility_id, array['hospital_admin','pharmacist'], 'request_decision',
                          case when p_approve then 'info' else 'warning' end,
                          'Redistribution request ' || case when p_approve then 'approved' else 'rejected' end,
                          nullif(trim(p_notes), ''), '/redistribution', 'redistribution_request', r.id,
                          'request-decision-' || r.id);
end $$;

create or replace function public.cancel_redistribution_request(p_request_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r redistribution_requests;
begin
  select * into r from redistribution_requests where id = p_request_id for update;
  if not found or r.requesting_facility_id is distinct from current_facility_id() then raise exception 'Request not found'; end if;
  if not has_facility_role(array['hospital_admin','pharmacist']) then raise exception 'Permission denied'; end if;
  if r.status not in ('pending','approved') or exists (select 1 from transfer_records where request_id = r.id) then
    raise exception 'This request can no longer be cancelled';
  end if;
  if r.status = 'approved' then
    update surplus_listings
       set quantity_available = quantity_available + r.quantity_approved,
           status = case when status = 'reserved' then 'open' else status end
     where id = r.listing_id and status in ('open','reserved');
  end if;
  update redistribution_requests set status = 'cancelled' where id = r.id;
  perform notify_facility(r.supplying_facility_id, array['hospital_admin','pharmacist'], 'request_decision', 'info',
                          'Redistribution request cancelled by requester', null, '/redistribution',
                          'redistribution_request', r.id, 'request-cancel-' || r.id);
end $$;

create or replace function public.dispatch_transfer(p_request_id uuid, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare r redistribution_requests; l surplus_listings; b medicine_batches; v_id uuid; v_new integer;
begin
  select * into r from redistribution_requests where id = p_request_id for update;
  if not found or r.supplying_facility_id is distinct from current_facility_id() then raise exception 'Request not found'; end if;
  if not has_facility_role(array['hospital_admin','pharmacist']) then raise exception 'Permission denied'; end if;
  if r.status <> 'approved' then raise exception 'Only approved requests can be dispatched'; end if;
  if exists (select 1 from transfer_records where request_id = r.id) then raise exception 'Already dispatched'; end if;

  select * into l from surplus_listings where id = r.listing_id for update;
  select * into b from medicine_batches where id = l.batch_id for update;
  perform assert_batch_eligible(b);
  if b.quantity < r.quantity_approved then raise exception 'Batch has only % units', b.quantity; end if;

  v_new := b.quantity - r.quantity_approved;
  update medicine_batches set quantity = v_new, status = case when v_new = 0 then 'depleted' else status end where id = b.id;

  insert into transfer_records (request_id, listing_id, from_facility_id, to_facility_id, source_batch_id,
                                medicine_name, batch_number, expiry_date, quantity, notes, dispatched_by)
  values (r.id, l.id, r.supplying_facility_id, r.requesting_facility_id, b.id, l.medicine_name, b.batch_number,
          b.expiry_date, r.quantity_approved, nullif(trim(p_notes), ''), auth.uid())
  returning id into v_id;

  insert into inventory_transactions (facility_id, medicine_id, batch_id, tx_type, quantity_change, quantity_after, reason, reference_id, performed_by)
  values (b.facility_id, b.medicine_id, b.id, 'transfer_out', -r.quantity_approved, v_new, 'Redistribution transfer dispatched', v_id, auth.uid());

  if l.quantity_available = 0 and not exists (
       select 1 from redistribution_requests x where x.listing_id = l.id and x.id <> r.id and x.status in ('pending','approved')
         and not exists (select 1 from transfer_records t where t.request_id = x.id)) then
    update surplus_listings set status = 'closed' where id = l.id;
  end if;

  perform notify_facility(r.requesting_facility_id, array['hospital_admin','pharmacist'], 'transfer', 'info',
                          'Transfer dispatched', r.quantity_approved || ' units of ' || l.medicine_name || ' are in transit.',
                          '/redistribution', 'transfer', v_id, 'transfer-dispatched-' || v_id);
  return v_id;
end $$;

create or replace function public.receive_transfer(p_transfer_id uuid, p_condition text, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t transfer_records; src_batch medicine_batches; src_med medicines; v_med uuid; v_batch medicine_batches; v_batch_id uuid; v_new integer;
begin
  select * into t from transfer_records where id = p_transfer_id for update;
  if not found or t.to_facility_id is distinct from current_facility_id() then raise exception 'Transfer not found'; end if;
  if not has_facility_role(array['hospital_admin','pharmacist']) then raise exception 'Permission denied'; end if;
  if t.status <> 'in_transit' then raise exception 'Transfer is already %', t.status; end if;
  if p_condition not in ('good','damaged') then raise exception 'Condition must be good or damaged'; end if;

  select * into src_batch from medicine_batches where id = t.source_batch_id;
  select * into src_med from medicines where id = src_batch.medicine_id;

  select id into v_med from medicines
   where facility_id = t.to_facility_id and name = src_med.name and strength = src_med.strength and dosage_form = src_med.dosage_form;
  if v_med is null then
    insert into medicines (facility_id, name, generic_name, brand_name, category, dosage_form, strength, manufacturer,
                           unit, storage_requirements, requires_cold_chain, min_stock_threshold, created_by)
    values (t.to_facility_id, src_med.name, src_med.generic_name, src_med.brand_name, src_med.category, src_med.dosage_form,
            src_med.strength, src_med.manufacturer, src_med.unit, src_med.storage_requirements, src_med.requires_cold_chain, 0, auth.uid())
    returning id into v_med;
  end if;

  select * into v_batch from medicine_batches where medicine_id = v_med and batch_number = src_batch.batch_number for update;
  if found then
    v_new := v_batch.quantity + t.quantity;
    update medicine_batches
       set quantity = v_new,
           status = case when p_condition = 'damaged' then 'damaged' when status = 'depleted' then 'active' else status end,
           status_reason = case when p_condition = 'damaged' then 'Received damaged via transfer' else status_reason end
     where id = v_batch.id;
    v_batch_id := v_batch.id;
  else
    v_new := t.quantity;
    insert into medicine_batches (medicine_id, facility_id, batch_number, supplier, manufacturer, quantity, manufacturing_date,
                                  expiry_date, status, status_reason, storage_compliant, received_via_transfer_id, created_by)
    values (v_med, t.to_facility_id, src_batch.batch_number, 'Redistribution network', src_batch.manufacturer, t.quantity,
            src_batch.manufacturing_date, src_batch.expiry_date,
            case when p_condition = 'damaged' then 'damaged' else 'active' end,
            case when p_condition = 'damaged' then 'Received damaged via transfer' end,
            p_condition = 'good', t.id, auth.uid())
    returning id into v_batch_id;
  end if;

  insert into inventory_transactions (facility_id, medicine_id, batch_id, tx_type, quantity_change, quantity_after, reason, reference_id, performed_by)
  values (t.to_facility_id, v_med, v_batch_id, 'transfer_in', t.quantity, v_new, 'Redistribution transfer received (' || p_condition || ')', t.id, auth.uid());

  update transfer_records
     set status = 'received', destination_batch_id = v_batch_id, condition_on_arrival = p_condition,
         received_by = auth.uid(), received_at = now(),
         notes = coalesce(notes || E'\n', '') || coalesce(nullif(trim(p_notes), ''), '')
   where id = t.id;
  update redistribution_requests set status = 'fulfilled' where id = t.request_id;

  perform notify_facility(t.from_facility_id, array['hospital_admin','pharmacist'], 'transfer',
                          case when p_condition = 'damaged' then 'warning' else 'info' end,
                          'Transfer received (' || p_condition || ')', t.quantity || ' units of ' || t.medicine_name || ' received.',
                          '/redistribution', 'transfer', t.id, 'transfer-received-' || t.id);
  return v_batch_id;
end $$;

-- ---------------------------------------------------------------------------
-- Scheduled checks: expiry bands and low stock
-- ---------------------------------------------------------------------------
-- Called by the app for the user's facility after sign-in, and optionally by pg_cron
-- for every facility (see supabase/optional/cron.sql).
create or replace function public.refresh_alerts(p_facility uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare b record; m record; v_days integer; v_band text; v_count integer := 0;
begin
  if auth.uid() is not null then
    p_facility := current_facility_id();
    if p_facility is null then return 0; end if;
  end if;

  for b in
    select mb.*, md.name as med_name from medicine_batches mb join medicines md on md.id = mb.medicine_id
    where (p_facility is null or mb.facility_id = p_facility) and mb.quantity > 0 and mb.status not in ('depleted','disposed')
  loop
    v_days := b.expiry_date - current_date;
    v_band := case when v_days < 0 then 'expired' when v_days <= 7 then '7d' when v_days <= 30 then '30d'
                   when v_days <= 60 then '60d' when v_days <= 90 then '90d' end;
    continue when v_band is null;
    insert into expiry_alerts (facility_id, batch_id, band, days_to_expiry, quantity)
    values (b.facility_id, b.id, v_band, v_days, b.quantity)
    on conflict (batch_id, band) do update set days_to_expiry = excluded.days_to_expiry, quantity = excluded.quantity, resolved_at = null;
    v_count := v_count + 1;
    if v_band in ('expired','7d','30d') then
      perform notify_facility(b.facility_id, null, case when v_band = 'expired' then 'expired' else 'expiry' end,
                              case when v_band = '30d' then 'warning' else 'critical' end,
                              case when v_band = 'expired' then b.med_name || ' batch ' || b.batch_number || ' has expired'
                                   else b.med_name || ' batch ' || b.batch_number || ' expires in ' || v_days || ' days' end,
                              b.quantity || ' units affected. Review using FEFO or quarantine for disposal.',
                              '/inventory/' || b.medicine_id, 'batch', b.id, 'expiry-' || b.id || '-' || v_band);
    end if;
  end loop;

  update expiry_alerts ea set resolved_at = now()
    from medicine_batches mb
   where mb.id = ea.batch_id and ea.resolved_at is null
     and (mb.quantity = 0 or mb.status in ('depleted','disposed'))
     and (p_facility is null or ea.facility_id = p_facility);

  for m in
    select md.id, md.facility_id, md.name, md.min_stock_threshold,
           coalesce(sum(mb.quantity) filter (where mb.status = 'active' and mb.expiry_date >= current_date), 0) as usable
    from medicines md left join medicine_batches mb on mb.medicine_id = md.id
    where not md.archived and md.min_stock_threshold > 0 and (p_facility is null or md.facility_id = p_facility)
    group by md.id
    having coalesce(sum(mb.quantity) filter (where mb.status = 'active' and mb.expiry_date >= current_date), 0) < md.min_stock_threshold
  loop
    perform notify_facility(m.facility_id, null, 'low_stock', 'warning', m.name || ' is below minimum stock',
                            m.usable || ' usable units on hand; threshold is ' || m.min_stock_threshold || '.',
                            '/inventory/' || m.id, 'medicine', m.id, 'low-stock-' || m.id || '-' || to_char(current_date, 'IYYY-IW'));
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Forecasts with a projected shortfall raise a weekly shortage notification.
create or replace function public.forecast_shortage_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if new.status <> 'insufficient_data' and new.horizon_days = 30 and coalesce(new.projected_shortfall, 0) > 0 then
    select name into v_name from medicines where id = new.medicine_id;
    perform notify_facility(new.facility_id, array['hospital_admin','pharmacist'], 'shortage', 'warning',
                            'Predicted shortage: ' || v_name,
                            'Forecast 30-day demand exceeds usable stock by about ' || round(new.projected_shortfall) || ' units.',
                            '/forecasting', 'medicine', new.medicine_id,
                            'shortage-' || new.medicine_id || '-' || to_char(current_date, 'IYYY-IW'));
  end if;
  return new;
end $$;

create trigger forecast_records_notify after insert on public.forecast_records
  for each row execute function public.forecast_shortage_notify();

create or replace function public.set_forecast_author() returns trigger
language plpgsql as $$
begin
  new.generated_by := auth.uid();
  return new;
end $$;

create trigger forecast_records_author before insert on public.forecast_records
  for each row execute function public.set_forecast_author();

-- ---------------------------------------------------------------------------
-- Quality, ADR and maternal medication reviews
-- ---------------------------------------------------------------------------
create or replace function public.prepare_report_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.reported_by := auth.uid();
  new.status := 'submitted';
  new.nafdac_escalated := false;
  new.escalated_at := null;
  return new;
end $$;

create trigger quality_reports_prepare before insert on public.quality_reports
  for each row execute function public.prepare_report_insert();
create trigger adr_reports_prepare before insert on public.adr_reports
  for each row execute function public.prepare_report_insert();

create or replace function public.notify_report_submitted() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_kind text := case when tg_table_name = 'adr_reports' then 'adr_report' else 'quality_report' end;
begin
  perform notify_role(array['platform_admin','clinical_reviewer'], v_kind, 'warning',
                      'New ' || case when v_kind = 'adr_report' then 'adverse drug reaction' else 'medicine quality' end || ' report ' || new.report_number,
                      new.medicine_name || coalesce(' — batch ' || new.batch_number, ''), '/quality',
                      v_kind, new.id, 'report-new-' || new.id);
  return new;
end $$;

create trigger quality_reports_notify after insert on public.quality_reports
  for each row execute function public.notify_report_submitted();
create trigger adr_reports_notify after insert on public.adr_reports
  for each row execute function public.notify_report_submitted();

create or replace function public.update_report_status(
  p_kind text, p_report_id uuid, p_status text, p_note text, p_escalate_nafdac boolean default false
) returns void language plpgsql security definer set search_path = public as $$
declare v_old text; v_fac uuid; v_number text;
begin
  if not is_reviewer() then raise exception 'Only clinical reviewers and platform administrators can review reports'; end if;
  if p_status not in ('submitted','under_review','info_required','escalated','closed') then raise exception 'Invalid status'; end if;
  if char_length(coalesce(trim(p_note), '')) < 2 then raise exception 'A review note is required'; end if;

  if p_kind = 'quality' then
    select status, facility_id, report_number into v_old, v_fac, v_number from quality_reports where id = p_report_id for update;
    if not found then raise exception 'Report not found'; end if;
    update quality_reports
       set status = p_status,
           nafdac_escalated = nafdac_escalated or coalesce(p_escalate_nafdac, false),
           escalated_at = case when coalesce(p_escalate_nafdac, false) and not nafdac_escalated then now() else escalated_at end
     where id = p_report_id;
  elsif p_kind = 'adr' then
    select status, facility_id, report_number into v_old, v_fac, v_number from adr_reports where id = p_report_id for update;
    if not found then raise exception 'Report not found'; end if;
    update adr_reports
       set status = p_status,
           nafdac_escalated = nafdac_escalated or coalesce(p_escalate_nafdac, false),
           escalated_at = case when coalesce(p_escalate_nafdac, false) and not nafdac_escalated then now() else escalated_at end
     where id = p_report_id;
  else
    raise exception 'Unknown report kind';
  end if;

  insert into report_followups (report_kind, report_id, facility_id, author_id, note, status_from, status_to)
  values (p_kind, p_report_id, v_fac, auth.uid(), trim(p_note), v_old, p_status);

  perform notify_facility(v_fac, null, case when p_kind = 'adr' then 'adr_report' else 'quality_report' end,
                          case when p_status = 'info_required' then 'warning' else 'info' end,
                          'Report ' || v_number || ' is now ' || replace(p_status, '_', ' '), trim(p_note), '/quality',
                          p_kind || '_report', p_report_id, 'report-status-' || p_report_id || '-' || p_status || '-' || extract(epoch from now())::bigint);
end $$;

create or replace function public.add_report_followup(p_kind text, p_report_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_fac uuid;
begin
  if p_kind = 'quality' then select facility_id into v_fac from quality_reports where id = p_report_id;
  elsif p_kind = 'adr' then select facility_id into v_fac from adr_reports where id = p_report_id;
  else raise exception 'Unknown report kind'; end if;
  if v_fac is null then raise exception 'Report not found'; end if;
  if not (is_reviewer() or v_fac = current_facility_id()) then raise exception 'Permission denied'; end if;
  if char_length(coalesce(trim(p_note), '')) < 2 then raise exception 'Note is required'; end if;

  insert into report_followups (report_kind, report_id, facility_id, author_id, note)
  values (p_kind, p_report_id, v_fac, auth.uid(), trim(p_note));
end $$;

-- Flags are computed on the server from reviewed reference data, never from client input.
create or replace function public.prepare_medication_review() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_names text[]; v_interactions jsonb; v_missing jsonb;
begin
  select array_agg(distinct lower(trim(n))) into v_names from unnest(new.medicine_names) n where trim(n) <> '';
  if v_names is null then raise exception 'At least one medicine is required'; end if;
  new.medicine_names := v_names;

  select coalesce(jsonb_agg(jsonb_build_object('type', 'interaction', 'drugs', jsonb_build_array(f.drug_a, f.drug_b),
                                               'concern', f.concern, 'source', f.source_title, 'source_url', f.source_url)), '[]'::jsonb)
    into v_interactions
    from medication_interaction_flags f
   where f.review_status <> 'retired' and f.drug_a = any (v_names) and f.drug_b = any (v_names);

  select coalesce(jsonb_agg(jsonb_build_object('type', 'no_approved_reference', 'drug', n)), '[]'::jsonb)
    into v_missing
    from unnest(v_names) n
   where not exists (select 1 from maternal_safety_references r where lower(r.generic_name) = n and r.review_status = 'approved');

  new.flags := v_interactions || v_missing;
  if jsonb_array_length(v_interactions) > 0 then new.priority := 'urgent'; end if;
  new.status := 'submitted';
  new.created_by := auth.uid();
  new.reviewer_id := null; new.reviewer_notes := null; new.reviewed_at := null;
  return new;
end $$;

create trigger medication_reviews_prepare before insert on public.medication_reviews
  for each row execute function public.prepare_medication_review();

create or replace function public.notify_medication_review() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform notify_role(array['clinical_reviewer','platform_admin'], 'maternal_review',
                      case when new.priority = 'urgent' then 'critical' else 'info' end,
                      'Maternal medication review requested (' || new.priority || ')',
                      array_to_string(new.medicine_names, ', '), '/maternal-safety', 'medication_review', new.id,
                      'review-new-' || new.id);
  return new;
end $$;

create trigger medication_reviews_notify after insert on public.medication_reviews
  for each row execute function public.notify_medication_review();

create or replace function public.review_medication_record(p_review_id uuid, p_status text, p_notes text)
returns void language plpgsql security definer set search_path = public as $$
declare v medication_reviews;
begin
  if not is_reviewer() then raise exception 'Only clinical reviewers can review medication records'; end if;
  if p_status not in ('under_review','info_required','completed') then raise exception 'Invalid status'; end if;
  if char_length(coalesce(trim(p_notes), '')) < 2 then raise exception 'Reviewer notes are required'; end if;
  select * into v from medication_reviews where id = p_review_id for update;
  if not found then raise exception 'Review not found'; end if;
  update medication_reviews set status = p_status, reviewer_id = auth.uid(), reviewer_notes = trim(p_notes), reviewed_at = now()
   where id = v.id;
  perform notify_facility(v.facility_id, null, 'maternal_review', 'info',
                          'Medication review ' || replace(p_status, '_', ' '), left(trim(p_notes), 200), '/maternal-safety',
                          'medication_review', v.id, 'review-status-' || v.id || '-' || p_status);
end $$;

-- ---------------------------------------------------------------------------
-- Aggregate statistics safe to show to any signed-in user
-- ---------------------------------------------------------------------------
create or replace function public.platform_stats() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'facilities_total', (select count(*) from facilities),
    'facilities_verified', (select count(*) from facilities where verification_status = 'verified'),
    'open_listings', (select count(*) from surplus_listings where status = 'open'),
    'units_redistributed', (select coalesce(sum(quantity), 0) from transfer_records where status = 'received')
  )
$$;
