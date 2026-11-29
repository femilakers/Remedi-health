import type { InventoryTransaction, MedicineBatch, SurplusListing, TransferRecord } from '@/types/domain';
import { addDays, dateOf, todayISO } from './dates';
import { EXPIRY_BANDS, daysToExpiry, expiryBand, isMonitored, type ExpiryBand } from './expiry';

export interface DayPoint { date: string; stock: number; received: number; dispensed: number; wasted: number }

/**
 * Reconstruct total units on hand at the end of each day by walking transactions backwards
 * from today's recorded quantities. Uses recorded data only.
 */
export function stockHistory(txs: InventoryTransaction[], currentTotal: number, days = 90, today = todayISO()): DayPoint[] {
  const byDay = new Map<string, InventoryTransaction[]>();
  for (const t of txs) {
    const d = dateOf(t.created_at);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d)!.push(t);
  }
  const out: DayPoint[] = [];
  let stock = currentTotal;
  for (let i = 0; i < days; i++) {
    const date = addDays(today, -i);
    const list = byDay.get(date) ?? [];
    const received = list.filter((t) => t.quantity_change > 0).reduce((s, t) => s + t.quantity_change, 0);
    const dispensed = list.filter((t) => t.tx_type === 'dispense').reduce((s, t) => s - t.quantity_change, 0);
    const wasted = list.filter((t) => t.tx_type === 'disposal').reduce((s, t) => s - t.quantity_change, 0);
    out.push({ date, stock, received, dispensed, wasted });
    stock -= list.reduce((s, t) => s + t.quantity_change, 0);
  }
  return out.reverse();
}

/** Group daily points into ISO-ish weeks (7-day buckets ending today). */
export function weekly(points: DayPoint[]) {
  const out: { week: string; received: number; dispensed: number; wasted: number }[] = [];
  for (let i = points.length; i > 0; i -= 7) {
    const chunk = points.slice(Math.max(0, i - 7), i);
    out.unshift({
      week: chunk[0].date,
      received: chunk.reduce((s, p) => s + p.received, 0),
      dispensed: chunk.reduce((s, p) => s + p.dispensed, 0),
      wasted: chunk.reduce((s, p) => s + p.wasted, 0),
    });
  }
  return out;
}

export function expiryDistribution(batches: MedicineBatch[], today = todayISO()) {
  const acc = new Map<ExpiryBand, { units: number; batches: number }>(EXPIRY_BANDS.map((b) => [b.band, { units: 0, batches: 0 }]));
  for (const b of batches) {
    if (!isMonitored(b)) continue;
    const band = expiryBand(daysToExpiry(b.expiry_date, today));
    const a = acc.get(band)!;
    a.units += b.quantity;
    a.batches += 1;
  }
  return EXPIRY_BANDS.map((b) => ({ ...b, ...acc.get(b.band)! }));
}

/**
 * Sustainability outcome for transfers.
 * - unitsRedistributed: recorded units received at destination (actual outcome).
 * - estimatedWastePrevented: for each listing, received units capped at the listing's
 *   projected-unused figure at the time of listing (an estimate; see docs/SUSTAINABILITY.md).
 */
export function redistributionOutcome(transfers: TransferRecord[], listings: SurplusListing[]) {
  const remaining = new Map(listings.map((l) => [l.id, l.projected_unused_at_listing ?? 0]));
  let unitsRedistributed = 0;
  let estimatedWastePrevented = 0;
  const received = transfers.filter((t) => t.status === 'received').sort((a, b) => (a.received_at ?? '').localeCompare(b.received_at ?? ''));
  for (const t of received) {
    unitsRedistributed += t.quantity;
    const cap = remaining.get(t.listing_id) ?? 0;
    const prevented = Math.min(t.quantity, cap);
    estimatedWastePrevented += prevented;
    remaining.set(t.listing_id, cap - prevented);
  }
  return { unitsRedistributed, estimatedWastePrevented, transfersReceived: received.length };
}
