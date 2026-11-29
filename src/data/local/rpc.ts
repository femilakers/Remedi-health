/**
 * TypeScript ports of the SQL SECURITY DEFINER functions, used in demonstration mode.
 * Keep behaviour aligned with supabase/migrations/20261128000200_functions.sql.
 */
import type { MedicineBatch, MembershipRole, RedistributionRequest, ReportStatus, TxType, UUID } from '@/types/domain';
import { AppError, type RpcName } from '../store';
import { Engine, isoWeek, uuid, type Ctx } from './engine';
import { MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION, CONSUMPTION_WINDOW_DAYS } from '@/domain/constants';
import { daysToExpiry } from '@/domain/expiry';
import { todayISO } from '@/domain/dates';
import { hasOpenQualityReport, projectedUnused } from '@/domain/eligibility';

type Args = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const nul = (v: unknown) => (str(v) === '' ? null : str(v));
const fail = (msg: string, code?: string): never => { throw new AppError(msg, code); };
const now = () => new Date().toISOString();

const ADMIN_PHARM: MembershipRole[] = ['hospital_admin', 'pharmacist'];

export function runRpc(e: Engine, c: Ctx, fn: RpcName, a: Args): unknown {
  if (!c.uid && fn !== 'platform_stats') fail('Not authenticated');
  const uid = c.uid;
  const db = e.db;

  const ownBatch = (id: unknown): MedicineBatch => {
    const b = db.medicine_batches.find((x) => x.id === id);
    if (!b || b.facility_id !== c.facilityId) fail('Batch not found in your facility');
    return b!;
  };

  const committed = (batchId: UUID) =>
    db.surplus_listings.filter((l) => l.batch_id === batchId && l.status === 'open').reduce((s, l) => s + l.quantity_available, 0) +
    db.redistribution_requests
      .filter((r) => r.status === 'approved' && db.surplus_listings.find((l) => l.id === r.listing_id)?.batch_id === batchId &&
        !db.transfer_records.some((t) => t.request_id === r.id))
      .reduce((s, r) => s + (r.quantity_approved ?? 0), 0);

  const assertEligible = (b: MedicineBatch) => {
    const m = db.medicines.find((x) => x.id === b.medicine_id)!;
    const days = daysToExpiry(b.expiry_date);
    if (b.status !== 'active') fail(`Batch is not eligible: status is ${b.status}`);
    if (days < 0) fail('Batch is not eligible: it has expired');
    if (days < MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION)
      fail(`Batch is not eligible: at least ${MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION} days of shelf life are required (${days} remaining)`);
    if (!b.storage_compliant) fail('Batch is not eligible: storage conditions are not confirmed as compliant');
    if (hasOpenQualityReport(b, [m.name, m.generic_name], db.quality_reports))
      fail('Batch is not eligible: an open quality report exists for this batch');
  };

  const tx = (b: MedicineBatch, type: string, change: number, after: number, reason: string | null, ref: UUID | null = null) => {
    db.inventory_transactions.push({
      id: uuid(), facility_id: b.facility_id, medicine_id: b.medicine_id, batch_id: b.id,
      tx_type: type as TxType, quantity_change: change, quantity_after: after, reason, reference_id: ref, performed_by: uid, created_at: now(),
    });
  };

  switch (fn) {
    // ------------------------------------------------------------ facilities & membership
    case 'register_facility': {
      if (db.facility_memberships.some((m) => m.user_id === uid && (m.status === 'active' || m.status === 'pending')))
        fail('You already belong to, or have requested to join, a facility');
      const name = str(a.p_name);
      if (name.length < 3) fail('Facility name must be at least 3 characters');
      if (!['hospital', 'pharmacy', 'primary_health_centre', 'clinic'].includes(str(a.p_type))) fail('Invalid facility type');
      if (str(a.p_state).length < 2) fail('State is required');
      const code = 'NG-' + uuid().replace(/-/g, '').slice(0, 6).toUpperCase();
      const f = e.rawInsert('facilities', {
        code, name, facility_type: str(a.p_type) as never, state: str(a.p_state), lga: nul(a.p_lga), address: nul(a.p_address),
        license_number: nul(a.p_license), contact_email: nul(a.p_email), contact_phone: nul(a.p_phone), verification_status: 'pending',
        verification_note: null, verified_at: null, verified_by: null, is_demo: false, created_by: uid,
      }, uid);
      e.rawInsert('facility_memberships', { user_id: uid!, facility_id: f.id, role: 'hospital_admin', status: 'active', approved_by: null, approved_at: now() }, uid);
      const p = c.profile!;
      e.rawUpdate('profiles', p.id, { facility_id: f.id, role: p.role === 'platform_admin' || p.role === 'clinical_reviewer' ? p.role : 'hospital_admin' }, uid);
      e.notifyRole(['platform_admin'], 'system', 'info', 'Facility awaiting verification', `${name} has registered and is awaiting verification.`,
        '/facilities', 'facility', f.id, `facility-registered-${f.id}`);
      return f.id;
    }
    case 'request_membership': {
      const role = str(a.p_role) as MembershipRole;
      if (!['pharmacist', 'facility_staff', 'clinical_reviewer'].includes(role))
        fail('You can request the pharmacist, facility staff or clinical reviewer role');
      const f = db.facilities.find((x) => x.code === str(a.p_facility_code).toUpperCase());
      if (!f) fail('No facility found with that code');
      if (db.facility_memberships.some((m) => m.user_id === uid && (m.status === 'active' || m.status === 'pending')))
        fail('You already belong to, or have requested to join, a facility');
      const existing = db.facility_memberships.find((m) => m.user_id === uid && m.facility_id === f!.id);
      const m = existing
        ? e.rawUpdate('facility_memberships', existing.id, { role, status: 'pending', approved_by: null, approved_at: null }, uid)
        : e.rawInsert('facility_memberships', { user_id: uid!, facility_id: f!.id, role, status: 'pending', approved_by: null, approved_at: null }, uid);
      e.notifyFacility(f!.id, ['hospital_admin'], 'membership', 'info', 'New membership request',
        `A user has requested to join as ${role.replace(/_/g, ' ')}.`, '/facility', 'membership', m.id, `membership-${m.id}`);
      return m.id;
    }
    case 'decide_membership': {
      const m = db.facility_memberships.find((x) => x.id === a.p_membership_id);
      if (!m) fail('Membership not found');
      if (!(Engine.isPlatformAdmin(c) || (c.facilityId === m!.facility_id && Engine.hasRole(c, ['hospital_admin']))))
        fail('Only the facility administrator can decide membership requests');
      if (m!.user_id === uid) fail('You cannot approve your own membership');
      const approve = !!a.p_approve;
      e.rawUpdate('facility_memberships', m!.id, { status: approve ? 'active' : 'revoked', approved_by: uid, approved_at: now() }, uid);
      const p = db.profiles.find((x) => x.id === m!.user_id);
      if (p) {
        if (approve) e.rawUpdate('profiles', p.id, { facility_id: m!.facility_id, role: p.role === 'platform_admin' ? p.role : m!.role }, uid);
        else if (p.facility_id === m!.facility_id) e.rawUpdate('profiles', p.id, { facility_id: null }, uid);
      }
      e.notifyUser(m!.user_id, m!.facility_id, 'membership', 'info', approve ? 'Membership approved' : 'Membership not approved', null, '/',
        'membership', m!.id, `membership-decision-${m!.id}`);
      return null;
    }
    case 'set_facility_verification': {
      if (!Engine.isPlatformAdmin(c)) fail('Only platform administrators can verify facilities');
      const status = str(a.p_status);
      if (!['pending', 'verified', 'rejected', 'suspended'].includes(status)) fail('Invalid status');
      const f = db.facilities.find((x) => x.id === a.p_facility_id);
      if (!f) fail('Facility not found');
      e.rawUpdate('facilities', f!.id, {
        verification_status: status as never, verification_note: nul(a.p_note),
        verified_at: status === 'verified' ? now() : f!.verified_at, verified_by: status === 'verified' ? uid : f!.verified_by,
      }, uid);
      if (status === 'rejected' || status === 'suspended') {
        for (const l of db.surplus_listings.filter((x) => x.facility_id === f!.id && (x.status === 'open' || x.status === 'reserved')))
          e.rawUpdate('surplus_listings', l.id, { status: 'withdrawn' }, uid);
      }
      e.notifyFacility(f!.id, ['hospital_admin'], 'system', status === 'verified' ? 'info' : 'warning', `Facility verification: ${status}`,
        nul(a.p_note), '/facility', 'facility', f!.id, `facility-verification-${f!.id}-${status}`);
      return null;
    }

    // ------------------------------------------------------------ inventory
    case 'add_medicine_batch': {
      const m = db.medicines.find((x) => x.id === a.p_medicine_id);
      if (!m || m.facility_id !== c.facilityId) fail('Medicine not found in your facility');
      if (!Engine.hasRole(c, ['hospital_admin', 'pharmacist', 'facility_staff'])) fail('You do not have permission to receive stock');
      const batchNumber = str(a.p_batch_number);
      const qty = Number(a.p_quantity);
      const expiry = str(a.p_expiry);
      const mfg = nul(a.p_manufacturing);
      if (!batchNumber) fail('Batch number is required');
      if (!Number.isInteger(qty) || qty < 0) fail('Quantity must be zero or more');
      if (!expiry) fail('Expiry date is required');
      if (mfg && mfg >= expiry) fail('Manufacturing date must be before expiry date');
      if (db.medicine_batches.some((b) => b.medicine_id === m!.id && b.batch_number === batchNumber))
        fail('A record with these details already exists.', '23505');
      const b = e.rawInsert('medicine_batches', {
        medicine_id: m!.id, facility_id: m!.facility_id, batch_number: batchNumber, supplier: nul(a.p_supplier),
        manufacturer: nul(a.p_manufacturer) ?? m!.manufacturer, quantity: qty, manufacturing_date: mfg, expiry_date: expiry,
        storage_compliant: a.p_storage_compliant !== false, status: qty === 0 ? 'depleted' : 'active', status_reason: null,
        received_via_transfer_id: null, created_by: uid,
      }, uid);
      if (qty > 0) tx(b, 'receipt', qty, qty, 'Batch received');
      return b.id;
    }
    case 'record_stock_movement': {
      const b = ownBatch(a.p_batch_id);
      const type = str(a.p_type);
      const qty = Number(a.p_quantity);
      const reason = nul(a.p_reason);
      if (!['receipt', 'dispense', 'adjustment', 'disposal'].includes(type)) fail('Unsupported movement type');
      if ((type === 'adjustment' || type === 'disposal') && !Engine.hasRole(c, ADMIN_PHARM))
        fail(`Only pharmacists and facility administrators can record ${type} movements`);
      if (!Engine.hasRole(c, ['hospital_admin', 'pharmacist', 'facility_staff'])) fail('You do not have permission to record stock movements');
      if (!Number.isInteger(qty) || qty === 0) fail('Quantity must be a non-zero whole number');
      if (type !== 'adjustment' && qty < 0) fail('Quantity must be positive');
      if ((type === 'adjustment' || type === 'disposal') && !reason) fail(`A reason is required for ${type} movements`);
      const change = type === 'receipt' || type === 'adjustment' ? qty : -qty;
      const next = b.quantity + change;
      if (next < 0) fail(`Insufficient stock: batch ${b.batch_number} has ${b.quantity} units`);
      if (type === 'receipt' && (b.status === 'recalled' || b.status === 'disposed')) fail(`Cannot receive stock into a ${b.status} batch`);
      let fefo: string | null = null;
      if (type === 'dispense') {
        if (['quarantined', 'recalled', 'damaged', 'disposed'].includes(b.status)) fail(`Cannot dispense from a ${b.status} batch`);
        if (daysToExpiry(b.expiry_date) < 0) fail('Cannot dispense from an expired batch');
        const earlier = db.medicine_batches
          .filter((x) => x.medicine_id === b.medicine_id && x.id !== b.id && x.status === 'active' && x.quantity > 0 &&
            x.expiry_date >= todayISO() && x.expiry_date < b.expiry_date)
          .sort((x, y) => x.expiry_date.localeCompare(y.expiry_date))[0];
        fefo = earlier?.batch_number ?? null;
        if (fefo && !reason) fail(`FEFO: batch ${fefo} expires earlier. Provide a reason to dispense out of order.`);
      }
      const held = committed(b.id);
      if (change < 0 && next < held)
        fail(`${held} units of this batch are committed to redistribution. Withdraw or reduce the listing first.`);
      const status =
        type === 'disposal' && next === 0 ? 'disposed'
          : next === 0 && b.status === 'active' ? 'depleted'
            : next > 0 && b.status === 'depleted' ? 'active' : b.status;
      e.rawUpdate('medicine_batches', b.id, { quantity: next, status }, uid);
      tx(b, type, change, next, reason);
      return { quantity_after: next, fefo_override: !!fefo };
    }
    case 'set_batch_status': {
      const b = ownBatch(a.p_batch_id);
      if (!Engine.hasRole(c, ADMIN_PHARM)) fail('Only pharmacists and facility administrators can change batch status');
      const status = str(a.p_status) as MedicineBatch['status'];
      if (!['active', 'quarantined', 'recalled', 'damaged'].includes(status)) fail('Invalid batch status');
      if (b.status === 'disposed') fail('Disposed batches cannot change status');
      const reason = nul(a.p_reason);
      if (status !== 'active' && !reason) fail('A reason is required');
      const compliant = typeof a.p_storage_compliant === 'boolean' ? a.p_storage_compliant : b.storage_compliant;
      e.rawUpdate('medicine_batches', b.id, {
        status: status === 'active' && b.quantity === 0 ? 'depleted' : status, status_reason: reason, storage_compliant: compliant,
      }, uid);
      if (status !== 'active' || !compliant) {
        for (const r of db.redistribution_requests) {
          const l = db.surplus_listings.find((x) => x.id === r.listing_id);
          if (l?.batch_id === b.id && (r.status === 'pending' || r.status === 'approved') && !db.transfer_records.some((t) => t.request_id === r.id)) {
            e.rawUpdate('redistribution_requests', r.id, {
              status: 'cancelled', review_notes: (r.review_notes ? r.review_notes + '\n' : '') + 'Cancelled automatically: source batch became ineligible.',
            }, uid);
            e.notifyFacility(r.requesting_facility_id, ADMIN_PHARM, 'request_decision', 'warning', 'Redistribution request cancelled',
              'The source batch is no longer eligible for redistribution.', '/redistribution', 'redistribution_request', r.id, `request-autocancel-${r.id}`);
          }
        }
        for (const l of db.surplus_listings.filter((x) => x.batch_id === b.id && (x.status === 'open' || x.status === 'reserved')))
          e.rawUpdate('surplus_listings', l.id, { status: 'withdrawn' }, uid);
      }
      return null;
    }

    // ------------------------------------------------------------ redistribution
    case 'create_surplus_listing': {
      const b = ownBatch(a.p_batch_id);
      if (!Engine.hasRole(c, ADMIN_PHARM)) fail('Only pharmacists and facility administrators can list surplus');
      if (!e.facilityVerified(b.facility_id)) fail('Your facility must be verified before listing surplus');
      assertEligible(b);
      const qty = Number(a.p_quantity);
      if (!Number.isInteger(qty) || qty <= 0) fail('Quantity must be a positive whole number');
      const free = b.quantity - committed(b.id);
      if (qty > free) fail(`Only ${free} uncommitted units are available in this batch`);
      const m = db.medicines.find((x) => x.id === b.medicine_id)!;
      const since = Date.now() - CONSUMPTION_WINDOW_DAYS * 86400000;
      const dispensed = db.inventory_transactions
        .filter((t) => t.medicine_id === m.id && t.tx_type === 'dispense' && Date.parse(t.created_at) >= since)
        .reduce((s, t) => s - t.quantity_change, 0);
      const earlier = db.medicine_batches
        .filter((x) => x.medicine_id === m.id && x.id !== b.id && x.status === 'active' && x.expiry_date >= todayISO() && x.expiry_date < b.expiry_date)
        .reduce((s, x) => s + x.quantity, 0);
      const unused = projectedUnused({
        batchQuantity: b.quantity, daysToExpiry: daysToExpiry(b.expiry_date),
        avgDailyConsumption: dispensed / CONSUMPTION_WINDOW_DAYS, earlierExpiringStock: earlier,
      });
      const l = e.rawInsert('surplus_listings', {
        facility_id: b.facility_id, batch_id: b.id, medicine_id: m.id, medicine_name: m.name, generic_name: m.generic_name,
        category: m.category, dosage_form: m.dosage_form, strength: m.strength, batch_number: b.batch_number,
        manufacturer: b.manufacturer ?? m.manufacturer, expiry_date: b.expiry_date, storage_requirements: m.storage_requirements,
        requires_cold_chain: m.requires_cold_chain, quantity_listed: qty, quantity_available: qty, projected_unused_at_listing: unused,
        notes: nul(a.p_notes), status: 'open', listed_by: uid, listed_at: now(),
      }, uid);
      return l.id;
    }
    case 'withdraw_surplus_listing': {
      const l = db.surplus_listings.find((x) => x.id === a.p_listing_id);
      if (!l || l.facility_id !== c.facilityId) fail('Listing not found in your facility');
      if (!Engine.hasRole(c, ADMIN_PHARM)) fail('Permission denied');
      if (l!.status !== 'open' && l!.status !== 'reserved') fail(`Listing is already ${l!.status}`);
      for (const r of db.redistribution_requests.filter((x) => x.listing_id === l!.id && (x.status === 'pending' || x.status === 'approved') &&
        !db.transfer_records.some((t) => t.request_id === x.id))) {
        e.rawUpdate('redistribution_requests', r.id, {
          status: 'cancelled', review_notes: (r.review_notes ? r.review_notes + '\n' : '') + 'Cancelled: listing withdrawn by supplying facility.',
        }, uid);
        e.notifyFacility(r.requesting_facility_id, ADMIN_PHARM, 'request_decision', 'warning', 'Redistribution request cancelled',
          'The supplying facility withdrew the listing.', '/redistribution', 'redistribution_request', r.id, `request-withdrawn-${r.id}`);
      }
      e.rawUpdate('surplus_listings', l!.id, { status: 'withdrawn' }, uid);
      return null;
    }
    case 'request_redistribution': {
      if (!c.facilityId) fail('You must belong to a facility');
      if (!Engine.hasRole(c, ADMIN_PHARM)) fail('Only pharmacists and facility administrators can request medicines');
      if (!e.facilityVerified(c.facilityId)) fail('Your facility must be verified before requesting medicines');
      const l = db.surplus_listings.find((x) => x.id === a.p_listing_id);
      if (!l || l.status !== 'open') fail('Listing is not open');
      if (l!.facility_id === c.facilityId) fail('You cannot request your own listing');
      if (daysToExpiry(l!.expiry_date) < MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION) fail('Listing no longer has enough remaining shelf life');
      const qty = Number(a.p_quantity);
      if (!Number.isInteger(qty) || qty <= 0) fail('Quantity must be a positive whole number');
      if (qty > l!.quantity_available) fail(`Only ${l!.quantity_available} units are available`);
      const reason = str(a.p_reason);
      if (reason.length < 10) fail('Please give a reason of at least 10 characters');
      const r = e.rawInsert('redistribution_requests', {
        listing_id: l!.id, requesting_facility_id: c.facilityId!, supplying_facility_id: l!.facility_id, quantity_requested: qty,
        quantity_approved: null, reason, status: 'pending', regulatory_confirmation: false, requested_by: uid, reviewed_by: null,
        reviewed_at: null, review_notes: null,
      }, uid);
      e.notifyFacility(l!.facility_id, ADMIN_PHARM, 'redistribution_request', 'info', 'New redistribution request',
        `${qty} units of ${l!.medicine_name} (batch ${l!.batch_number}) requested.`, '/redistribution', 'redistribution_request', r.id, `request-new-${r.id}`);
      return r.id;
    }
    case 'review_redistribution_request': {
      const r = db.redistribution_requests.find((x) => x.id === a.p_request_id);
      if (!r || r.supplying_facility_id !== c.facilityId) fail('Request not found');
      if (!Engine.hasRole(c, ADMIN_PHARM)) fail('Permission denied');
      if (r!.status !== 'pending') fail(`Request is already ${r!.status}`);
      const approve = !!a.p_approve;
      const notes = nul(a.p_notes);
      if (!approve) {
        e.rawUpdate('redistribution_requests', r!.id, { status: 'rejected', reviewed_by: uid, reviewed_at: now(), review_notes: notes }, uid);
      } else {
        if (a.p_regulatory_confirmation !== true) fail('Confirm that professional and regulatory approval for this transfer has been obtained');
        if (!e.facilityVerified(r!.requesting_facility_id)) fail('Requesting facility is not verified');
        const l = db.surplus_listings.find((x) => x.id === r!.listing_id)!;
        if (l.status !== 'open') fail('Listing is no longer open');
        assertEligible(db.medicine_batches.find((x) => x.id === l.batch_id)!);
        const qty = a.p_quantity_approved == null || a.p_quantity_approved === '' ? r!.quantity_requested : Number(a.p_quantity_approved);
        if (!Number.isInteger(qty) || qty <= 0 || qty > r!.quantity_requested) fail('Approved quantity must be between 1 and the requested quantity');
        if (qty > l.quantity_available) fail(`Only ${l.quantity_available} units remain on the listing`);
        e.rawUpdate('surplus_listings', l.id, { quantity_available: l.quantity_available - qty, status: l.quantity_available - qty === 0 ? 'reserved' : l.status }, uid);
        e.rawUpdate('redistribution_requests', r!.id, {
          status: 'approved', quantity_approved: qty, regulatory_confirmation: true, reviewed_by: uid, reviewed_at: now(), review_notes: notes,
        }, uid);
      }
      e.notifyFacility(r!.requesting_facility_id, ADMIN_PHARM, 'request_decision', approve ? 'info' : 'warning',
        `Redistribution request ${approve ? 'approved' : 'rejected'}`, notes, '/redistribution', 'redistribution_request', r!.id, `request-decision-${r!.id}`);
      return null;
    }
    case 'cancel_redistribution_request': {
      const r = db.redistribution_requests.find((x) => x.id === a.p_request_id);
      if (!r || r.requesting_facility_id !== c.facilityId) fail('Request not found');
      if (!Engine.hasRole(c, ADMIN_PHARM)) fail('Permission denied');
      if ((r!.status !== 'pending' && r!.status !== 'approved') || db.transfer_records.some((t) => t.request_id === r!.id))
        fail('This request can no longer be cancelled');
      if (r!.status === 'approved') {
        const l = db.surplus_listings.find((x) => x.id === r!.listing_id)!;
        if (l.status === 'open' || l.status === 'reserved')
          e.rawUpdate('surplus_listings', l.id, { quantity_available: l.quantity_available + (r!.quantity_approved ?? 0), status: 'open' }, uid);
      }
      e.rawUpdate('redistribution_requests', r!.id, { status: 'cancelled' }, uid);
      e.notifyFacility(r!.supplying_facility_id, ADMIN_PHARM, 'request_decision', 'info', 'Redistribution request cancelled by requester', null,
        '/redistribution', 'redistribution_request', r!.id, `request-cancel-${r!.id}`);
      return null;
    }
    case 'dispatch_transfer': {
      const r = db.redistribution_requests.find((x) => x.id === a.p_request_id) as RedistributionRequest | undefined;
      if (!r || r.supplying_facility_id !== c.facilityId) fail('Request not found');
      if (!Engine.hasRole(c, ADMIN_PHARM)) fail('Permission denied');
      if (r!.status !== 'approved') fail('Only approved requests can be dispatched');
      if (db.transfer_records.some((t) => t.request_id === r!.id)) fail('Already dispatched');
      const l = db.surplus_listings.find((x) => x.id === r!.listing_id)!;
      const b = db.medicine_batches.find((x) => x.id === l.batch_id)!;
      assertEligible(b);
      const qty = r!.quantity_approved!;
      if (b.quantity < qty) fail(`Batch has only ${b.quantity} units`);
      const next = b.quantity - qty;
      e.rawUpdate('medicine_batches', b.id, { quantity: next, status: next === 0 ? 'depleted' : b.status }, uid);
      const t = e.rawInsert('transfer_records', {
        request_id: r!.id, listing_id: l.id, from_facility_id: r!.supplying_facility_id, to_facility_id: r!.requesting_facility_id,
        source_batch_id: b.id, destination_batch_id: null, medicine_name: l.medicine_name, batch_number: b.batch_number,
        expiry_date: b.expiry_date, quantity: qty, status: 'in_transit', condition_on_arrival: null, notes: nul(a.p_notes),
        dispatched_by: uid, dispatched_at: now(), received_by: null, received_at: null,
      }, uid);
      tx(b, 'transfer_out', -qty, next, 'Redistribution transfer dispatched', t.id);
      const others = db.redistribution_requests.some((x) => x.listing_id === l.id && x.id !== r!.id &&
        (x.status === 'pending' || x.status === 'approved') && !db.transfer_records.some((tt) => tt.request_id === x.id));
      if (l.quantity_available === 0 && !others) e.rawUpdate('surplus_listings', l.id, { status: 'closed' }, uid);
      e.notifyFacility(r!.requesting_facility_id, ADMIN_PHARM, 'transfer', 'info', 'Transfer dispatched',
        `${qty} units of ${l.medicine_name} are in transit.`, '/redistribution', 'transfer', t.id, `transfer-dispatched-${t.id}`);
      return t.id;
    }
    case 'receive_transfer': {
      const t = db.transfer_records.find((x) => x.id === a.p_transfer_id);
      if (!t || t.to_facility_id !== c.facilityId) fail('Transfer not found');
      if (!Engine.hasRole(c, ADMIN_PHARM)) fail('Permission denied');
      if (t!.status !== 'in_transit') fail(`Transfer is already ${t!.status}`);
      const cond = str(a.p_condition);
      if (cond !== 'good' && cond !== 'damaged') fail('Condition must be good or damaged');
      const src = db.medicine_batches.find((x) => x.id === t!.source_batch_id)!;
      const sm = db.medicines.find((x) => x.id === src.medicine_id)!;
      let med = db.medicines.find((x) => x.facility_id === t!.to_facility_id && x.name === sm.name && x.strength === sm.strength && x.dosage_form === sm.dosage_form);
      if (!med) {
        med = e.rawInsert('medicines', {
          facility_id: t!.to_facility_id, name: sm.name, generic_name: sm.generic_name, brand_name: sm.brand_name, category: sm.category,
          dosage_form: sm.dosage_form, strength: sm.strength, manufacturer: sm.manufacturer, unit: sm.unit,
          storage_requirements: sm.storage_requirements, requires_cold_chain: sm.requires_cold_chain, min_stock_threshold: 0,
          archived: false, created_by: uid,
        }, uid);
      }
      let dest = db.medicine_batches.find((x) => x.medicine_id === med!.id && x.batch_number === src.batch_number);
      let next: number;
      if (dest) {
        next = dest.quantity + t!.quantity;
        e.rawUpdate('medicine_batches', dest.id, {
          quantity: next,
          status: cond === 'damaged' ? 'damaged' : dest.status === 'depleted' ? 'active' : dest.status,
          status_reason: cond === 'damaged' ? 'Received damaged via transfer' : dest.status_reason,
        }, uid);
      } else {
        next = t!.quantity;
        dest = e.rawInsert('medicine_batches', {
          medicine_id: med.id, facility_id: t!.to_facility_id, batch_number: src.batch_number, supplier: 'Redistribution network',
          manufacturer: src.manufacturer, quantity: next, manufacturing_date: src.manufacturing_date, expiry_date: src.expiry_date,
          status: cond === 'damaged' ? 'damaged' : 'active', status_reason: cond === 'damaged' ? 'Received damaged via transfer' : null,
          storage_compliant: cond === 'good', received_via_transfer_id: t!.id, created_by: uid,
        }, uid);
      }
      tx(dest, 'transfer_in', t!.quantity, next, `Redistribution transfer received (${cond})`, t!.id);
      e.rawUpdate('transfer_records', t!.id, {
        status: 'received', destination_batch_id: dest.id, condition_on_arrival: cond as 'good' | 'damaged', received_by: uid, received_at: now(),
        notes: [t!.notes, nul(a.p_notes)].filter(Boolean).join('\n') || null,
      }, uid);
      e.rawUpdate('redistribution_requests', t!.request_id, { status: 'fulfilled' }, uid);
      e.notifyFacility(t!.from_facility_id, ADMIN_PHARM, 'transfer', cond === 'damaged' ? 'warning' : 'info', `Transfer received (${cond})`,
        `${t!.quantity} units of ${t!.medicine_name} received.`, '/redistribution', 'transfer', t!.id, `transfer-received-${t!.id}`);
      return dest.id;
    }

    // ------------------------------------------------------------ scheduled checks
    case 'refresh_alerts': {
      const fac = c.facilityId;
      if (!fac) return 0;
      let count = 0;
      for (const b of db.medicine_batches) {
        if (b.facility_id !== fac || b.quantity <= 0 || b.status === 'depleted' || b.status === 'disposed') continue;
        const days = daysToExpiry(b.expiry_date);
        const band = days < 0 ? 'expired' : days <= 7 ? '7d' : days <= 30 ? '30d' : days <= 60 ? '60d' : days <= 90 ? '90d' : null;
        if (!band) continue;
        const existing = db.expiry_alerts.find((x) => x.batch_id === b.id && x.band === band);
        if (existing) Object.assign(existing, { days_to_expiry: days, quantity: b.quantity, resolved_at: null });
        else db.expiry_alerts.push({ id: uuid(), facility_id: fac, batch_id: b.id, band, days_to_expiry: days, quantity: b.quantity, created_at: now(), resolved_at: null });
        count++;
        if (band === 'expired' || band === '7d' || band === '30d') {
          const m = db.medicines.find((x) => x.id === b.medicine_id)!;
          e.notifyFacility(fac, null, band === 'expired' ? 'expired' : 'expiry', band === '30d' ? 'warning' : 'critical',
            band === 'expired' ? `${m.name} batch ${b.batch_number} has expired` : `${m.name} batch ${b.batch_number} expires in ${days} days`,
            `${b.quantity} units affected. Review using FEFO or quarantine for disposal.`, `/inventory/${m.id}`, 'batch', b.id, `expiry-${b.id}-${band}`);
        }
      }
      for (const al of db.expiry_alerts) {
        const b = db.medicine_batches.find((x) => x.id === al.batch_id);
        if (al.facility_id === fac && !al.resolved_at && (!b || b.quantity === 0 || b.status === 'depleted' || b.status === 'disposed')) al.resolved_at = now();
      }
      const today = todayISO();
      for (const m of db.medicines) {
        if (m.facility_id !== fac || m.archived || m.min_stock_threshold <= 0) continue;
        const usable = db.medicine_batches.filter((b) => b.medicine_id === m.id && b.status === 'active' && b.expiry_date >= today)
          .reduce((s, b) => s + b.quantity, 0);
        if (usable < m.min_stock_threshold) {
          e.notifyFacility(fac, null, 'low_stock', 'warning', `${m.name} is below minimum stock`,
            `${usable} usable units on hand; threshold is ${m.min_stock_threshold}.`, `/inventory/${m.id}`, 'medicine', m.id,
            `low-stock-${m.id}-${isoWeek(new Date())}`);
          count++;
        }
      }
      return count;
    }

    // ------------------------------------------------------------ reports & reviews
    case 'update_report_status': {
      if (!Engine.isReviewer(c)) fail('Only clinical reviewers and platform administrators can review reports');
      const kind = str(a.p_kind);
      const status = str(a.p_status) as ReportStatus;
      if (!['submitted', 'under_review', 'info_required', 'escalated', 'closed'].includes(status)) fail('Invalid status');
      const note = str(a.p_note);
      if (note.length < 2) fail('A review note is required');
      const table = kind === 'quality' ? 'quality_reports' : kind === 'adr' ? 'adr_reports' : fail('Unknown report kind');
      const rep = (db[table] as { id: string; status: ReportStatus; facility_id: string; report_number: string; nafdac_escalated: boolean }[])
        .find((x) => x.id === a.p_report_id);
      if (!rep) fail('Report not found');
      const escalate = a.p_escalate_nafdac === true;
      const old = rep!.status;
      e.rawUpdate(table, rep!.id, {
        status, nafdac_escalated: rep!.nafdac_escalated || escalate, ...(escalate && !rep!.nafdac_escalated ? { escalated_at: now() } : {}),
      } as never, uid);
      e.rawInsert('report_followups', { report_kind: kind as never, report_id: rep!.id, facility_id: rep!.facility_id, author_id: uid, note, status_from: old, status_to: status }, uid);
      e.notifyFacility(rep!.facility_id, null, kind === 'adr' ? 'adr_report' : 'quality_report', status === 'info_required' ? 'warning' : 'info',
        `Report ${rep!.report_number} is now ${status.replace(/_/g, ' ')}`, note, '/quality', `${kind}_report`, rep!.id,
        `report-status-${rep!.id}-${status}-${Date.now()}`);
      return null;
    }
    case 'add_report_followup': {
      const kind = str(a.p_kind);
      const table = kind === 'quality' ? 'quality_reports' : kind === 'adr' ? 'adr_reports' : fail('Unknown report kind');
      const rep = (db[table] as { id: string; facility_id: string }[]).find((x) => x.id === a.p_report_id);
      if (!rep) fail('Report not found');
      if (!(Engine.isReviewer(c) || rep!.facility_id === c.facilityId)) fail('Permission denied');
      const note = str(a.p_note);
      if (note.length < 2) fail('Note is required');
      e.rawInsert('report_followups', { report_kind: kind as never, report_id: rep!.id, facility_id: rep!.facility_id, author_id: uid, note, status_from: null, status_to: null }, uid);
      return null;
    }
    case 'review_medication_record': {
      if (!Engine.isReviewer(c)) fail('Only clinical reviewers can review medication records');
      const status = str(a.p_status);
      if (!['under_review', 'info_required', 'completed'].includes(status)) fail('Invalid status');
      const notes = str(a.p_notes);
      if (notes.length < 2) fail('Reviewer notes are required');
      const v = db.medication_reviews.find((x) => x.id === a.p_review_id);
      if (!v) fail('Review not found');
      e.rawUpdate('medication_reviews', v!.id, { status: status as never, reviewer_id: uid, reviewer_notes: notes, reviewed_at: now() }, uid);
      e.notifyFacility(v!.facility_id, null, 'maternal_review', 'info', `Medication review ${status.replace(/_/g, ' ')}`, notes.slice(0, 200),
        '/maternal-safety', 'medication_review', v!.id, `review-status-${v!.id}-${status}`);
      return null;
    }
    case 'platform_stats':
      return {
        facilities_total: db.facilities.length,
        facilities_verified: db.facilities.filter((f) => f.verification_status === 'verified').length,
        open_listings: db.surplus_listings.filter((l) => l.status === 'open').length,
        units_redistributed: db.transfer_records.filter((t) => t.status === 'received').reduce((s, t) => s + t.quantity, 0),
      };
    default:
      return fail(`Unknown operation ${fn}`);
  }
}
