/**
 * Deterministic DEMONSTRATION data generator.
 *
 * Every facility, person, manufacturer and record produced here is fictional. Facility names
 * carry a "(Demo)" suffix and rows are flagged `is_demo` where the schema allows it, so demo
 * records can never be mistaken for real hospital or patient data.
 *
 * Dates are generated relative to `today` so the data always looks current. The same output
 * feeds the in-browser demo store and `npm run seed:sql` (Supabase seed).
 */
import type {
  AdrReport, Facility, InteractionFlag, MaternalSafetyReference, MedicationReview, Medicine, MedicineBatch,
  QualityReport, RedistributionRequest, ReportFollowup, SurplusListing, AppRole, MembershipRole, Tables,
} from '@/types/domain';
import { addDays } from '@/domain/dates';
import { fefoOrder } from '@/domain/expiry';

export type DemoDB = { [K in keyof Tables]: Tables[K][] };

export function emptyDB(): DemoDB {
  return {
    facilities: [], profiles: [], facility_memberships: [], medicines: [], medicine_batches: [],
    inventory_transactions: [], expiry_alerts: [], forecast_records: [], surplus_listings: [],
    redistribution_requests: [], transfer_records: [], maternal_safety_references: [],
    medication_interaction_flags: [], medication_reviews: [], quality_reports: [], adr_reports: [],
    report_followups: [], notifications: [], audit_logs: [],
  };
}

// Small deterministic PRNG (mulberry32)
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeUuid(rand: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${'89ab'[Math.floor(rand() * 4)]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Poisson sample (Knuth) — fine for the small daily rates used here. */
function poisson(rand: () => number, lambda: number): number {
  if (lambda <= 0) return 0;
  if (lambda > 40) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * (rand() + rand() + rand() - 1.5) * 2));
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rand();
  } while (p > L);
  return k - 1;
}

const ts = (date: string, hour = 9, minute = 0) =>
  new Date(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`).toISOString();

const MANUFACTURERS = ['Lumen Pharmaceuticals (Demo)', 'Kestrel Generics (Demo)', 'Baobab Laboratories (Demo)', 'Harmattan Pharma (Demo)'];
const SUPPLIERS = ['Central Medical Stores (Demo)', 'Delta Distribution (Demo)', 'Atlantic Pharma Supply (Demo)'];

interface CatalogItem {
  name: string; generic: string; brand?: string; category: string; form: string; strength: string;
  storage: string; cold?: boolean; min: number; rate: number; seasonal?: 'rainy'; trend?: number;
}

const CATALOG: CatalogItem[] = [
  { name: 'Paracetamol', generic: 'paracetamol', category: 'Analgesic', form: 'Tablet', strength: '500 mg', storage: 'Store below 30°C in a dry place', min: 600, rate: 42 },
  { name: 'Amoxicillin', generic: 'amoxicillin', category: 'Antibiotic', form: 'Capsule', strength: '500 mg', storage: 'Store below 25°C in a dry place', min: 300, rate: 18, trend: 0.15 },
  { name: 'Artemether-Lumefantrine', generic: 'artemether-lumefantrine', category: 'Antimalarial', form: 'Tablet', strength: '20/120 mg', storage: 'Store below 30°C', min: 240, rate: 14, seasonal: 'rainy' },
  { name: 'Oxytocin', generic: 'oxytocin', category: 'Oxytocic', form: 'Injection', strength: '10 IU/mL', storage: 'Refrigerate 2–8°C. Do not freeze.', cold: true, min: 60, rate: 3 },
  { name: 'Magnesium Sulfate', generic: 'magnesium sulfate', category: 'Anticonvulsant', form: 'Injection', strength: '50% w/v', storage: 'Store below 30°C', min: 40, rate: 1.2 },
  { name: 'Ferrous Sulfate', generic: 'ferrous sulfate', category: 'Supplement', form: 'Tablet', strength: '200 mg', storage: 'Store below 30°C in a dry place', min: 500, rate: 30 },
  { name: 'Folic Acid', generic: 'folic acid', category: 'Supplement', form: 'Tablet', strength: '400 mcg', storage: 'Store below 30°C', min: 500, rate: 26 },
  { name: 'Sulfadoxine-Pyrimethamine', generic: 'sulfadoxine-pyrimethamine', category: 'Antimalarial', form: 'Tablet', strength: '500/25 mg', storage: 'Store below 30°C', min: 150, rate: 6, seasonal: 'rainy' },
  { name: 'Metformin', generic: 'metformin', category: 'Antidiabetic', form: 'Tablet', strength: '500 mg', storage: 'Store below 30°C', min: 400, rate: 20, trend: 0.1 },
  { name: 'Amlodipine', generic: 'amlodipine', category: 'Antihypertensive', form: 'Tablet', strength: '5 mg', storage: 'Store below 30°C', min: 300, rate: 15 },
  { name: 'Ceftriaxone', generic: 'ceftriaxone', category: 'Antibiotic', form: 'Injection', strength: '1 g', storage: 'Store below 25°C, protect from light', min: 80, rate: 4 },
  { name: 'Oral Rehydration Salts', generic: 'oral rehydration salts', category: 'Other', form: 'Powder', strength: '20.5 g sachet', storage: 'Store below 30°C in a dry place', min: 200, rate: 9, seasonal: 'rainy' },
];

// Extra items appear only recently (to demonstrate insufficient/preliminary forecasts).
const RECENT_ITEMS: (CatalogItem & { historyDays: number })[] = [
  { name: 'Methyldopa', generic: 'methyldopa', category: 'Antihypertensive', form: 'Tablet', strength: '250 mg', storage: 'Store below 30°C', min: 120, rate: 5, historyDays: 12 },
  { name: 'Misoprostol', generic: 'misoprostol', category: 'Oxytocic', form: 'Tablet', strength: '200 mcg', storage: 'Store below 25°C in original blister', min: 50, rate: 2, historyDays: 45 },
];

const HISTORY_DAYS = 120;

interface DemoPerson { key: string; name: string; email: string; role: AppRole; facility: number | null; membershipRole: MembershipRole | null }
const PEOPLE: DemoPerson[] = [
  { key: 'platform', name: 'Tunde Bakare (Demo)', email: 'platform.admin@demo.remedi-health.local', role: 'platform_admin', facility: null, membershipRole: null },
  { key: 'h1admin', name: 'Adaeze Okafor (Demo)', email: 'hospital.admin@demo.remedi-health.local', role: 'hospital_admin', facility: 0, membershipRole: 'hospital_admin' },
  { key: 'h1pharm', name: 'Ibrahim Sule (Demo)', email: 'pharmacist@demo.remedi-health.local', role: 'pharmacist', facility: 0, membershipRole: 'pharmacist' },
  { key: 'h1staff', name: 'Grace Effiong (Demo)', email: 'staff@demo.remedi-health.local', role: 'facility_staff', facility: 0, membershipRole: 'facility_staff' },
  { key: 'reviewer', name: 'Dr. Ngozi Eze (Demo)', email: 'clinical.reviewer@demo.remedi-health.local', role: 'clinical_reviewer', facility: 1, membershipRole: 'clinical_reviewer' },
  { key: 'h2pharm', name: 'Musa Abdullahi (Demo)', email: 'pharmacist.savannah@demo.remedi-health.local', role: 'pharmacist', facility: 1, membershipRole: 'pharmacist' },
  { key: 'h3pharm', name: 'Blessing Ade (Demo)', email: 'pharmacist.riverside@demo.remedi-health.local', role: 'pharmacist', facility: 2, membershipRole: 'pharmacist' },
];
export const DEMO_PEOPLE = PEOPLE;

export function generateDemoData(today: string, seed = 20261128): DemoDB {
  const rand = prng(seed);
  const id = () => makeUuid(rand);
  const db = emptyDB();
  const start = addDays(today, -HISTORY_DAYS);
  const created = ts(start, 8);

  // --- Facilities -----------------------------------------------------------------------
  const facilitySpecs: [string, Facility['facility_type'], string, string, Facility['verification_status'], number][] = [
    ['Harbourview General Hospital (Demo)', 'hospital', 'Lagos', 'Eti-Osa', 'verified', 1.0],
    ['Savannah Teaching Hospital (Demo)', 'hospital', 'Kano', 'Nassarawa', 'verified', 1.3],
    ['Riverside Community Pharmacy (Demo)', 'pharmacy', 'Rivers', 'Port Harcourt', 'verified', 0.35],
    ['Unity Primary Health Centre (Demo)', 'primary_health_centre', 'FCT', 'Bwari', 'verified', 0.25],
    ['Crestline Specialist Clinic (Demo)', 'clinic', 'Oyo', 'Ibadan North', 'pending', 0.2],
  ];
  const demandScale: number[] = [];
  facilitySpecs.forEach(([name, type, state, lga, status, scale], i) => {
    demandScale.push(scale);
    db.facilities.push({
      id: id(), code: `NG-DEMO0${i + 1}`, name, facility_type: type, state, lga,
      address: `${10 + i * 7} Example Road, ${lga} (fictional address)`,
      license_number: `DEMO-LIC-${1000 + i}`, contact_email: `facility${i + 1}@demo.remedi-health.local`,
      contact_phone: null, verification_status: status,
      verification_note: status === 'pending' ? 'Awaiting licence document review (demo).' : null,
      verified_at: status === 'verified' ? created : null, verified_by: null, is_demo: true, created_by: null,
      created_at: created, updated_at: created,
    });
  });
  const F = db.facilities;

  // --- People (browser demo mode only; Supabase users are created through Auth) -----------
  for (const p of PEOPLE) {
    const uid = id();
    db.profiles.push({
      id: uid, full_name: p.name, email: p.email, role: p.role,
      facility_id: p.facility === null ? null : F[p.facility].id, professional_reg_number: null,
      created_at: created, updated_at: created,
    });
    if (p.facility !== null && p.membershipRole) {
      db.facility_memberships.push({
        id: id(), user_id: uid, facility_id: F[p.facility].id, role: p.membershipRole, status: 'active',
        approved_by: null, approved_at: created, created_at: created,
      });
    }
  }
  const person = (key: string) => db.profiles[PEOPLE.findIndex((p) => p.key === key)];

  // --- Inventory simulation ------------------------------------------------------------
  const addMedicine = (fi: number, c: CatalogItem, createdAt: string): Medicine => {
    const m: Medicine = {
      id: id(), facility_id: F[fi].id, name: c.name, generic_name: c.generic, brand_name: c.brand ?? null,
      category: c.category, dosage_form: c.form, strength: c.strength,
      manufacturer: MANUFACTURERS[Math.floor(rand() * MANUFACTURERS.length)], unit: c.form === 'Injection' ? 'vials' : c.form === 'Powder' ? 'sachets' : 'units',
      storage_requirements: c.storage, requires_cold_chain: !!c.cold,
      min_stock_threshold: Math.max(10, Math.round(c.min * demandScale[fi])), archived: false, created_by: null,
      created_at: createdAt, updated_at: createdAt,
    };
    db.medicines.push(m);
    return m;
  };

  let batchCounter = 100;
  const addBatch = (m: Medicine, qty: number, receivedOn: string, expiry: string, supplier?: string): MedicineBatch => {
    batchCounter++;
    const b: MedicineBatch = {
      id: id(), medicine_id: m.id, facility_id: m.facility_id,
      batch_number: `${m.name.slice(0, 3).toUpperCase()}${String(batchCounter)}D`,
      supplier: supplier ?? SUPPLIERS[Math.floor(rand() * SUPPLIERS.length)], manufacturer: m.manufacturer,
      quantity: qty, manufacturing_date: addDays(expiry, -730), expiry_date: expiry, status: qty > 0 ? 'active' : 'depleted',
      storage_compliant: true, status_reason: null, received_via_transfer_id: null, created_by: null,
      created_at: ts(receivedOn, 8), updated_at: ts(receivedOn, 8),
    };
    db.medicine_batches.push(b);
    if (qty > 0) {
      db.inventory_transactions.push({
        id: id(), facility_id: m.facility_id, medicine_id: m.id, batch_id: b.id, tx_type: 'receipt',
        quantity_change: qty, quantity_after: qty, reason: 'Batch received', reference_id: null, performed_by: null,
        created_at: ts(receivedOn, 8),
      });
    }
    return b;
  };

  const simulate = (m: Medicine, fi: number, c: CatalogItem, fromDay: number) => {
    const rate = c.rate * demandScale[fi];
    const batches: MedicineBatch[] = [];
    // Opening stock: ~45 days of demand, plus a second batch
    batches.push(addBatch(m, Math.round(rate * 30 + 20), addDays(start, fromDay), addDays(today, 40 + Math.floor(rand() * 400))));
    batches.push(addBatch(m, Math.round(rate * 25 + 20), addDays(start, fromDay), addDays(today, 200 + Math.floor(rand() * 400))));
    for (let d = fromDay; d < HISTORY_DAYS; d++) {
      const date = addDays(start, d);
      const dow = new Date(`${date}T12:00:00`).getDay();
      const weekly = dow === 0 ? 0.45 : dow === 6 ? 0.7 : dow === 1 ? 1.2 : 1.05;
      const month = Number(date.slice(5, 7));
      const season = c.seasonal === 'rainy' && month >= 5 && month <= 10 ? 1.35 : 1;
      const trend = 1 + (c.trend ?? 0) * (d / HISTORY_DAYS);
      let demand = poisson(rand, rate * weekly * season * trend);

      // FEFO dispensing from usable batches on that date
      for (const b of fefoOrder(batches, date)) {
        if (demand <= 0) break;
        const take = Math.min(b.quantity, demand);
        b.quantity -= take;
        demand -= take;
        if (b.quantity === 0) b.status = 'depleted';
        db.inventory_transactions.push({
          id: id(), facility_id: m.facility_id, medicine_id: m.id, batch_id: b.id, tx_type: 'dispense',
          quantity_change: -take, quantity_after: b.quantity, reason: null, reference_id: null, performed_by: null,
          created_at: ts(date, 10 + Math.floor(rand() * 7), Math.floor(rand() * 60)),
        });
      }
      // Replenish when usable stock is below ~20 days of demand (not on the very last days)
      const usable = fefoOrder(batches, date).reduce((s, b) => s + b.quantity, 0);
      if (usable < rate * 20 && d < HISTORY_DAYS - 3) {
        batches.push(addBatch(m, Math.round(rate * 45 + 30), addDays(date, 1), addDays(today, 150 + Math.floor(rand() * 500))));
      }
    }
    return batches;
  };

  const medsByFacility: Medicine[][] = [];
  for (let fi = 0; fi < 4; fi++) {
    const list: Medicine[] = [];
    const items = fi < 2 ? CATALOG : CATALOG.filter((_, i) => i % 2 === fi % 2 || i < 3);
    for (const c of items) {
      const m = addMedicine(fi, c, created);
      simulate(m, fi, c, 0);
      list.push(m);
    }
    if (fi === 0) {
      for (const r of RECENT_ITEMS) {
        const m = addMedicine(fi, r, ts(addDays(today, -r.historyDays), 8));
        simulate(m, fi, r, HISTORY_DAYS - r.historyDays);
        list.push(m);
      }
    }
    medsByFacility.push(list);
  }

  // --- Scenario batches (expiry monitoring & redistribution) ---------------------------
  const med = (fi: number, name: string) => medsByFacility[fi].find((m) => m.name === name)!;
  const scenario = (fi: number, name: string, qty: number, expiryInDays: number, receivedDaysAgo = 60) =>
    addBatch(med(fi, name), qty, addDays(today, -receivedDaysAgo), addDays(today, expiryInDays));

  const expiredBatch = scenario(0, 'Amoxicillin', 140, -6, 300);
  scenario(0, 'Ceftriaxone', 35, 5);
  scenario(0, 'Paracetamol', 900, 24);
  const surplus1 = scenario(2, 'Artemether-Lumefantrine', 480, 75); // low-demand pharmacy, near-expiry surplus
  const surplus2 = scenario(3, 'Paracetamol', 1200, 64);
  const surplus3 = scenario(1, 'Oxytocin', 160, 110);
  const surplus4 = scenario(2, 'Amoxicillin', 360, 52);
  const recalled = scenario(1, 'Metformin', 220, 300, 30);
  recalled.status = 'quarantined';
  recalled.status_reason = 'Held pending outcome of quality report (demo).';

  // --- Surplus listings, requests and transfers ----------------------------------------
  const listing = (b: MedicineBatch, qty: number, projected: number, daysAgo: number, notes: string): SurplusListing => {
    const m = db.medicines.find((x) => x.id === b.medicine_id)!;
    const l: SurplusListing = {
      id: id(), facility_id: b.facility_id, batch_id: b.id, medicine_id: m.id, medicine_name: m.name,
      generic_name: m.generic_name, category: m.category, dosage_form: m.dosage_form, strength: m.strength,
      batch_number: b.batch_number, manufacturer: b.manufacturer, expiry_date: b.expiry_date,
      storage_requirements: m.storage_requirements, requires_cold_chain: m.requires_cold_chain,
      quantity_listed: qty, quantity_available: qty, projected_unused_at_listing: projected, notes, status: 'open',
      listed_by: null, listed_at: ts(addDays(today, -daysAgo), 11), updated_at: ts(addDays(today, -daysAgo), 11),
    };
    db.surplus_listings.push(l);
    return l;
  };
  const l1 = listing(surplus1, 400, 380, 9, 'Seasonal surplus; demand lower than projected (demo).');
  const l2 = listing(surplus2, 900, 860, 6, 'Bulk delivery exceeded PHC needs (demo).');
  listing(surplus3, 80, 60, 3, 'Cold-chain maintained; validated fridge log available (demo).');
  const l4 = listing(surplus4, 300, 290, 20, 'Excess from programme delivery (demo).');

  const pharm1 = person('h1pharm');
  const pharm2 = person('h2pharm');
  const pharm3 = person('h3pharm');

  // Pending request: Harbourview requests artemether-lumefantrine from Riverside
  db.redistribution_requests.push({
    id: id(), listing_id: l1.id, requesting_facility_id: F[0].id, supplying_facility_id: F[2].id,
    quantity_requested: 150, quantity_approved: null, reason: 'Rising malaria admissions this month; current stock below threshold (demo).',
    status: 'pending', regulatory_confirmation: false, requested_by: pharm1.id, reviewed_by: null, reviewed_at: null,
    review_notes: null, created_at: ts(addDays(today, -2), 14), updated_at: ts(addDays(today, -2), 14),
  });
  // Approved, awaiting dispatch: Savannah requests paracetamol from Unity PHC
  l2.quantity_available -= 300;
  db.redistribution_requests.push({
    id: id(), listing_id: l2.id, requesting_facility_id: F[1].id, supplying_facility_id: F[3].id,
    quantity_requested: 300, quantity_approved: 300, reason: 'Outpatient demand increase; avoids emergency procurement (demo).',
    status: 'approved', regulatory_confirmation: true, requested_by: pharm2.id, reviewed_by: null,
    reviewed_at: ts(addDays(today, -1), 10), review_notes: 'Approved by supervising pharmacist (demo).',
    created_at: ts(addDays(today, -4), 9), updated_at: ts(addDays(today, -1), 10),
  });
  // Fulfilled transfer: Harbourview received amoxicillin from Riverside
  const reqDone: RedistributionRequest = {
    id: id(), listing_id: l4.id, requesting_facility_id: F[0].id, supplying_facility_id: F[2].id,
    quantity_requested: 200, quantity_approved: 200, reason: 'Stock-out of amoxicillin capsules in paediatric ward (demo).',
    status: 'fulfilled', regulatory_confirmation: true, requested_by: pharm1.id, reviewed_by: pharm3.id,
    reviewed_at: ts(addDays(today, -17), 10), review_notes: 'Approved (demo).',
    created_at: ts(addDays(today, -18), 9), updated_at: ts(addDays(today, -14), 15),
  };
  db.redistribution_requests.push(reqDone);
  l4.quantity_available = 100;
  surplus4.quantity -= 200;
  const tId = id();
  const destMed = med(0, 'Amoxicillin');
  const destBatch = addBatch(destMed, 0, addDays(today, -14), surplus4.expiry_date, 'Redistribution network');
  destBatch.batch_number = surplus4.batch_number;
  destBatch.received_via_transfer_id = tId;
  destBatch.manufacturer = surplus4.manufacturer;
  db.transfer_records.push({
    id: tId, request_id: reqDone.id, listing_id: l4.id, from_facility_id: F[2].id, to_facility_id: F[0].id,
    source_batch_id: surplus4.id, destination_batch_id: destBatch.id, medicine_name: 'Amoxicillin',
    batch_number: surplus4.batch_number, expiry_date: surplus4.expiry_date, quantity: 200, status: 'received',
    condition_on_arrival: 'good', notes: 'Cold box not required; received intact (demo).', dispatched_by: pharm3.id,
    dispatched_at: ts(addDays(today, -16), 9), received_by: pharm1.id, received_at: ts(addDays(today, -14), 15),
  });
  db.inventory_transactions.push(
    { id: id(), facility_id: F[2].id, medicine_id: surplus4.medicine_id, batch_id: surplus4.id, tx_type: 'transfer_out', quantity_change: -200, quantity_after: surplus4.quantity, reason: 'Redistribution transfer dispatched', reference_id: tId, performed_by: pharm3.id, created_at: ts(addDays(today, -16), 9) },
  );
  // Received stock then partially dispensed at Harbourview
  destBatch.quantity = 200;
  destBatch.status = 'active';
  db.inventory_transactions.push(
    { id: id(), facility_id: F[0].id, medicine_id: destMed.id, batch_id: destBatch.id, tx_type: 'transfer_in', quantity_change: 200, quantity_after: 200, reason: 'Redistribution transfer received (good)', reference_id: tId, performed_by: pharm1.id, created_at: ts(addDays(today, -14), 15) },
  );

  // Recorded waste: disposal of part of an expired batch
  expiredBatch.quantity -= 60;
  db.inventory_transactions.push({
    id: id(), facility_id: F[0].id, medicine_id: expiredBatch.medicine_id, batch_id: expiredBatch.id, tx_type: 'disposal',
    quantity_change: -60, quantity_after: expiredBatch.quantity, reason: 'Expired stock sent for approved disposal (demo).',
    reference_id: null, performed_by: pharm1.id, created_at: ts(addDays(today, -3), 16),
  });

  // --- Maternal safety references (demonstration entries citing public sources) --------
  const reviewer = person('reviewer');
  const ref = (r: Partial<MaternalSafetyReference> & Pick<MaternalSafetyReference, 'generic_name' | 'summary'>) =>
    db.maternal_safety_references.push({
      id: id(), drug_class: null, pregnancy_considerations: null, lactation_considerations: null,
      evidence_status: 'unverified', source_title: null, source_publisher: null, source_url: null, last_reviewed_at: null,
      review_status: 'draft', reviewed_by: null, is_demo: true, created_by: null, created_at: created, updated_at: created, ...r,
    });
  for (const r of MATERNAL_REFERENCES) ref({ ...r, last_reviewed_at: r.review_status === 'approved' ? addDays(today, -30) : null, reviewed_by: r.review_status === 'approved' ? reviewer.id : null });
  for (const f of INTERACTION_FLAGS) db.medication_interaction_flags.push({ id: id(), created_at: created, ...f });

  const staff = person('h1staff');
  const review = (r: Partial<MedicationReview> & Pick<MedicationReview, 'medicine_names' | 'concern' | 'flags'>) =>
    db.medication_reviews.push({
      id: id(), facility_id: F[0].id, pregnancy_stage: 'unknown', lactating: false, priority: 'routine', status: 'submitted',
      reviewer_id: null, reviewer_notes: null, reviewed_at: null, created_by: staff.id,
      created_at: ts(addDays(today, -1), 11), updated_at: ts(addDays(today, -1), 11), ...r,
    });
  review({
    medicine_names: ['folic acid', 'sulfadoxine-pyrimethamine'], pregnancy_stage: 'second_trimester', priority: 'urgent',
    concern: 'Antenatal clinic prescription lists folic acid 5 mg alongside IPTp-SP. Please review dosing (demo record, no patient identifiers).',
    flags: [{ type: 'interaction', drugs: ['folic acid', 'sulfadoxine-pyrimethamine'], concern: INTERACTION_FLAGS[0].concern, source: INTERACTION_FLAGS[0].source_title, source_url: INTERACTION_FLAGS[0].source_url }],
  });
  review({
    medicine_names: ['paracetamol'], pregnancy_stage: 'third_trimester', status: 'completed',
    concern: 'Request for reference on analgesic options documented for third trimester (demo).',
    flags: [{ type: 'no_approved_reference', drug: 'paracetamol' }],
    reviewer_id: reviewer.id, reviewed_at: ts(addDays(today, -5), 16),
    reviewer_notes: 'Reference entry is still under review; advised prescriber to consult the cited sources and local protocol (demo).',
    created_at: ts(addDays(today, -7), 10),
  });

  // --- Quality & ADR reports ------------------------------------------------------------
  const q1: QualityReport = {
    id: id(), report_number: 'QR-DEMO-00001', facility_id: F[1].id, category: 'batch_concern', medicine_name: 'Metformin',
    batch_number: recalled.batch_number, manufacturer: recalled.manufacturer, batch_id: recalled.id, quantity_affected: 220,
    description: 'Tablets in several blisters show discolouration and crumbling. Batch quarantined pending review (demo).',
    status: 'under_review', nafdac_escalated: false, escalated_at: null, reported_by: pharm2.id,
    created_at: ts(addDays(today, -8), 13), updated_at: ts(addDays(today, -6), 9),
  };
  const q2: QualityReport = {
    id: id(), report_number: 'QR-DEMO-00002', facility_id: F[0].id, category: 'damaged', medicine_name: 'Ceftriaxone',
    batch_number: null, manufacturer: null, batch_id: null, quantity_affected: 12,
    description: 'Twelve vials received with cracked caps from a delivery (demo).', status: 'closed', nafdac_escalated: false,
    escalated_at: null, reported_by: pharm1.id, created_at: ts(addDays(today, -40), 10), updated_at: ts(addDays(today, -35), 10),
  };
  db.quality_reports.push(q1, q2);
  const adr: AdrReport = {
    id: id(), report_number: 'ADR-DEMO-00001', facility_id: F[0].id, medicine_name: 'Amoxicillin', batch_number: null,
    manufacturer: null, reaction_description: 'Generalised urticarial rash within 2 hours of first dose; resolved after withdrawal (demo).',
    onset_date: addDays(today, -10), severity: 'moderate', outcome: 'recovered', patient_age_group: 'adult', pregnancy_related: false,
    status: 'submitted', nafdac_escalated: false, escalated_at: null, reported_by: pharm1.id,
    created_at: ts(addDays(today, -10), 15), updated_at: ts(addDays(today, -10), 15),
  };
  db.adr_reports.push(adr);
  const fu = (r: Partial<ReportFollowup> & Pick<ReportFollowup, 'report_kind' | 'report_id' | 'facility_id' | 'note'>) =>
    db.report_followups.push({ id: id(), author_id: reviewer.id, status_from: null, status_to: null, created_at: created, ...r });
  fu({ report_kind: 'quality', report_id: q1.id, facility_id: F[1].id, note: 'Photographs requested; batch to remain quarantined (demo).', status_from: 'submitted', status_to: 'under_review', created_at: ts(addDays(today, -6), 9) });
  fu({ report_kind: 'quality', report_id: q2.id, facility_id: F[0].id, note: 'Supplier credited damaged vials; closed (demo).', status_from: 'under_review', status_to: 'closed', created_at: ts(addDays(today, -35), 10) });

  return db;
}

/**
 * Demonstration maternal medication references. Statements are limited to widely published
 * guidance and each cites a public source; entries marked 'under_review' or 'draft' carry no
 * clinical statement. All require verification by a qualified reviewer before real use.
 */
export const MATERNAL_REFERENCES: (Pick<MaternalSafetyReference, 'generic_name' | 'summary' | 'review_status' | 'evidence_status'> &
  Partial<MaternalSafetyReference>)[] = [
  {
    generic_name: 'folic acid', drug_class: 'Vitamin (B9)', review_status: 'approved', evidence_status: 'established',
    summary: 'WHO antenatal care guidance includes daily oral iron and folic acid supplementation for pregnant women to prevent maternal anaemia, puerperal sepsis, low birth weight and preterm birth.',
    pregnancy_considerations: 'See dose recommendations in the cited guideline. Note the interaction flag with sulfadoxine-pyrimethamine regarding high-dose (5 mg) folic acid.',
    source_title: 'WHO recommendations on antenatal care for a positive pregnancy experience (2016)', source_publisher: 'World Health Organization',
    source_url: 'https://www.who.int/publications/i/item/9789241549912',
  },
  {
    generic_name: 'ferrous sulfate', drug_class: 'Iron supplement', review_status: 'approved', evidence_status: 'established',
    summary: 'WHO antenatal care guidance recommends daily oral iron and folic acid supplementation during pregnancy.',
    source_title: 'WHO recommendations on antenatal care for a positive pregnancy experience (2016)', source_publisher: 'World Health Organization',
    source_url: 'https://www.who.int/publications/i/item/9789241549912',
  },
  {
    generic_name: 'sulfadoxine-pyrimethamine', drug_class: 'Antimalarial', review_status: 'approved', evidence_status: 'established',
    summary: 'WHO recommends intermittent preventive treatment in pregnancy with sulfadoxine-pyrimethamine (IPTp-SP) in malaria-endemic areas, starting in the second trimester.',
    pregnancy_considerations: 'Follow the dosing schedule in the cited guideline and national malaria programme guidance.',
    source_title: 'WHO guidelines for malaria', source_publisher: 'World Health Organization',
    source_url: 'https://www.who.int/publications/i/item/guidelines-for-malaria',
  },
  {
    generic_name: 'magnesium sulfate', drug_class: 'Anticonvulsant', review_status: 'approved', evidence_status: 'established',
    summary: 'WHO recommends magnesium sulfate for the prevention of eclampsia in women with severe pre-eclampsia and for the treatment of eclampsia.',
    source_title: 'WHO recommendations for prevention and treatment of pre-eclampsia and eclampsia (2011)', source_publisher: 'World Health Organization',
    source_url: 'https://www.who.int/publications/i/item/9789241548335',
  },
  {
    generic_name: 'oxytocin', drug_class: 'Uterotonic', review_status: 'approved', evidence_status: 'established',
    summary: 'WHO recommends oxytocin as the uterotonic of choice for the prevention of postpartum haemorrhage. It requires cold-chain storage.',
    source_title: 'WHO recommendations: uterotonics for the prevention of postpartum haemorrhage (2018)', source_publisher: 'World Health Organization',
    source_url: 'https://www.who.int/publications/i/item/9789241550420',
  },
  {
    generic_name: 'isotretinoin', drug_class: 'Retinoid', review_status: 'approved', evidence_status: 'established',
    summary: 'Product labelling carries a boxed warning that isotretinoin can cause severe birth defects and is contraindicated in pregnancy.',
    source_title: 'Isotretinoin prescribing information (DailyMed)', source_publisher: 'U.S. National Library of Medicine',
    source_url: 'https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=isotretinoin',
  },
  {
    generic_name: 'warfarin', drug_class: 'Anticoagulant', review_status: 'approved', evidence_status: 'established',
    summary: 'Product labelling warns that warfarin can cause fetal harm; use in pregnancy requires specialist assessment.',
    source_title: 'Warfarin prescribing information (DailyMed)', source_publisher: 'U.S. National Library of Medicine',
    source_url: 'https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=warfarin',
  },
  {
    generic_name: 'paracetamol', drug_class: 'Analgesic', review_status: 'under_review', evidence_status: 'unverified',
    summary: 'Reference entry under clinical review. No summary is shown until a qualified reviewer approves it.',
    source_title: 'Drugs and Lactation Database (LactMed)', source_publisher: 'U.S. National Library of Medicine',
    source_url: 'https://www.ncbi.nlm.nih.gov/books/NBK501922/',
  },
  {
    generic_name: 'methyldopa', drug_class: 'Antihypertensive', review_status: 'draft', evidence_status: 'unverified',
    summary: 'Draft entry awaiting clinical review.',
  },
];

export const INTERACTION_FLAGS: Omit<InteractionFlag, 'id' | 'created_at'>[] = [
  {
    drug_a: 'folic acid', drug_b: 'sulfadoxine-pyrimethamine', review_status: 'approved',
    concern: 'WHO guidance advises that high-dose folic acid (5 mg daily or more) should not be given together with SP for IPTp because it may counteract SP efficacy; the 0.4 mg dose may be used.',
    source_title: 'WHO guidelines for malaria', source_url: 'https://www.who.int/publications/i/item/guidelines-for-malaria',
  },
  {
    drug_a: 'ibuprofen', drug_b: 'warfarin', review_status: 'approved',
    concern: 'Warfarin labelling lists NSAIDs among drugs that increase bleeding risk; concomitant use requires clinical review.',
    source_title: 'Warfarin prescribing information (DailyMed)', source_url: 'https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=warfarin',
  },
];

