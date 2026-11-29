import type { MedicineBatch, QualityReport, Facility } from '@/types/domain';
import { MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION } from './constants';
import { daysToExpiry } from './expiry';
import { todayISO } from './dates';

export interface EligibilityResult {
  eligible: boolean;
  reasons: string[];
}

/**
 * Redistribution eligibility for a batch. Mirrors assert_batch_eligible() in SQL.
 * Passing these checks does NOT mean a transfer is legally permitted: professional and
 * regulatory approval is still required when a request is approved.
 */
export function checkBatchEligibility(
  batch: Pick<MedicineBatch, 'id' | 'status' | 'expiry_date' | 'storage_compliant' | 'batch_number'>,
  ctx: {
    medicineNames: string[];
    qualityReports: Pick<QualityReport, 'batch_id' | 'batch_number' | 'medicine_name' | 'status'>[];
    facility?: Pick<Facility, 'verification_status'>;
    today?: string;
  },
): EligibilityResult {
  const reasons: string[] = [];
  const today = ctx.today ?? todayISO();
  const days = daysToExpiry(batch.expiry_date, today);

  if (ctx.facility && ctx.facility.verification_status !== 'verified') reasons.push('Facility is not verified');
  if (batch.status !== 'active') reasons.push(`Batch status is ${batch.status}`);
  if (days < 0) reasons.push('Batch has expired');
  else if (days < MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION)
    reasons.push(`Less than ${MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION} days of shelf life remain (${days})`);
  if (!batch.storage_compliant) reasons.push('Storage conditions not confirmed as compliant');
  if (hasOpenQualityReport(batch, ctx.medicineNames, ctx.qualityReports))
    reasons.push('An open quality report exists for this batch');

  return { eligible: reasons.length === 0, reasons };
}

export function hasOpenQualityReport(
  batch: Pick<MedicineBatch, 'id' | 'batch_number'>,
  medicineNames: string[],
  reports: Pick<QualityReport, 'batch_id' | 'batch_number' | 'medicine_name' | 'status'>[],
): boolean {
  const names = medicineNames.map((n) => n.toLowerCase());
  return reports.some(
    (q) =>
      q.status !== 'closed' &&
      (q.batch_id === batch.id ||
        (q.batch_number != null &&
          q.batch_number.toLowerCase() === batch.batch_number.toLowerCase() &&
          names.includes(q.medicine_name.toLowerCase()))),
  );
}

/**
 * Estimated units of a batch that will not be used before expiry at the holding facility.
 * Capacity = average daily dispensing × days to expiry, less stock in batches that expire
 * earlier (FEFO consumes those first). See docs/SUSTAINABILITY.md.
 */
export function projectedUnused(params: {
  batchQuantity: number;
  daysToExpiry: number;
  avgDailyConsumption: number;
  earlierExpiringStock: number;
}): number {
  const capacity = Math.max(0, params.avgDailyConsumption * Math.max(0, params.daysToExpiry) - params.earlierExpiringStock);
  return Math.max(0, params.batchQuantity - Math.floor(capacity));
}
