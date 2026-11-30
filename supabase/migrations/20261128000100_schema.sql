-- ReMedi Health — core schema
-- Text columns with CHECK constraints are used instead of Postgres enums so that
-- values can be extended with a simple migration.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Facilities, users and memberships
-- ---------------------------------------------------------------------------
create table public.facilities (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique check (code ~ '^[A-Z0-9-]{4,24}$'),
  name                text not null check (char_length(name) between 3 and 160),
  facility_type       text not null check (facility_type in ('hospital','pharmacy','primary_health_centre','clinic')),
  state               text not null check (char_length(state) between 2 and 60),
  lga                 text,
  address             text,
  license_number      text,
  contact_email       text,
  contact_phone       text,
  verification_status text not null default 'pending'
                      check (verification_status in ('pending','verified','rejected','suspended')),
  verification_note   text,
  verified_at         timestamptz,
  verified_by         uuid references auth.users(id) on delete set null,
  is_demo             boolean not null default false,
  created_by          uuid references auth.users(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table public.profiles (
  id                       uuid primary key references auth.users(id) on delete cascade,
  full_name                text not null check (char_length(full_name) between 2 and 120),
  email                    text,
  role                     text not null default 'facility_staff'
                           check (role in ('platform_admin','hospital_admin','pharmacist','facility_staff','clinical_reviewer')),
  facility_id              uuid references public.facilities(id) on delete set null,
  professional_reg_number  text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create table public.facility_memberships (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  facility_id  uuid not null references public.facilities(id) on delete cascade,
  role         text not null check (role in ('hospital_admin','pharmacist','facility_staff','clinical_reviewer')),
  status       text not null default 'pending' check (status in ('pending','active','revoked')),
  approved_by  uuid references auth.users(id) on delete set null,
  approved_at  timestamptz,
  created_at   timestamptz not null default now(),
  unique (user_id, facility_id)
);

-- ---------------------------------------------------------------------------
-- Inventory
-- ---------------------------------------------------------------------------
create table public.medicines (
  id                    uuid primary key default gen_random_uuid(),
  facility_id           uuid not null references public.facilities(id) on delete cascade,
  name                  text not null check (char_length(name) between 2 and 160),
  generic_name          text not null check (char_length(generic_name) between 2 and 160),
  brand_name            text,
  category              text not null,
  dosage_form           text not null,
  strength              text not null,
  manufacturer          text,
  unit                  text not null default 'units',
  storage_requirements  text not null default 'Store below 30°C in a dry place',
  requires_cold_chain   boolean not null default false,
  min_stock_threshold   integer not null default 0 check (min_stock_threshold >= 0),
  archived              boolean not null default false,
  created_by            uuid references auth.users(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (facility_id, name, strength, dosage_form)
);

create table public.medicine_batches (
  id                        uuid primary key default gen_random_uuid(),
  medicine_id               uuid not null references public.medicines(id) on delete cascade,
  facility_id               uuid not null references public.facilities(id) on delete cascade,
  batch_number              text not null check (char_length(batch_number) between 1 and 60),
  supplier                  text,
  manufacturer              text,
  quantity                  integer not null default 0 check (quantity >= 0),
  manufacturing_date        date,
  expiry_date               date not null,
  status                    text not null default 'active'
                            check (status in ('active','quarantined','recalled','damaged','depleted','disposed')),
  storage_compliant         boolean not null default true,
  status_reason             text,
  received_via_transfer_id  uuid,
  created_by                uuid references auth.users(id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (medicine_id, batch_number),
  check (manufacturing_date is null or manufacturing_date < expiry_date)
);

-- Transactions are append-only. Batches with history cannot be deleted (RESTRICT).
create table public.inventory_transactions (
  id               uuid primary key default gen_random_uuid(),
  facility_id      uuid not null references public.facilities(id) on delete cascade,
  medicine_id      uuid not null references public.medicines(id) on delete restrict,
  batch_id         uuid not null references public.medicine_batches(id) on delete restrict,
  tx_type          text not null check (tx_type in ('receipt','dispense','adjustment','transfer_out','transfer_in','disposal')),
  quantity_change  integer not null check (quantity_change <> 0),
  quantity_after   integer not null check (quantity_after >= 0),
  reason           text,
  reference_id     uuid,
  performed_by     uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now()
);

create table public.expiry_alerts (
  id              uuid primary key default gen_random_uuid(),
  facility_id     uuid not null references public.facilities(id) on delete cascade,
  batch_id        uuid not null references public.medicine_batches(id) on delete cascade,
  band            text not null check (band in ('expired','7d','30d','60d','90d')),
  days_to_expiry  integer not null,
  quantity        integer not null,
  created_at      timestamptz not null default now(),
  resolved_at     timestamptz,
  unique (batch_id, band)
);

create table public.forecast_records (
  id                  uuid primary key default gen_random_uuid(),
  facility_id         uuid not null references public.facilities(id) on delete cascade,
  medicine_id         uuid not null references public.medicines(id) on delete cascade,
  horizon_days        integer not null check (horizon_days in (7,30,90)),
  method              text not null,
  engine              text not null check (engine in ('browser','python-service','database')),
  predicted_quantity  numeric(12,2),
  lower_bound         numeric(12,2),
  upper_bound         numeric(12,2),
  history_days        integer not null,
  status              text not null check (status in ('ok','preliminary','insufficient_data')),
  stock_on_hand       integer not null,
  projected_shortfall numeric(12,2),
  generated_by        uuid references auth.users(id) on delete set null,
  generated_at        timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Redistribution network
-- ---------------------------------------------------------------------------
-- Listings snapshot the product details so that other facilities can discover
-- surplus without being granted read access to the source facility's inventory.
create table public.surplus_listings (
  id                          uuid primary key default gen_random_uuid(),
  facility_id                 uuid not null references public.facilities(id) on delete cascade,
  batch_id                    uuid not null references public.medicine_batches(id) on delete restrict,
  medicine_id                 uuid not null references public.medicines(id) on delete restrict,
  medicine_name               text not null,
  generic_name                text not null,
  category                    text not null,
  dosage_form                 text not null,
  strength                    text not null,
  batch_number                text not null,
  manufacturer                text,
  expiry_date                 date not null,
  storage_requirements        text not null,
  requires_cold_chain         boolean not null default false,
  quantity_listed             integer not null check (quantity_listed > 0),
  quantity_available          integer not null check (quantity_available >= 0),
  projected_unused_at_listing integer,
  notes                       text,
  status                      text not null default 'open' check (status in ('open','reserved','closed','withdrawn')),
  listed_by                   uuid references auth.users(id) on delete set null,
  listed_at                   timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  check (quantity_available <= quantity_listed)
);

create table public.redistribution_requests (
  id                       uuid primary key default gen_random_uuid(),
  listing_id               uuid not null references public.surplus_listings(id) on delete restrict,
  requesting_facility_id   uuid not null references public.facilities(id) on delete cascade,
  supplying_facility_id    uuid not null references public.facilities(id) on delete cascade,
  quantity_requested       integer not null check (quantity_requested > 0),
  quantity_approved        integer check (quantity_approved is null or quantity_approved > 0),
  reason                   text not null check (char_length(reason) between 10 and 1000),
  status                   text not null default 'pending' check (status in ('pending','approved','rejected','cancelled','fulfilled')),
  regulatory_confirmation  boolean not null default false,
  requested_by             uuid references auth.users(id) on delete set null,
  reviewed_by              uuid references auth.users(id) on delete set null,
  reviewed_at              timestamptz,
  review_notes             text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  check (requesting_facility_id <> supplying_facility_id)
);

create table public.transfer_records (
  id                    uuid primary key default gen_random_uuid(),
  request_id            uuid not null unique references public.redistribution_requests(id) on delete restrict,
  listing_id            uuid not null references public.surplus_listings(id) on delete restrict,
  from_facility_id      uuid not null references public.facilities(id) on delete cascade,
  to_facility_id        uuid not null references public.facilities(id) on delete cascade,
  source_batch_id       uuid not null references public.medicine_batches(id) on delete restrict,
  destination_batch_id  uuid references public.medicine_batches(id) on delete restrict,
  medicine_name         text not null,
  batch_number          text not null,
  expiry_date           date not null,
  quantity              integer not null check (quantity > 0),
  status                text not null default 'in_transit' check (status in ('in_transit','received','cancelled')),
  condition_on_arrival  text check (condition_on_arrival in ('good','damaged')),
  notes                 text,
  dispatched_by         uuid references auth.users(id) on delete set null,
  dispatched_at         timestamptz not null default now(),
  received_by           uuid references auth.users(id) on delete set null,
  received_at           timestamptz
);

alter table public.medicine_batches
  add constraint medicine_batches_transfer_fk
  foreign key (received_via_transfer_id) references public.transfer_records(id) on delete set null;

-- ---------------------------------------------------------------------------
-- Maternal medication safety
-- ---------------------------------------------------------------------------
create table public.maternal_safety_references (
  id                        uuid primary key default gen_random_uuid(),
  generic_name              text not null unique,
  drug_class                text,
  summary                   text not null,
  pregnancy_considerations  text,
  lactation_considerations  text,
  evidence_status           text not null default 'unverified'
                            check (evidence_status in ('established','limited','insufficient','unverified')),
  source_title              text,
  source_publisher          text,
  source_url                text check (source_url is null or source_url ~ '^https://'),
  last_reviewed_at          date,
  review_status             text not null default 'draft' check (review_status in ('draft','under_review','approved','retired')),
  reviewed_by               uuid references auth.users(id) on delete set null,
  is_demo                   boolean not null default false,
  created_by                uuid references auth.users(id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);

create table public.medication_interaction_flags (
  id            uuid primary key default gen_random_uuid(),
  drug_a        text not null,
  drug_b        text not null,
  concern       text not null,
  source_title  text,
  source_url    text check (source_url is null or source_url ~ '^https://'),
  review_status text not null default 'draft' check (review_status in ('draft','under_review','approved','retired')),
  created_at    timestamptz not null default now(),
  check (drug_a < drug_b),
  unique (drug_a, drug_b)
);

-- Deliberately contains no patient identifiers.
create table public.medication_reviews (
  id              uuid primary key default gen_random_uuid(),
  facility_id     uuid not null references public.facilities(id) on delete cascade,
  medicine_names  text[] not null check (cardinality(medicine_names) between 1 and 10),
  pregnancy_stage text not null default 'unknown'
                  check (pregnancy_stage in ('first_trimester','second_trimester','third_trimester','postpartum','unknown')),
  lactating       boolean not null default false,
  concern         text not null check (char_length(concern) between 10 and 2000),
  flags           jsonb not null default '[]'::jsonb,
  priority        text not null default 'routine' check (priority in ('routine','urgent')),
  status          text not null default 'submitted' check (status in ('submitted','under_review','info_required','completed')),
  reviewer_id     uuid references auth.users(id) on delete set null,
  reviewer_notes  text,
  reviewed_at     timestamptz,
  created_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Quality and pharmacovigilance
-- ---------------------------------------------------------------------------
create sequence public.quality_report_seq;
create sequence public.adr_report_seq;

create table public.quality_reports (
  id                uuid primary key default gen_random_uuid(),
  report_number     text not null unique
                    default ('QR-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.quality_report_seq')::text, 5, '0')),
  facility_id       uuid not null references public.facilities(id) on delete cascade,
  category          text not null check (category in ('substandard','falsified','batch_concern','damaged','other')),
  medicine_name     text not null,
  batch_number      text,
  manufacturer      text,
  batch_id          uuid references public.medicine_batches(id) on delete set null,
  quantity_affected integer check (quantity_affected is null or quantity_affected >= 0),
  description       text not null check (char_length(description) between 10 and 4000),
  status            text not null default 'submitted' check (status in ('submitted','under_review','info_required','escalated','closed')),
  nafdac_escalated  boolean not null default false,
  escalated_at      timestamptz,
  reported_by       uuid references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table public.adr_reports (
  id                   uuid primary key default gen_random_uuid(),
  report_number        text not null unique
                       default ('ADR-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.adr_report_seq')::text, 5, '0')),
  facility_id          uuid not null references public.facilities(id) on delete cascade,
  medicine_name        text not null,
  batch_number         text,
  manufacturer         text,
  reaction_description text not null check (char_length(reaction_description) between 10 and 4000),
  onset_date           date,
  severity             text not null check (severity in ('mild','moderate','severe','life_threatening','fatal')),
  outcome              text not null default 'unknown' check (outcome in ('recovered','recovering','not_recovered','fatal','unknown')),
  patient_age_group    text not null default 'unknown' check (patient_age_group in ('neonate','child','adolescent','adult','older_adult','unknown')),
  pregnancy_related    boolean not null default false,
  status               text not null default 'submitted' check (status in ('submitted','under_review','info_required','escalated','closed')),
  nafdac_escalated     boolean not null default false,
  escalated_at         timestamptz,
  reported_by          uuid references auth.users(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create table public.report_followups (
  id           uuid primary key default gen_random_uuid(),
  report_kind  text not null check (report_kind in ('quality','adr')),
  report_id    uuid not null,
  facility_id  uuid not null references public.facilities(id) on delete cascade,
  author_id    uuid references auth.users(id) on delete set null,
  note         text not null check (char_length(note) between 2 and 2000),
  status_from  text,
  status_to    text,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Notifications and audit
-- ---------------------------------------------------------------------------
create table public.notifications (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  facility_id  uuid references public.facilities(id) on delete cascade,
  type         text not null check (type in ('expiry','expired','low_stock','shortage','redistribution_request',
                                             'request_decision','transfer','quality_report','adr_report',
                                             'maternal_review','membership','system')),
  severity     text not null default 'info' check (severity in ('info','warning','critical')),
  title        text not null,
  body         text,
  link         text,
  entity_type  text,
  entity_id    uuid,
  dedupe_key   text,
  read_at      timestamptz,
  created_at   timestamptz not null default now(),
  unique (user_id, dedupe_key)
);

create table public.audit_logs (
  id           bigint generated always as identity primary key,
  actor_id     uuid,
  facility_id  uuid,
  action       text not null,
  entity_type  text not null,
  entity_id    uuid,
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
create index on public.profiles (facility_id);
create index on public.facility_memberships (facility_id, status);
create index on public.medicines (facility_id, category);
create index on public.medicines (facility_id, lower(generic_name));
create index on public.medicine_batches (facility_id, expiry_date);
create index on public.medicine_batches (medicine_id, status);
create index on public.inventory_transactions (facility_id, created_at desc);
create index on public.inventory_transactions (medicine_id, tx_type, created_at);
create index on public.inventory_transactions (batch_id);
create index on public.expiry_alerts (facility_id) where resolved_at is null;
create index on public.forecast_records (facility_id, medicine_id, generated_at desc);
create index on public.surplus_listings (status, expiry_date);
create index on public.surplus_listings (facility_id);
create index on public.redistribution_requests (requesting_facility_id, status);
create index on public.redistribution_requests (supplying_facility_id, status);
create index on public.transfer_records (from_facility_id);
create index on public.transfer_records (to_facility_id);
create index on public.medication_reviews (facility_id, status);
create index on public.quality_reports (facility_id, status);
create index on public.adr_reports (facility_id, status);
create index on public.report_followups (report_kind, report_id);
create index on public.notifications (user_id, read_at, created_at desc);
create index on public.audit_logs (facility_id, created_at desc);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['facilities','profiles','medicines','medicine_batches','surplus_listings',
                           'redistribution_requests','maternal_safety_references','medication_reviews',
                           'quality_reports','adr_reports']
  loop
    execute format('create trigger %I before update on public.%I for each row execute function public.touch_updated_at()',
                   t || '_touch', t);
  end loop;
end $$;
