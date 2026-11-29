// Row types mirror the PostgreSQL schema in supabase/migrations. Dates are ISO strings.

export type UUID = string;
export type ISODate = string; // YYYY-MM-DD
export type ISODateTime = string;

export type AppRole = 'platform_admin' | 'hospital_admin' | 'pharmacist' | 'facility_staff' | 'clinical_reviewer';
export type MembershipRole = Exclude<AppRole, 'platform_admin'>;
export type FacilityType = 'hospital' | 'pharmacy' | 'primary_health_centre' | 'clinic';
export type VerificationStatus = 'pending' | 'verified' | 'rejected' | 'suspended';
export type MembershipStatus = 'pending' | 'active' | 'revoked';
export type BatchStatus = 'active' | 'quarantined' | 'recalled' | 'damaged' | 'depleted' | 'disposed';
export type TxType = 'receipt' | 'dispense' | 'adjustment' | 'transfer_out' | 'transfer_in' | 'disposal';
export type ListingStatus = 'open' | 'reserved' | 'closed' | 'withdrawn';
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'fulfilled';
export type TransferStatus = 'in_transit' | 'received' | 'cancelled';
export type ReferenceReviewStatus = 'draft' | 'under_review' | 'approved' | 'retired';
export type EvidenceStatus = 'established' | 'limited' | 'insufficient' | 'unverified';
export type ReportStatus = 'submitted' | 'under_review' | 'info_required' | 'escalated' | 'closed';
export type MedicationReviewStatus = 'submitted' | 'under_review' | 'info_required' | 'completed';
export type PregnancyStage = 'first_trimester' | 'second_trimester' | 'third_trimester' | 'postpartum' | 'unknown';
export type QualityCategory = 'substandard' | 'falsified' | 'batch_concern' | 'damaged' | 'other';
export type AdrSeverity = 'mild' | 'moderate' | 'severe' | 'life_threatening' | 'fatal';
export type AdrOutcome = 'recovered' | 'recovering' | 'not_recovered' | 'fatal' | 'unknown';
export type AgeGroup = 'neonate' | 'child' | 'adolescent' | 'adult' | 'older_adult' | 'unknown';
export type NotificationType =
  | 'expiry' | 'expired' | 'low_stock' | 'shortage' | 'redistribution_request' | 'request_decision'
  | 'transfer' | 'quality_report' | 'adr_report' | 'maternal_review' | 'membership' | 'system';
export type Severity = 'info' | 'warning' | 'critical';
export type ForecastStatus = 'ok' | 'preliminary' | 'insufficient_data';
export type ForecastEngine = 'browser' | 'python-service' | 'database';

export interface Facility {
  id: UUID;
  code: string;
  name: string;
  facility_type: FacilityType;
  state: string;
  lga: string | null;
  address: string | null;
  license_number: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  verification_status: VerificationStatus;
  verification_note: string | null;
  verified_at: ISODateTime | null;
  verified_by: UUID | null;
  is_demo: boolean;
  created_by: UUID | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface Profile {
  id: UUID;
  full_name: string;
  email: string | null;
  role: AppRole;
  facility_id: UUID | null;
  professional_reg_number: string | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface FacilityMembership {
  id: UUID;
  user_id: UUID;
  facility_id: UUID;
  role: MembershipRole;
  status: MembershipStatus;
  approved_by: UUID | null;
  approved_at: ISODateTime | null;
  created_at: ISODateTime;
}

export interface Medicine {
  id: UUID;
  facility_id: UUID;
  name: string;
  generic_name: string;
  brand_name: string | null;
  category: string;
  dosage_form: string;
  strength: string;
  manufacturer: string | null;
  unit: string;
  storage_requirements: string;
  requires_cold_chain: boolean;
  min_stock_threshold: number;
  archived: boolean;
  created_by: UUID | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface MedicineBatch {
  id: UUID;
  medicine_id: UUID;
  facility_id: UUID;
  batch_number: string;
  supplier: string | null;
  manufacturer: string | null;
  quantity: number;
  manufacturing_date: ISODate | null;
  expiry_date: ISODate;
  status: BatchStatus;
  storage_compliant: boolean;
  status_reason: string | null;
  received_via_transfer_id: UUID | null;
  created_by: UUID | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface InventoryTransaction {
  id: UUID;
  facility_id: UUID;
  medicine_id: UUID;
  batch_id: UUID;
  tx_type: TxType;
  quantity_change: number;
  quantity_after: number;
  reason: string | null;
  reference_id: UUID | null;
  performed_by: UUID | null;
  created_at: ISODateTime;
}

export interface ExpiryAlert {
  id: UUID;
  facility_id: UUID;
  batch_id: UUID;
  band: 'expired' | '7d' | '30d' | '60d' | '90d';
  days_to_expiry: number;
  quantity: number;
  created_at: ISODateTime;
  resolved_at: ISODateTime | null;
}

export interface ForecastRecord {
  id: UUID;
  facility_id: UUID;
  medicine_id: UUID;
  horizon_days: 7 | 30 | 90;
  method: string;
  engine: ForecastEngine;
  predicted_quantity: number | null;
  lower_bound: number | null;
  upper_bound: number | null;
  history_days: number;
  status: ForecastStatus;
  stock_on_hand: number;
  projected_shortfall: number | null;
  generated_by: UUID | null;
  generated_at: ISODateTime;
}

export interface SurplusListing {
  id: UUID;
  facility_id: UUID;
  batch_id: UUID;
  medicine_id: UUID;
  medicine_name: string;
  generic_name: string;
  category: string;
  dosage_form: string;
  strength: string;
  batch_number: string;
  manufacturer: string | null;
  expiry_date: ISODate;
  storage_requirements: string;
  requires_cold_chain: boolean;
  quantity_listed: number;
  quantity_available: number;
  projected_unused_at_listing: number | null;
  notes: string | null;
  status: ListingStatus;
  listed_by: UUID | null;
  listed_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface RedistributionRequest {
  id: UUID;
  listing_id: UUID;
  requesting_facility_id: UUID;
  supplying_facility_id: UUID;
  quantity_requested: number;
  quantity_approved: number | null;
  reason: string;
  status: RequestStatus;
  regulatory_confirmation: boolean;
  requested_by: UUID | null;
  reviewed_by: UUID | null;
  reviewed_at: ISODateTime | null;
  review_notes: string | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface TransferRecord {
  id: UUID;
  request_id: UUID;
  listing_id: UUID;
  from_facility_id: UUID;
  to_facility_id: UUID;
  source_batch_id: UUID;
  destination_batch_id: UUID | null;
  medicine_name: string;
  batch_number: string;
  expiry_date: ISODate;
  quantity: number;
  status: TransferStatus;
  condition_on_arrival: 'good' | 'damaged' | null;
  notes: string | null;
  dispatched_by: UUID | null;
  dispatched_at: ISODateTime;
  received_by: UUID | null;
  received_at: ISODateTime | null;
}

export interface MaternalSafetyReference {
  id: UUID;
  generic_name: string;
  drug_class: string | null;
  summary: string;
  pregnancy_considerations: string | null;
  lactation_considerations: string | null;
  evidence_status: EvidenceStatus;
  source_title: string | null;
  source_publisher: string | null;
  source_url: string | null;
  last_reviewed_at: ISODate | null;
  review_status: ReferenceReviewStatus;
  reviewed_by: UUID | null;
  is_demo: boolean;
  created_by: UUID | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface InteractionFlag {
  id: UUID;
  drug_a: string;
  drug_b: string;
  concern: string;
  source_title: string | null;
  source_url: string | null;
  review_status: ReferenceReviewStatus;
  created_at: ISODateTime;
}

export type ReviewFlag =
  | { type: 'interaction'; drugs: [string, string]; concern: string; source: string | null; source_url: string | null }
  | { type: 'no_approved_reference'; drug: string };

export interface MedicationReview {
  id: UUID;
  facility_id: UUID;
  medicine_names: string[];
  pregnancy_stage: PregnancyStage;
  lactating: boolean;
  concern: string;
  flags: ReviewFlag[];
  priority: 'routine' | 'urgent';
  status: MedicationReviewStatus;
  reviewer_id: UUID | null;
  reviewer_notes: string | null;
  reviewed_at: ISODateTime | null;
  created_by: UUID | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface QualityReport {
  id: UUID;
  report_number: string;
  facility_id: UUID;
  category: QualityCategory;
  medicine_name: string;
  batch_number: string | null;
  manufacturer: string | null;
  batch_id: UUID | null;
  quantity_affected: number | null;
  description: string;
  status: ReportStatus;
  nafdac_escalated: boolean;
  escalated_at: ISODateTime | null;
  reported_by: UUID | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface AdrReport {
  id: UUID;
  report_number: string;
  facility_id: UUID;
  medicine_name: string;
  batch_number: string | null;
  manufacturer: string | null;
  reaction_description: string;
  onset_date: ISODate | null;
  severity: AdrSeverity;
  outcome: AdrOutcome;
  patient_age_group: AgeGroup;
  pregnancy_related: boolean;
  status: ReportStatus;
  nafdac_escalated: boolean;
  escalated_at: ISODateTime | null;
  reported_by: UUID | null;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}

export interface ReportFollowup {
  id: UUID;
  report_kind: 'quality' | 'adr';
  report_id: UUID;
  facility_id: UUID;
  author_id: UUID | null;
  note: string;
  status_from: ReportStatus | null;
  status_to: ReportStatus | null;
  created_at: ISODateTime;
}

export interface AppNotification {
  id: UUID;
  user_id: UUID;
  facility_id: UUID | null;
  type: NotificationType;
  severity: Severity;
  title: string;
  body: string | null;
  link: string | null;
  entity_type: string | null;
  entity_id: UUID | null;
  dedupe_key: string | null;
  read_at: ISODateTime | null;
  created_at: ISODateTime;
}

export interface AuditLog {
  id: number;
  actor_id: UUID | null;
  facility_id: UUID | null;
  action: string;
  entity_type: string;
  entity_id: UUID | null;
  details: Record<string, unknown>;
  created_at: ISODateTime;
}

export interface PlatformStats {
  facilities_total: number;
  facilities_verified: number;
  open_listings: number;
  units_redistributed: number;
}

/** Map of table name to row type, used by the data store. */
export interface Tables {
  facilities: Facility;
  profiles: Profile;
  facility_memberships: FacilityMembership;
  medicines: Medicine;
  medicine_batches: MedicineBatch;
  inventory_transactions: InventoryTransaction;
  expiry_alerts: ExpiryAlert;
  forecast_records: ForecastRecord;
  surplus_listings: SurplusListing;
  redistribution_requests: RedistributionRequest;
  transfer_records: TransferRecord;
  maternal_safety_references: MaternalSafetyReference;
  medication_interaction_flags: InteractionFlag;
  medication_reviews: MedicationReview;
  quality_reports: QualityReport;
  adr_reports: AdrReport;
  report_followups: ReportFollowup;
  notifications: AppNotification;
  audit_logs: AuditLog;
}
export type TableName = keyof Tables;
