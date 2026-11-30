-- ReMedi Health — Row Level Security and privileges
--
-- Principles
--  * Anonymous users get nothing.
--  * A facility's inventory, transactions, forecasts and reports are visible only to
--    active members of that facility (plus platform reviewers where stated).
--  * Stock quantities, listings, requests, transfers and report statuses change only
--    through SECURITY DEFINER functions (see 20261128000200_functions.sql).

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
-- Supabase's default privileges grant ALL (including TRUNCATE, which bypasses RLS) on tables and
-- EXECUTE on functions to anon and authenticated. Start from nothing and grant explicitly.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

-- Objects created later must not silently inherit broad grants either.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

grant select on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

-- Direct writes allowed only where listed below (RLS still applies).

grant update (full_name, professional_reg_number) on public.profiles to authenticated;
grant update (name, lga, address, license_number, contact_email, contact_phone) on public.facilities to authenticated;
grant insert, delete on public.medicines to authenticated;
grant update (name, generic_name, brand_name, category, dosage_form, strength, manufacturer, unit,
              storage_requirements, requires_cold_chain, min_stock_threshold, archived) on public.medicines to authenticated;
grant update (batch_number, supplier, manufacturer, manufacturing_date, expiry_date) on public.medicine_batches to authenticated;
grant insert on public.forecast_records to authenticated;
grant insert, update on public.maternal_safety_references to authenticated;
grant insert, update on public.medication_interaction_flags to authenticated;
grant insert on public.medication_reviews to authenticated;
grant insert on public.quality_reports to authenticated;
grant insert on public.adr_reports to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant delete on public.notifications to authenticated;

-- RPCs callable by signed-in users. Internal helpers (notify_*, audit) stay private.
grant execute on function
  public.current_profile_role(), public.current_facility_id(), public.is_platform_admin(), public.is_reviewer(),
  public.has_facility_role(text[]), public.facility_is_verified(uuid),
  public.register_facility(text, text, text, text, text, text, text, text),
  public.request_membership(text, text), public.decide_membership(uuid, boolean),
  public.set_facility_verification(uuid, text, text),
  public.add_medicine_batch(uuid, text, integer, date, date, text, text, boolean),
  public.record_stock_movement(uuid, text, integer, text),
  public.set_batch_status(uuid, text, text, boolean),
  public.create_surplus_listing(uuid, integer, text), public.withdraw_surplus_listing(uuid),
  public.request_redistribution(uuid, integer, text),
  public.review_redistribution_request(uuid, boolean, integer, text, boolean),
  public.cancel_redistribution_request(uuid), public.dispatch_transfer(uuid, text),
  public.receive_transfer(uuid, text, text), public.refresh_alerts(uuid),
  public.update_report_status(text, uuid, text, text, boolean), public.add_report_followup(text, uuid, text),
  public.review_medication_record(uuid, text, text), public.platform_stats()
to authenticated;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['facilities','profiles','facility_memberships','medicines','medicine_batches',
                           'inventory_transactions','expiry_alerts','forecast_records','surplus_listings',
                           'redistribution_requests','transfer_records','maternal_safety_references',
                           'medication_interaction_flags','medication_reviews','quality_reports','adr_reports',
                           'report_followups','notifications','audit_logs']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Facilities and people
-- ---------------------------------------------------------------------------
create policy facilities_select on public.facilities for select to authenticated
  using (verification_status = 'verified' or id = current_facility_id() or created_by = auth.uid()
         or is_platform_admin()
         or exists (select 1 from facility_memberships m where m.facility_id = facilities.id and m.user_id = auth.uid()));

create policy facilities_update on public.facilities for update to authenticated
  using (is_platform_admin() or (id = current_facility_id() and has_facility_role(array['hospital_admin'])))
  with check (is_platform_admin() or (id = current_facility_id() and has_facility_role(array['hospital_admin'])));

create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or is_platform_admin()
         or (facility_id is not null and facility_id = current_facility_id())
         or exists (select 1 from facility_memberships m
                    where m.user_id = profiles.id and m.facility_id = current_facility_id()
                      and has_facility_role(array['hospital_admin'])));

create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy memberships_select on public.facility_memberships for select to authenticated
  using (user_id = auth.uid() or is_platform_admin()
         or (facility_id = current_facility_id() and has_facility_role(array['hospital_admin'])));

-- ---------------------------------------------------------------------------
-- Inventory (facility-private)
-- ---------------------------------------------------------------------------
create policy medicines_select on public.medicines for select to authenticated
  using (facility_id = current_facility_id());
create policy medicines_insert on public.medicines for insert to authenticated
  with check (facility_id = current_facility_id() and has_facility_role(array['hospital_admin','pharmacist']));
create policy medicines_update on public.medicines for update to authenticated
  using (facility_id = current_facility_id() and has_facility_role(array['hospital_admin','pharmacist']))
  with check (facility_id = current_facility_id());
create policy medicines_delete on public.medicines for delete to authenticated
  using (facility_id = current_facility_id() and has_facility_role(array['hospital_admin']));

create policy batches_select on public.medicine_batches for select to authenticated
  using (facility_id = current_facility_id());
create policy batches_update on public.medicine_batches for update to authenticated
  using (facility_id = current_facility_id() and has_facility_role(array['hospital_admin','pharmacist']))
  with check (facility_id = current_facility_id());

create policy transactions_select on public.inventory_transactions for select to authenticated
  using (facility_id = current_facility_id());

create policy expiry_alerts_select on public.expiry_alerts for select to authenticated
  using (facility_id = current_facility_id());

create policy forecasts_select on public.forecast_records for select to authenticated
  using (facility_id = current_facility_id());
create policy forecasts_insert on public.forecast_records for insert to authenticated
  with check (facility_id = current_facility_id() and has_facility_role(array['hospital_admin','pharmacist'])
              and exists (select 1 from medicines m where m.id = medicine_id and m.facility_id = current_facility_id()));

-- ---------------------------------------------------------------------------
-- Redistribution network
-- ---------------------------------------------------------------------------
-- Open listings are discoverable by members of verified facilities. Facility contact
-- details are exposed through the facilities policy only for verified facilities.
create policy listings_select on public.surplus_listings for select to authenticated
  using (facility_id = current_facility_id()
         or is_platform_admin()
         or (status in ('open','reserved') and facility_is_verified(current_facility_id())));

create policy requests_select on public.redistribution_requests for select to authenticated
  using (requesting_facility_id = current_facility_id() or supplying_facility_id = current_facility_id() or is_platform_admin());

create policy transfers_select on public.transfer_records for select to authenticated
  using (from_facility_id = current_facility_id() or to_facility_id = current_facility_id() or is_platform_admin());

-- ---------------------------------------------------------------------------
-- Maternal medication safety
-- ---------------------------------------------------------------------------
create policy references_select on public.maternal_safety_references for select to authenticated using (true);
create policy references_insert on public.maternal_safety_references for insert to authenticated with check (is_reviewer());
create policy references_update on public.maternal_safety_references for update to authenticated
  using (is_reviewer()) with check (is_reviewer());

create policy interactions_select on public.medication_interaction_flags for select to authenticated using (true);
create policy interactions_insert on public.medication_interaction_flags for insert to authenticated with check (is_reviewer());
create policy interactions_update on public.medication_interaction_flags for update to authenticated
  using (is_reviewer()) with check (is_reviewer());

create policy reviews_select on public.medication_reviews for select to authenticated
  using (facility_id = current_facility_id() or is_reviewer());
create policy reviews_insert on public.medication_reviews for insert to authenticated
  with check (facility_id = current_facility_id());

-- ---------------------------------------------------------------------------
-- Quality and ADR reporting
-- ---------------------------------------------------------------------------
create policy quality_select on public.quality_reports for select to authenticated
  using (facility_id = current_facility_id() or is_reviewer());
create policy quality_insert on public.quality_reports for insert to authenticated
  with check (facility_id = current_facility_id());

create policy adr_select on public.adr_reports for select to authenticated
  using (facility_id = current_facility_id() or is_reviewer());
create policy adr_insert on public.adr_reports for insert to authenticated
  with check (facility_id = current_facility_id());

create policy followups_select on public.report_followups for select to authenticated
  using (facility_id = current_facility_id() or is_reviewer());

-- ---------------------------------------------------------------------------
-- Notifications and audit
-- ---------------------------------------------------------------------------
create policy notifications_select on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notifications_delete on public.notifications for delete to authenticated using (user_id = auth.uid());

create policy audit_select on public.audit_logs for select to authenticated
  using (is_platform_admin() or (facility_id = current_facility_id() and has_facility_role(array['hospital_admin'])));
