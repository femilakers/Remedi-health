import type { MedicineBatch } from '@/types/domain';
import { daysBetween, todayISO } from './dates';

export type ExpiryBand = 'expired' | '7d' | '30d' | '60d' | '90d' | 'safe';
export type ExpiryTone = 'critical' | 'danger' | 'warning' | 'caution' | 'notice' | 'ok';

export const EXPIRY_BANDS: { band: ExpiryBand; label: string; tone: ExpiryTone }[] = [
  { band: 'expired', label: 'Expired', tone: 'critical' },
  { band: '7d', label: 'Within 7 days', tone: 'danger' },
  { band: '30d', label: 'Within 30 days', tone: 'warning' },
  { band: '60d', label: 'Within 60 days', tone: 'caution' },
  { band: '90d', label: 'Within 90 days', tone: 'notice' },
  { band: 'safe', label: 'Safe (per recorded expiry)', tone: 'ok' },
];

export function daysToExpiry(expiryDate: string, today: string = todayISO()): number {
  return daysBetween(today, expiryDate);
}

/** Expiry band for a number of days remaining. Mirrors refresh_alerts() in SQL. */
export function expiryBand(days: number): ExpiryBand {
  if (days < 0) return 'expired';
  if (days <= 7) return '7d';
  if (days <= 30) return '30d';
  if (days <= 60) return '60d';
  if (days <= 90) return '90d';
  return 'safe';
}

export function bandMeta(band: ExpiryBand) {
  return EXPIRY_BANDS.find((b) => b.band === band)!;
}

/** Batches that still physically hold stock and need expiry monitoring. */
export function isMonitored(b: Pick<MedicineBatch, 'quantity' | 'status'>): boolean {
  return b.quantity > 0 && b.status !== 'depleted' && b.status !== 'disposed';
}

/** Usable = may be dispensed today. */
export function isUsable(b: Pick<MedicineBatch, 'quantity' | 'status' | 'expiry_date'>, today: string = todayISO()): boolean {
  return b.status === 'active' && b.quantity > 0 && daysToExpiry(b.expiry_date, today) >= 0;
}

type FefoBatch = Pick<MedicineBatch, 'quantity' | 'status' | 'expiry_date' | 'batch_number'>;

/** FEFO (First Expiry, First Out): dispensable batches ordered by earliest expiry. */
export function fefoOrder<T extends FefoBatch>(batches: T[], today: string = todayISO()): T[] {
  return batches
    .filter((b) => isUsable(b, today))
    .sort((a, b) => a.expiry_date.localeCompare(b.expiry_date) || a.batch_number.localeCompare(b.batch_number));
}

export function fefoNext<T extends FefoBatch>(batches: T[], today?: string): T | undefined {
  return fefoOrder(batches, today)[0];
}

/** Allocate a dispense across batches using FEFO; reports any shortfall. */
export function planFefoDispense<T extends FefoBatch>(
  batches: T[],
  quantity: number,
  today?: string,
): { allocations: { batch: T; quantity: number }[]; shortfall: number } {
  let remaining = quantity;
  const allocations: { batch: T; quantity: number }[] = [];
  for (const b of fefoOrder(batches, today)) {
    if (remaining <= 0) break;
    const take = Math.min(b.quantity, remaining);
    allocations.push({ batch: b, quantity: take });
    remaining -= take;
  }
  return { allocations, shortfall: Math.max(0, remaining) };
}
