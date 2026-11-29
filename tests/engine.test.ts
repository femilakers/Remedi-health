/**
 * Integration tests for the demonstration data engine: RLS emulation, server-side operations
 * and the full redistribution lifecycle. These mirror the rules in the SQL migrations.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { Engine, type Ctx } from '@/data/local/engine';
import { runRpc } from '@/data/local/rpc';
import { generateDemoData, DEMO_PEOPLE, type DemoDB } from '@/data/demo/generator';
import { addDays, todayISO } from '@/domain/dates';
import type { RpcName } from '@/data/store';
import type { MedicineBatch } from '@/types/domain';

let e: Engine;
let db: DemoDB;
const uid = (key: string) => db.profiles[DEMO_PEOPLE.findIndex((p) => p.key === key)].id;
const as = (key: string): Ctx => e.ctx(uid(key));
const rpc = <T = unknown>(key: string, fn: RpcName, args: Record<string, unknown> = {}) => runRpc(e, as(key), fn, args) as T;
const fac = (i: number) => db.facilities[i];

/** Add a fresh, eligible batch at a facility for a medicine name. */
function freshBatch(facilityIdx: number, medName: string, qty: number, days = 120, pharmacistKey = 'h1pharm'): MedicineBatch {
  const m = db.medicines.find((x) => x.facility_id === fac(facilityIdx).id && x.name === medName)!;
  const id = rpc<string>(pharmacistKey, 'add_medicine_batch', {
    p_medicine_id: m.id, p_batch_number: `TEST-${Math.random().toString(36).slice(2, 8)}`, p_quantity: qty, p_expiry: addDays(todayISO(), days),
  });
  return db.medicine_batches.find((b) => b.id === id)!;
}

beforeEach(() => {
  db = generateDemoData(todayISO());
  e = new Engine(db, () => undefined);
});

describe('demo data', () => {
  it('is clearly labelled as demonstration data', () => {
    expect(db.facilities.every((f) => f.is_demo && f.name.endsWith('(Demo)'))).toBe(true);
    expect(db.profiles.every((p) => p.full_name.includes('(Demo)'))).toBe(true);
  });
  it('has internally consistent batch quantities and transaction balances', () => {
    for (const b of db.medicine_batches) {
      const sum = db.inventory_transactions.filter((t) => t.batch_id === b.id).reduce((s, t) => s + t.quantity_change, 0);
      expect(sum, `batch ${b.batch_number}`).toBe(b.quantity);
      expect(b.quantity).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('row level security emulation', () => {
  it('isolates private inventory between facilities', () => {
    const c = as('h1pharm');
    const visible = db.medicines.filter((m) => e.canSelect('medicines', m, c));
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.every((m) => m.facility_id === fac(0).id)).toBe(true);
    const otherTx = db.inventory_transactions.find((t) => t.facility_id === fac(1).id)!;
    expect(e.canSelect('inventory_transactions', otherTx, c)).toBe(false);
  });
  it('shares open listings only with verified facilities', () => {
    const listing = db.surplus_listings.find((l) => l.facility_id === fac(2).id && l.status === 'open')!;
    expect(e.canSelect('surplus_listings', listing, as('h1pharm'))).toBe(true);
    db.facilities[0].verification_status = 'pending';
    expect(e.canSelect('surplus_listings', listing, as('h1pharm'))).toBe(false);
  });
  it('blocks direct quantity edits and cross-facility updates', () => {
    const b = db.medicine_batches.find((x) => x.facility_id === fac(0).id)!;
    expect(() => e.updateAs('medicine_batches', b.id, { quantity: 99999 }, as('h1pharm'))).toThrow(/permission/i);
    const other = db.medicines.find((x) => x.facility_id === fac(1).id)!;
    expect(() => e.updateAs('medicines', other.id, { name: 'Hacked' }, as('h1pharm'))).toThrow();
    expect(() => e.insertAs('medicines', { facility_id: fac(1).id, name: 'X', generic_name: 'x', category: 'Other', dosage_form: 'Tablet', strength: '1', storage_requirements: 's', min_stock_threshold: 0 }, as('h1pharm'))).toThrow(/permission/i);
  });
  it('lets a user change their own name but not their role', () => {
    expect(() => e.updateAs('profiles', uid('h1staff'), { role: 'platform_admin' }, as('h1staff'))).toThrow(/permission/i);
    expect(e.updateAs('profiles', uid('h1staff'), { full_name: 'Grace E. (Demo)' }, as('h1staff')).full_name).toBe('Grace E. (Demo)');
  });
  it('prevents deleting medicines that have stock history', () => {
    const m = db.medicines.find((x) => x.facility_id === fac(0).id)!;
    expect(() => e.deleteAs('medicines', m.id, as('h1admin'))).toThrow(/referenced/);
    expect(() => e.deleteAs('medicines', m.id, as('h1pharm'))).toThrow(/administrators/);
  });
});

describe('stock movements', () => {
  it('records a dispense, updates the batch and writes a transaction', () => {
    const b = freshBatch(0, 'Paracetamol', 100, 5000);
    // ensure FEFO does not block: give a reason
    const r = rpc<{ quantity_after: number }>('h1staff', 'record_stock_movement', { p_batch_id: b.id, p_type: 'dispense', p_quantity: 30, p_reason: 'test' });
    expect(r.quantity_after).toBe(70);
    expect(db.inventory_transactions.filter((t) => t.batch_id === b.id).map((t) => t.quantity_change)).toEqual([100, -30]);
  });
  it('enforces FEFO unless a reason is given', () => {
    const b = freshBatch(0, 'Paracetamol', 100, 5000);
    expect(() => rpc('h1pharm', 'record_stock_movement', { p_batch_id: b.id, p_type: 'dispense', p_quantity: 1 })).toThrow(/FEFO/);
  });
  it('rejects overdraws, expired dispensing and unauthorised adjustments', () => {
    const b = freshBatch(0, 'Paracetamol', 10, 5000);
    expect(() => rpc('h1pharm', 'record_stock_movement', { p_batch_id: b.id, p_type: 'dispense', p_quantity: 11, p_reason: 'x' })).toThrow(/Insufficient/);
    expect(() => rpc('h1staff', 'record_stock_movement', { p_batch_id: b.id, p_type: 'adjustment', p_quantity: -1, p_reason: 'x' })).toThrow(/Only pharmacists/);
    expect(() => rpc('h1pharm', 'record_stock_movement', { p_batch_id: b.id, p_type: 'disposal', p_quantity: 1 })).toThrow(/reason/);
    const expired = db.medicine_batches.find((x) => x.facility_id === fac(0).id && x.expiry_date < todayISO() && x.quantity > 0)!;
    expect(() => rpc('h1pharm', 'record_stock_movement', { p_batch_id: expired.id, p_type: 'dispense', p_quantity: 1, p_reason: 'x' })).toThrow(/expired/);
  });
  it('does not allow acting on another facility’s batch', () => {
    const other = db.medicine_batches.find((x) => x.facility_id === fac(1).id)!;
    expect(() => rpc('h1pharm', 'record_stock_movement', { p_batch_id: other.id, p_type: 'receipt', p_quantity: 1 })).toThrow(/not found/);
  });
  it('marks a batch disposed when disposal empties it', () => {
    const b = freshBatch(0, 'Paracetamol', 5, 5000);
    rpc('h1pharm', 'record_stock_movement', { p_batch_id: b.id, p_type: 'disposal', p_quantity: 5, p_reason: 'damaged' });
    expect(b.status).toBe('disposed');
  });
});

describe('redistribution lifecycle', () => {
  it('lists, requests, approves, dispatches and receives with batch traceability', () => {
    const b = freshBatch(2, 'Artemether-Lumefantrine', 300, 150, 'h3pharm');
    const listingId = rpc<string>('h3pharm', 'create_surplus_listing', { p_batch_id: b.id, p_quantity: 200 });
    const listing = db.surplus_listings.find((l) => l.id === listingId)!;
    expect(listing.batch_number).toBe(b.batch_number);

    // committed stock cannot be dispensed away
    expect(() => rpc('h3pharm', 'record_stock_movement', { p_batch_id: b.id, p_type: 'dispense', p_quantity: 150, p_reason: 'x' })).toThrow(/committed/);

    const reqId = rpc<string>('h1pharm', 'request_redistribution', { p_listing_id: listingId, p_quantity: 120, p_reason: 'Malaria admissions rising this week' });
    expect(db.notifications.some((n) => n.user_id === uid('h3pharm') && n.entity_id === reqId)).toBe(true);

    expect(() => rpc('h3pharm', 'review_redistribution_request', { p_request_id: reqId, p_approve: true })).toThrow(/regulatory/);
    expect(() => rpc('h1pharm', 'review_redistribution_request', { p_request_id: reqId, p_approve: true, p_regulatory_confirmation: true })).toThrow(/not found/);
    rpc('h3pharm', 'review_redistribution_request', { p_request_id: reqId, p_approve: true, p_quantity_approved: 100, p_regulatory_confirmation: true });
    expect(listing.quantity_available).toBe(100);

    const before = b.quantity;
    const transferId = rpc<string>('h3pharm', 'dispatch_transfer', { p_request_id: reqId });
    expect(b.quantity).toBe(before - 100);
    expect(db.inventory_transactions.some((t) => t.reference_id === transferId && t.tx_type === 'transfer_out' && t.quantity_change === -100)).toBe(true);

    const destBatchId = rpc<string>('h1pharm', 'receive_transfer', { p_transfer_id: transferId, p_condition: 'good' });
    const dest = db.medicine_batches.find((x) => x.id === destBatchId)!;
    expect(dest.facility_id).toBe(fac(0).id);
    expect(dest.batch_number).toBe(b.batch_number);
    expect(dest.expiry_date).toBe(b.expiry_date);
    expect(dest.quantity).toBe(100);
    expect(db.redistribution_requests.find((r) => r.id === reqId)!.status).toBe('fulfilled');
    expect(db.transfer_records.find((t) => t.id === transferId)!.status).toBe('received');
  });

  it('never lists expired, short-dated, quarantined or quality-flagged batches', () => {
    const expired = db.medicine_batches.find((x) => x.facility_id === fac(0).id && x.expiry_date < todayISO() && x.quantity > 0)!;
    expect(() => rpc('h1pharm', 'create_surplus_listing', { p_batch_id: expired.id, p_quantity: 1 })).toThrow(/expired/);
    const short = freshBatch(0, 'Paracetamol', 50, 20);
    expect(() => rpc('h1pharm', 'create_surplus_listing', { p_batch_id: short.id, p_quantity: 1 })).toThrow(/30 days/);
    const quarantined = db.medicine_batches.find((x) => x.status === 'quarantined')!;
    expect(() => rpc('h2pharm', 'create_surplus_listing', { p_batch_id: quarantined.id, p_quantity: 1 })).toThrow(/status is quarantined/);
    const flagged = freshBatch(0, 'Paracetamol', 50, 200);
    e.insertAs('quality_reports', { facility_id: fac(0).id, category: 'substandard', medicine_name: 'paracetamol', batch_number: flagged.batch_number, description: 'Tablets crumbling on handling' }, as('h1staff'));
    expect(() => rpc('h1pharm', 'create_surplus_listing', { p_batch_id: flagged.id, p_quantity: 1 })).toThrow(/quality report/);
  });

  it('requires verified facilities and pharmacist/admin roles', () => {
    const listing = db.surplus_listings.find((l) => l.facility_id === fac(2).id && l.status === 'open')!;
    expect(() => rpc('h1staff', 'request_redistribution', { p_listing_id: listing.id, p_quantity: 1, p_reason: 'Need it for the ward' })).toThrow(/Only pharmacists/);
    db.facilities[0].verification_status = 'pending';
    expect(() => rpc('h1pharm', 'request_redistribution', { p_listing_id: listing.id, p_quantity: 1, p_reason: 'Need it for the ward' })).toThrow(/verified/);
  });

  it('withdraws listings and cancels requests when a batch becomes ineligible', () => {
    const b = freshBatch(2, 'Paracetamol', 100, 200, 'h3pharm');
    const listingId = rpc<string>('h3pharm', 'create_surplus_listing', { p_batch_id: b.id, p_quantity: 50 });
    const reqId = rpc<string>('h1pharm', 'request_redistribution', { p_listing_id: listingId, p_quantity: 20, p_reason: 'Outpatient demand increase' });
    rpc('h3pharm', 'set_batch_status', { p_batch_id: b.id, p_status: 'active', p_reason: '', p_storage_compliant: false });
    expect(db.surplus_listings.find((l) => l.id === listingId)!.status).toBe('withdrawn');
    expect(db.redistribution_requests.find((r) => r.id === reqId)!.status).toBe('cancelled');
  });

  it('returns reserved quantity when an approved request is cancelled', () => {
    const b = freshBatch(2, 'Paracetamol', 100, 200, 'h3pharm');
    const listingId = rpc<string>('h3pharm', 'create_surplus_listing', { p_batch_id: b.id, p_quantity: 50 });
    const reqId = rpc<string>('h1pharm', 'request_redistribution', { p_listing_id: listingId, p_quantity: 50, p_reason: 'Outpatient demand increase' });
    rpc('h3pharm', 'review_redistribution_request', { p_request_id: reqId, p_approve: true, p_regulatory_confirmation: true });
    const l = db.surplus_listings.find((x) => x.id === listingId)!;
    expect(l.status).toBe('reserved');
    rpc('h1pharm', 'cancel_redistribution_request', { p_request_id: reqId });
    expect(l.status).toBe('open');
    expect(l.quantity_available).toBe(50);
  });
});

describe('safety reporting and reviews', () => {
  it('forces new reports to submitted and restricts status changes to reviewers', () => {
    const r = e.insertAs('quality_reports', { facility_id: fac(0).id, category: 'falsified', medicine_name: 'Ceftriaxone', description: 'Hologram missing on carton', status: 'closed', nafdac_escalated: true } as never, as('h1staff'));
    expect(r.status).toBe('submitted');
    expect(r.nafdac_escalated).toBe(false);
    expect(r.report_number).toMatch(/^QR-/);
    expect(() => rpc('h1admin', 'update_report_status', { p_kind: 'quality', p_report_id: r.id, p_status: 'closed', p_note: 'done' })).toThrow(/reviewers/);
    rpc('reviewer', 'update_report_status', { p_kind: 'quality', p_report_id: r.id, p_status: 'escalated', p_note: 'Referred', p_escalate_nafdac: true });
    expect(db.quality_reports.find((x) => x.id === r.id)!.nafdac_escalated).toBe(true);
    expect(db.report_followups.some((f) => f.report_id === r.id && f.status_to === 'escalated')).toBe(true);
  });
  it('computes interaction and missing-reference flags on the server side', () => {
    const v = e.insertAs('medication_reviews', {
      facility_id: fac(0).id, medicine_names: ['Folic Acid', 'sulfadoxine-pyrimethamine', 'unknownium'], concern: 'Dose check please for IPTp', priority: 'routine',
      flags: [], // client-supplied flags are ignored
    } as never, as('h1staff'));
    expect(v.priority).toBe('urgent');
    expect(v.flags.some((f) => f.type === 'interaction')).toBe(true);
    expect(v.flags).toContainEqual({ type: 'no_approved_reference', drug: 'unknownium' });
    expect(() => rpc('h1pharm', 'review_medication_record', { p_review_id: v.id, p_status: 'completed', p_notes: 'ok' })).toThrow(/clinical reviewers/);
  });
});

describe('alerts', () => {
  it('generates expiry and low-stock notifications once (deduplicated)', () => {
    const n1 = rpc<number>('h1pharm', 'refresh_alerts');
    expect(n1).toBeGreaterThan(0);
    const mine = () => db.notifications.filter((n) => n.user_id === uid('h1pharm')).length;
    const count = mine();
    expect(db.notifications.some((n) => n.type === 'expired' && n.user_id === uid('h1pharm'))).toBe(true);
    rpc('h1pharm', 'refresh_alerts');
    expect(mine()).toBe(count);
  });
});

describe('facility onboarding', () => {
  it('registers a facility as pending and makes the creator its administrator', () => {
    const p = db.profiles.find((x) => x.id === uid('h1staff'))!;
    // a new user
    db.profiles.push({ ...p, id: 'new-user', email: 'new@example.test', facility_id: null, role: 'facility_staff' });
    const id = runRpc(e, e.ctx('new-user'), 'register_facility', { p_name: 'Test Clinic', p_type: 'clinic', p_state: 'Lagos' }) as string;
    expect(db.facilities.find((f) => f.id === id)!.verification_status).toBe('pending');
    expect(e.ctx('new-user').membershipRole).toBe('hospital_admin');
    expect(() => runRpc(e, e.ctx('new-user'), 'set_facility_verification', { p_facility_id: id, p_status: 'verified' })).toThrow(/platform/);
    rpc('platform', 'set_facility_verification', { p_facility_id: id, p_status: 'verified' });
    expect(db.facilities.find((f) => f.id === id)!.verification_status).toBe('verified');
  });
  it('requires admin approval to join and blocks self-approval', () => {
    const p = db.profiles.find((x) => x.id === uid('h1staff'))!;
    db.profiles.push({ ...p, id: 'joiner', email: 'j@example.test', facility_id: null, role: 'facility_staff' });
    const mid = runRpc(e, e.ctx('joiner'), 'request_membership', { p_facility_code: fac(0).code, p_role: 'pharmacist' }) as string;
    expect(e.ctx('joiner').facilityId).toBeNull();
    expect(() => runRpc(e, e.ctx('joiner'), 'decide_membership', { p_membership_id: mid, p_approve: true })).toThrow();
    rpc('h1admin', 'decide_membership', { p_membership_id: mid, p_approve: true });
    expect(e.ctx('joiner').facilityId).toBe(fac(0).id);
    expect(e.ctx('joiner').membershipRole).toBe('pharmacist');
  });
});
