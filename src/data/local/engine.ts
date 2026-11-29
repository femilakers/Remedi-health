/**
 * In-browser database engine for DEMONSTRATION MODE.
 *
 * It emulates — in TypeScript — the Row Level Security policies, column grants, triggers and
 * SECURITY DEFINER functions defined in supabase/migrations, so the app behaves the same way
 * with or without a Supabase project. It is not a security boundary (everything runs in the
 * user's browser); in production the database enforces these rules.
 */
import type {
  AppRole, Facility, MembershipRole, Profile, TableName, Tables, UUID, MedicationReview, ReviewFlag, Severity,
  NotificationType, ForecastRecord,
} from '@/types/domain';
import { AppError } from '../store';
import type { DemoDB } from '../demo/generator';

export type Row<K extends TableName> = Tables[K];

export interface Ctx {
  uid: UUID | null;
  profile: Profile | null;
  facilityId: UUID | null;
  membershipRole: MembershipRole | null;
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const now = () => new Date().toISOString();

const AUDITED: TableName[] = [
  'facilities', 'facility_memberships', 'medicines', 'medicine_batches', 'surplus_listings', 'redistribution_requests',
  'transfer_records', 'maternal_safety_references', 'medication_reviews', 'quality_reports', 'adr_reports',
];
const TOUCHED: TableName[] = [
  'facilities', 'profiles', 'medicines', 'medicine_batches', 'surplus_listings', 'redistribution_requests',
  'maternal_safety_references', 'medication_reviews', 'quality_reports', 'adr_reports',
];

export class Engine {
  constructor(public db: DemoDB, private persist: () => void) {}

  // ---------------------------------------------------------------- identity
  ctx(uid: UUID | null): Ctx {
    const profile = uid ? this.db.profiles.find((p) => p.id === uid) ?? null : null;
    let facilityId: UUID | null = null;
    let membershipRole: MembershipRole | null = null;
    if (profile?.facility_id) {
      const m = this.db.facility_memberships.find(
        (x) => x.user_id === profile.id && x.facility_id === profile.facility_id && x.status === 'active',
      );
      if (m) {
        facilityId = m.facility_id;
        membershipRole = m.role;
      }
    }
    return { uid, profile, facilityId, membershipRole };
  }

  static isPlatformAdmin(c: Ctx) {
    return c.profile?.role === 'platform_admin';
  }
  static isReviewer(c: Ctx) {
    return c.profile?.role === 'platform_admin' || c.profile?.role === 'clinical_reviewer';
  }
  static hasRole(c: Ctx, roles: MembershipRole[]) {
    return !!c.facilityId && !!c.membershipRole && roles.includes(c.membershipRole);
  }
  facility(id: UUID | null): Facility | undefined {
    return id ? this.db.facilities.find((f) => f.id === id) : undefined;
  }
  facilityVerified(id: UUID | null) {
    return this.facility(id)?.verification_status === 'verified';
  }

  // ---------------------------------------------------------------- raw writes (+ triggers)
  table<K extends TableName>(t: K): Row<K>[] {
    return this.db[t] as Row<K>[];
  }

  find<K extends TableName>(t: K, id: UUID): Row<K> | undefined {
    return this.table(t).find((r) => (r as { id: unknown }).id === id);
  }

  rawInsert<K extends TableName>(t: K, row: Partial<Row<K>>, actor: UUID | null): Row<K> {
    const base: Record<string, unknown> = { id: uuid(), created_at: now() };
    if (TOUCHED.includes(t)) base.updated_at = now();
    const full = { ...base, ...row } as unknown as Row<K>;
    if (t === 'audit_logs') (full as { id: unknown }).id = this.db.audit_logs.length + 1;
    this.table(t).push(full);
    if (AUDITED.includes(t)) this.audit(actor, t, 'insert', full as unknown as Record<string, unknown>, { row: full });
    return full;
  }

  rawUpdate<K extends TableName>(t: K, id: UUID, patch: Partial<Row<K>>, actor: UUID | null): Row<K> {
    const row = this.find(t, id);
    if (!row) throw new AppError('Record not found');
    const changed: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      if ((row as unknown as Record<string, unknown>)[k] !== v) changed[k] = v;
    }
    Object.assign(row as object, patch);
    if (TOUCHED.includes(t) && Object.keys(changed).length) (row as { updated_at?: string }).updated_at = now();
    if (AUDITED.includes(t) && Object.keys(changed).length) this.audit(actor, t, 'update', row as unknown as Record<string, unknown>, { changed });
    return row;
  }

  rawDelete<K extends TableName>(t: K, id: UUID, actor: UUID | null) {
    const list = this.table(t);
    const idx = list.findIndex((r) => (r as { id: unknown }).id === id);
    if (idx < 0) throw new AppError('Record not found');
    const [row] = list.splice(idx, 1);
    if (AUDITED.includes(t)) this.audit(actor, t, 'delete', row as unknown as Record<string, unknown>, { row });
  }

  private audit(actor: UUID | null, t: TableName, action: string, row: Record<string, unknown>, details: Record<string, unknown>) {
    this.db.audit_logs.push({
      id: this.db.audit_logs.length + 1,
      actor_id: actor,
      facility_id: ((row.facility_id ?? row.supplying_facility_id ?? row.from_facility_id ?? (t === 'facilities' ? row.id : null)) as string | null) || null,
      action,
      entity_type: t,
      entity_id: (row.id as string) ?? null,
      details,
      created_at: now(),
    });
  }

  save() {
    this.persist();
  }

  // ---------------------------------------------------------------- notifications
  notifyUser(user: UUID, facility: UUID | null, type: NotificationType, severity: Severity, title: string, body: string | null,
    link: string | null, entityType: string | null, entityId: UUID | null, dedupe: string | null) {
    if (dedupe && this.db.notifications.some((n) => n.user_id === user && n.dedupe_key === dedupe)) return;
    this.db.notifications.push({
      id: uuid(), user_id: user, facility_id: facility, type, severity, title, body, link,
      entity_type: entityType, entity_id: entityId, dedupe_key: dedupe, read_at: null, created_at: now(),
    });
  }

  notifyFacility(facility: UUID, roles: MembershipRole[] | null, type: NotificationType, severity: Severity, title: string,
    body: string | null, link: string | null, entityType: string | null, entityId: UUID | null, dedupe: string | null) {
    for (const m of this.db.facility_memberships) {
      if (m.facility_id === facility && m.status === 'active' && (!roles || roles.includes(m.role))) {
        this.notifyUser(m.user_id, facility, type, severity, title, body, link, entityType, entityId, dedupe);
      }
    }
  }

  notifyRole(roles: AppRole[], type: NotificationType, severity: Severity, title: string, body: string | null,
    link: string | null, entityType: string | null, entityId: UUID | null, dedupe: string | null) {
    for (const p of this.db.profiles) {
      if (roles.includes(p.role)) this.notifyUser(p.id, null, type, severity, title, body, link, entityType, entityId, dedupe);
    }
  }

  // ---------------------------------------------------------------- RLS: select
  canSelect<K extends TableName>(t: K, row: Row<K>, c: Ctx): boolean {
    if (!c.uid) return false;
    const r = row as unknown as Record<string, unknown>;
    const fac = c.facilityId;
    const admin = Engine.isPlatformAdmin(c);
    const reviewer = Engine.isReviewer(c);
    switch (t) {
      case 'facilities':
        return r.verification_status === 'verified' || r.id === fac || r.created_by === c.uid || admin ||
          this.db.facility_memberships.some((m) => m.facility_id === r.id && m.user_id === c.uid);
      case 'profiles':
        return r.id === c.uid || admin || (r.facility_id != null && r.facility_id === fac) ||
          (Engine.hasRole(c, ['hospital_admin']) && this.db.facility_memberships.some((m) => m.user_id === r.id && m.facility_id === fac));
      case 'facility_memberships':
        return r.user_id === c.uid || admin || (r.facility_id === fac && Engine.hasRole(c, ['hospital_admin']));
      case 'medicines': case 'medicine_batches': case 'inventory_transactions': case 'expiry_alerts': case 'forecast_records':
        return r.facility_id === fac;
      case 'surplus_listings':
        return r.facility_id === fac || admin || ((r.status === 'open' || r.status === 'reserved') && this.facilityVerified(fac));
      case 'redistribution_requests':
        return r.requesting_facility_id === fac || r.supplying_facility_id === fac || admin;
      case 'transfer_records':
        return r.from_facility_id === fac || r.to_facility_id === fac || admin;
      case 'maternal_safety_references': case 'medication_interaction_flags':
        return true;
      case 'medication_reviews': case 'quality_reports': case 'adr_reports': case 'report_followups':
        return r.facility_id === fac || reviewer;
      case 'notifications':
        return r.user_id === c.uid;
      case 'audit_logs':
        return admin || (r.facility_id === fac && Engine.hasRole(c, ['hospital_admin']));
      default:
        return false;
    }
  }

  // ---------------------------------------------------------------- RLS + grants: writes
  insertAs<K extends TableName>(t: K, input: Partial<Row<K>>, c: Ctx): Row<K> {
    if (!c.uid) throw new AppError('Not authenticated');
    const r = { ...input } as unknown as Record<string, unknown>;
    const deny = () => { throw new AppError('You do not have permission to perform this action.', '42501'); };
    switch (t) {
      case 'medicines': {
        if (r.facility_id !== c.facilityId || !Engine.hasRole(c, ['hospital_admin', 'pharmacist'])) deny();
        const dup = this.db.medicines.some((m) => m.facility_id === r.facility_id && m.name === r.name && m.strength === r.strength && m.dosage_form === r.dosage_form);
        if (dup) throw new AppError('A record with these details already exists.', '23505');
        r.created_by = c.uid;
        r.archived = r.archived ?? false;
        r.unit = r.unit ?? 'units';
        break;
      }
      case 'forecast_records': {
        if (r.facility_id !== c.facilityId || !Engine.hasRole(c, ['hospital_admin', 'pharmacist'])) deny();
        const m = this.find('medicines', r.medicine_id as string);
        if (!m || m.facility_id !== c.facilityId) deny();
        r.generated_by = c.uid;
        r.generated_at = now();
        break;
      }
      case 'maternal_safety_references': case 'medication_interaction_flags':
        if (!Engine.isReviewer(c)) deny();
        if (t === 'maternal_safety_references') { r.created_by = c.uid; r.is_demo = r.is_demo ?? false; }
        break;
      case 'medication_reviews':
        if (r.facility_id !== c.facilityId) deny();
        this.prepareMedicationReview(r as unknown as MedicationReview, c);
        break;
      case 'quality_reports': case 'adr_reports': {
        if (r.facility_id !== c.facilityId) deny();
        r.reported_by = c.uid;
        r.status = 'submitted';
        r.nafdac_escalated = false;
        r.escalated_at = null;
        const prefix = t === 'adr_reports' ? 'ADR' : 'QR';
        const seq = this.table(t).length + 1;
        r.report_number = `${prefix}-${new Date().getFullYear()}-${String(seq).padStart(5, '0')}`;
        break;
      }
      default:
        deny();
    }
    const row = this.rawInsert(t, r as Partial<Row<K>>, c.uid);
    // AFTER INSERT triggers
    if (t === 'forecast_records') this.forecastShortageNotify(row as ForecastRecord);
    if (t === 'quality_reports' || t === 'adr_reports') {
      const x = row as unknown as { id: string; report_number: string; medicine_name: string; batch_number: string | null };
      const kind = t === 'adr_reports' ? 'adr_report' : 'quality_report';
      this.notifyRole(['platform_admin', 'clinical_reviewer'], kind, 'warning',
        `New ${kind === 'adr_report' ? 'adverse drug reaction' : 'medicine quality'} report ${x.report_number}`,
        x.medicine_name + (x.batch_number ? ` — batch ${x.batch_number}` : ''), '/quality', kind, x.id, `report-new-${x.id}`);
    }
    if (t === 'medication_reviews') {
      const v = row as MedicationReview;
      this.notifyRole(['clinical_reviewer', 'platform_admin'], 'maternal_review', v.priority === 'urgent' ? 'critical' : 'info',
        `Maternal medication review requested (${v.priority})`, v.medicine_names.join(', '), '/maternal-safety',
        'medication_review', v.id, `review-new-${v.id}`);
    }
    return row;
  }

  updateAs<K extends TableName>(t: K, id: UUID, patch: Partial<Row<K>>, c: Ctx): Row<K> {
    if (!c.uid) throw new AppError('Not authenticated');
    const row = this.find(t, id) as unknown as Record<string, unknown> | undefined;
    const notFound = () => { throw new AppError('Record not found or you do not have permission to change it.'); };
    if (!row || !this.canSelect(t, row as unknown as Row<K>, c)) notFound();
    const allowed: Partial<Record<TableName, string[]>> = {
      profiles: ['full_name', 'professional_reg_number'],
      facilities: ['name', 'lga', 'address', 'license_number', 'contact_email', 'contact_phone'],
      medicines: ['name', 'generic_name', 'brand_name', 'category', 'dosage_form', 'strength', 'manufacturer', 'unit',
        'storage_requirements', 'requires_cold_chain', 'min_stock_threshold', 'archived'],
      medicine_batches: ['batch_number', 'supplier', 'manufacturer', 'manufacturing_date', 'expiry_date'],
      maternal_safety_references: ['generic_name', 'drug_class', 'summary', 'pregnancy_considerations', 'lactation_considerations',
        'evidence_status', 'source_title', 'source_publisher', 'source_url', 'last_reviewed_at', 'review_status', 'reviewed_by'],
      medication_interaction_flags: ['drug_a', 'drug_b', 'concern', 'source_title', 'source_url', 'review_status'],
      notifications: ['read_at'],
    };
    const cols = allowed[t];
    if (!cols || Object.keys(patch).some((k) => !cols.includes(k))) {
      throw new AppError('You do not have permission to change these fields.', '42501');
    }
    const ok = (() => {
      switch (t) {
        case 'profiles': return row!.id === c.uid;
        case 'facilities': return Engine.isPlatformAdmin(c) || (row!.id === c.facilityId && Engine.hasRole(c, ['hospital_admin']));
        case 'medicines': case 'medicine_batches': return row!.facility_id === c.facilityId && Engine.hasRole(c, ['hospital_admin', 'pharmacist']);
        case 'maternal_safety_references': case 'medication_interaction_flags': return Engine.isReviewer(c);
        case 'notifications': return row!.user_id === c.uid;
        default: return false;
      }
    })();
    if (!ok) notFound();
    if (t === 'medicine_batches') {
      const next = { ...row, ...patch } as Record<string, string | null>;
      if (next.manufacturing_date && next.expiry_date && next.manufacturing_date >= next.expiry_date) {
        throw new AppError('Manufacturing date must be before expiry date');
      }
    }
    return this.rawUpdate(t, id, patch, c.uid);
  }

  deleteAs<K extends TableName>(t: K, id: UUID, c: Ctx) {
    const row = this.find(t, id) as unknown as Record<string, unknown> | undefined;
    if (!row || !this.canSelect(t, row as unknown as Row<K>, c)) throw new AppError('Record not found or you do not have permission to delete it.');
    if (t === 'medicines') {
      if (!Engine.hasRole(c, ['hospital_admin'])) throw new AppError('Only hospital administrators can delete medicines.', '42501');
      const batchIds = new Set(this.db.medicine_batches.filter((b) => b.medicine_id === id).map((b) => b.id));
      const referenced = this.db.inventory_transactions.some((x) => x.medicine_id === id || batchIds.has(x.batch_id)) ||
        this.db.surplus_listings.some((l) => l.medicine_id === id);
      if (referenced) throw new AppError('This record is referenced by other records and cannot be removed.', '23503');
      this.db.medicine_batches = this.db.medicine_batches.filter((b) => b.medicine_id !== id);
      this.db.forecast_records = this.db.forecast_records.filter((f) => f.medicine_id !== id);
    } else if (t !== 'notifications' || row.user_id !== c.uid) {
      throw new AppError('You do not have permission to delete this record.', '42501');
    }
    this.rawDelete(t, id, c.uid);
  }

  // ---------------------------------------------------------------- trigger helpers
  prepareMedicationReview(r: MedicationReview, c: Ctx) {
    const names = Array.from(new Set((r.medicine_names ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean)));
    if (!names.length) throw new AppError('At least one medicine is required');
    if (!r.concern || r.concern.trim().length < 10) throw new AppError('Please describe the concern (at least 10 characters)');
    const interactions: ReviewFlag[] = this.db.medication_interaction_flags
      .filter((f) => f.review_status !== 'retired' && names.includes(f.drug_a) && names.includes(f.drug_b))
      .map((f) => ({ type: 'interaction', drugs: [f.drug_a, f.drug_b], concern: f.concern, source: f.source_title, source_url: f.source_url }));
    const missing: ReviewFlag[] = names
      .filter((n) => !this.db.maternal_safety_references.some((x) => x.generic_name.toLowerCase() === n && x.review_status === 'approved'))
      .map((n) => ({ type: 'no_approved_reference', drug: n }));
    r.medicine_names = names;
    r.flags = [...interactions, ...missing];
    r.priority = interactions.length ? 'urgent' : r.priority ?? 'routine';
    r.status = 'submitted';
    r.created_by = c.uid;
    r.reviewer_id = null;
    r.reviewer_notes = null;
    r.reviewed_at = null;
    r.pregnancy_stage = r.pregnancy_stage ?? 'unknown';
    r.lactating = !!r.lactating;
  }

  forecastShortageNotify(f: ForecastRecord) {
    if (f.status !== 'insufficient_data' && f.horizon_days === 30 && (f.projected_shortfall ?? 0) > 0) {
      const m = this.find('medicines', f.medicine_id);
      const week = isoWeek(new Date());
      this.notifyFacility(f.facility_id, ['hospital_admin', 'pharmacist'], 'shortage', 'warning', `Predicted shortage: ${m?.name}`,
        `Forecast 30-day demand exceeds usable stock by about ${Math.round(f.projected_shortfall ?? 0)} units.`,
        '/forecasting', 'medicine', f.medicine_id, `shortage-${f.medicine_id}-${week}`);
    }
  }
}

export function isoWeek(d: Date): string {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-${String(week).padStart(2, '0')}`;
}
