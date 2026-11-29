import { describe, expect, it } from 'vitest';
import { expiryBand, daysToExpiry, fefoOrder, planFefoDispense } from '@/domain/expiry';
import { checkBatchEligibility, projectedUnused } from '@/domain/eligibility';
import { forecastDemand, assessSupply, weeklyIndices } from '@/domain/forecasting';
import { addDays, daysBetween } from '@/domain/dates';
import { can } from '@/domain/permissions';
import { redistributionOutcome, stockHistory } from '@/domain/analytics';
import { toCSV } from '@/lib/format';

const T = '2026-11-28';

describe('dates', () => {
  it('counts calendar days like Postgres date subtraction', () => {
    expect(daysBetween('2026-11-28', '2026-12-05')).toBe(7);
    expect(daysBetween('2026-11-28', '2026-11-20')).toBe(-8);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2); // across DST change in many zones
  });
});

describe('expiry bands', () => {
  it.each([
    [-1, 'expired'], [0, '7d'], [7, '7d'], [8, '30d'], [30, '30d'], [31, '60d'], [60, '60d'], [61, '90d'], [90, '90d'], [91, 'safe'],
  ])('%i days -> %s', (d, band) => expect(expiryBand(d)).toBe(band));

  it('computes days to expiry', () => {
    expect(daysToExpiry('2026-12-28', T)).toBe(30);
  });
});

describe('FEFO', () => {
  const batches = [
    { id: 'a', batch_number: 'A', quantity: 10, status: 'active' as const, expiry_date: '2027-06-01' },
    { id: 'b', batch_number: 'B', quantity: 5, status: 'active' as const, expiry_date: '2027-01-01' },
    { id: 'c', batch_number: 'C', quantity: 50, status: 'active' as const, expiry_date: '2026-11-01' }, // expired
    { id: 'd', batch_number: 'D', quantity: 50, status: 'quarantined' as const, expiry_date: '2026-12-15' },
    { id: 'e', batch_number: 'E', quantity: 0, status: 'depleted' as const, expiry_date: '2026-12-10' },
  ];
  it('orders usable batches by earliest expiry and excludes expired / non-active / empty', () => {
    expect(fefoOrder(batches, T).map((b) => b.id)).toEqual(['b', 'a']);
  });
  it('plans a dispense across batches and reports shortfall', () => {
    const plan = planFefoDispense(batches, 12, T);
    expect(plan.allocations.map((x) => [x.batch.id, x.quantity])).toEqual([['b', 5], ['a', 7]]);
    expect(plan.shortfall).toBe(0);
    expect(planFefoDispense(batches, 20, T).shortfall).toBe(5);
  });
});

describe('redistribution eligibility', () => {
  const base = { id: 'x', batch_number: 'BN1', status: 'active' as const, storage_compliant: true, expiry_date: addDays(T, 120) };
  const ctx = { medicineNames: ['Amoxicillin', 'amoxicillin'], qualityReports: [], facility: { verification_status: 'verified' as const }, today: T };

  it('accepts an active, compliant, in-date batch at a verified facility', () => {
    expect(checkBatchEligibility(base, ctx)).toEqual({ eligible: true, reasons: [] });
  });
  it('rejects expired, short-dated, non-active, non-compliant batches', () => {
    expect(checkBatchEligibility({ ...base, expiry_date: addDays(T, -1) }, ctx).reasons).toContain('Batch has expired');
    expect(checkBatchEligibility({ ...base, expiry_date: addDays(T, 29) }, ctx).eligible).toBe(false);
    expect(checkBatchEligibility({ ...base, expiry_date: addDays(T, 30) }, ctx).eligible).toBe(true);
    for (const status of ['recalled', 'damaged', 'quarantined'] as const) {
      expect(checkBatchEligibility({ ...base, status }, ctx).eligible).toBe(false);
    }
    expect(checkBatchEligibility({ ...base, storage_compliant: false }, ctx).eligible).toBe(false);
  });
  it('rejects when the facility is not verified', () => {
    expect(checkBatchEligibility(base, { ...ctx, facility: { verification_status: 'pending' } }).reasons).toContain('Facility is not verified');
  });
  it('rejects when an open quality report matches the batch number and medicine (any facility)', () => {
    const report = { batch_id: null, batch_number: 'bn1', medicine_name: 'AMOXICILLIN', status: 'submitted' as const };
    expect(checkBatchEligibility(base, { ...ctx, qualityReports: [report] }).eligible).toBe(false);
    expect(checkBatchEligibility(base, { ...ctx, qualityReports: [{ ...report, status: 'closed' }] }).eligible).toBe(true);
  });
  it('estimates projected unused stock using FEFO consumption', () => {
    // 2 units/day for 60 days = 120 capacity, minus 50 in earlier batches = 70 -> 100 - 70 = 30 unused
    expect(projectedUnused({ batchQuantity: 100, daysToExpiry: 60, avgDailyConsumption: 2, earlierExpiringStock: 50 })).toBe(30);
    expect(projectedUnused({ batchQuantity: 100, daysToExpiry: 365, avgDailyConsumption: 2, earlierExpiringStock: 0 })).toBe(0);
    expect(projectedUnused({ batchQuantity: 100, daysToExpiry: 60, avgDailyConsumption: 0, earlierExpiringStock: 0 })).toBe(100);
  });
});

describe('forecasting', () => {
  it('refuses to forecast with too little history', () => {
    const r = forecastDemand(Array(20).fill(5));
    expect(r.status).toBe('insufficient_data');
    expect(r.horizons).toEqual([]);
  });
  it('marks forecasts with limited history as preliminary', () => {
    expect(forecastDemand(Array(40).fill(5)).status).toBe('preliminary');
  });
  it('predicts a constant series accurately with a tight interval', () => {
    const r = forecastDemand(Array(120).fill(10));
    expect(r.status).toBe('ok');
    const h30 = r.horizons.find((h) => h.horizon === 30)!;
    expect(h30.predicted).toBeCloseTo(300, 0);
    expect(h30.upper - h30.lower).toBeLessThan(1);
  });
  it('follows an upward trend', () => {
    const series = Array.from({ length: 120 }, (_, i) => 10 + i * 0.2);
    const r = forecastDemand(series);
    const h7 = r.horizons.find((h) => h.horizon === 7)!.predicted;
    expect(h7 / 7).toBeGreaterThan(30); // last observed ~33.8/day; MA would give ~31
  });
  it('detects weekly seasonality indices', () => {
    const series = Array.from({ length: 84 }, (_, i) => (i % 7 === 0 ? 2 : 12));
    const idx = weeklyIndices(series);
    expect(idx[0]).toBeLessThan(0.3);
    expect(idx[1]).toBeGreaterThan(1);
  });
  it('never predicts negative demand and produces a 90-day path', () => {
    const series = Array.from({ length: 100 }, (_, i) => Math.max(0, 50 - i));
    const r = forecastDemand(series);
    expect(r.daily).toHaveLength(90);
    expect(Math.min(...r.daily)).toBeGreaterThanOrEqual(0);
    r.horizons.forEach((h) => expect(h.lower).toBeGreaterThanOrEqual(0));
  });
  it('flags shortages and overstock at risk of expiry', () => {
    const r = forecastDemand(Array(120).fill(10));
    expect(assessSupply(r, 50, 0).priority).toBe('critical');
    expect(assessSupply(r, 200, 0).priority).toBe('high');
    expect(assessSupply(r, 2000, 1500).overstockAtRisk).toBe(600);
    expect(assessSupply(r, 2000, 0).priority).toBe('low');
  });
});

describe('permissions', () => {
  it('matches the role matrix', () => {
    expect(can('facility_staff', 'stock.receive_dispense')).toBe(true);
    expect(can('facility_staff', 'stock.adjust_dispose')).toBe(false);
    expect(can('pharmacist', 'inventory.delete')).toBe(false);
    expect(can('hospital_admin', 'inventory.delete')).toBe(true);
    expect(can('clinical_reviewer', 'maternal.review')).toBe(true);
    expect(can('pharmacist', 'maternal.review')).toBe(false);
    expect(can('platform_admin', 'facility.verify')).toBe(true);
    expect(can(null, 'inventory.view')).toBe(false);
  });
});

describe('analytics', () => {
  it('reconstructs stock history backwards from current totals', () => {
    const tx = (date: string, change: number, type: 'receipt' | 'dispense') =>
      ({ created_at: `${date}T10:00:00`, quantity_change: change, tx_type: type }) as never;
    const h = stockHistory([tx(T, -10, 'dispense'), tx(addDays(T, -1), 50, 'receipt')], 100, 3, T);
    expect(h.map((p) => p.stock)).toEqual([60, 110, 100]);
    expect(h[2].dispensed).toBe(10);
  });
  it('caps estimated waste prevented at the projected unused quantity per listing', () => {
    const listings = [{ id: 'L1', projected_unused_at_listing: 150 }] as never;
    const transfers = [
      { listing_id: 'L1', quantity: 100, status: 'received', received_at: '2026-11-01' },
      { listing_id: 'L1', quantity: 100, status: 'received', received_at: '2026-11-02' },
      { listing_id: 'L1', quantity: 40, status: 'in_transit', received_at: null },
    ] as never;
    expect(redistributionOutcome(transfers, listings)).toEqual({ unitsRedistributed: 200, estimatedWastePrevented: 150, transfersReceived: 2 });
  });
});

describe('CSV export', () => {
  it('escapes quotes/commas and neutralises spreadsheet formulas', () => {
    const csv = toCSV([{ a: 'x,"y"', b: '=HYPERLINK("http://evil")', c: 3 }]);
    expect(csv.split('\r\n')[1]).toBe(`"x,""y""","'=HYPERLINK(""http://evil"")",3`);
  });
});
