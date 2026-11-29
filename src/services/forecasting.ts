import { store } from '@/data';
import { config } from '@/lib/config';
import type { ForecastEngine, ForecastRecord, InventoryTransaction, Medicine, MedicineBatch, UUID } from '@/types/domain';
import { assessSupply, forecastDemand, type ForecastResult, type ReviewPriority } from '@/domain/forecasting';
import { addDays, dateOf, daysBetween, todayISO } from '@/domain/dates';
import { daysToExpiry, isUsable } from '@/domain/expiry';
import { inventoryService } from './inventory';

const MAX_HISTORY = 180;

/**
 * Daily units dispensed for one medicine, oldest first, ending yesterday (today is partial).
 * History starts at the medicine's first recorded activity, capped at 180 days.
 */
export function dailyConsumption(medicine: Pick<Medicine, 'id' | 'created_at'>, txs: InventoryTransaction[], today = todayISO()) {
  const own = txs.filter((t) => t.medicine_id === medicine.id);
  const firstActivity = [dateOf(medicine.created_at), ...own.map((t) => dateOf(t.created_at))].sort()[0];
  const end = addDays(today, -1);
  const start = [firstActivity, addDays(end, -(MAX_HISTORY - 1))].sort().reverse()[0];
  const days = Math.max(0, daysBetween(start, end) + 1);
  const series = Array<number>(days).fill(0);
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  for (const t of own) {
    if (t.tx_type !== 'dispense') continue;
    const idx = daysBetween(start, dateOf(t.created_at));
    if (idx >= 0 && idx < days) series[idx] += -t.quantity_change;
  }
  return { series, dates };
}

export interface MedicineForecast {
  medicine: Medicine;
  result: ForecastResult;
  engine: ForecastEngine;
  history: { date: string; units: number }[];
  usableStock: number;
  stockExpiringWithin90: number;
  supply: ReturnType<typeof assessSupply>;
}

async function runEngine(series: number[]): Promise<{ result: ForecastResult; engine: ForecastEngine }> {
  if (config.forecastApiUrl) {
    try {
      const res = await fetch(`${config.forecastApiUrl}/forecast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ series }),
      });
      if (res.ok) return { result: (await res.json()) as ForecastResult, engine: 'python-service' };
    } catch {
      /* fall back to the in-browser engine */
    }
  }
  return { result: forecastDemand(series), engine: 'browser' };
}

export const forecastingService = {
  /** Forecast every active medicine at the user's facility. */
  async forecastAll(): Promise<MedicineForecast[]> {
    const today = todayISO();
    const since = new Date(Date.now() - (MAX_HISTORY + 2) * 86400000).toISOString();
    const [medicines, batches, txs] = await Promise.all([
      inventoryService.listMedicines(),
      inventoryService.listBatches(),
      store.select('inventory_transactions', { eq: { tx_type: 'dispense' }, gte: { created_at: since } }),
    ]);
    const out: MedicineForecast[] = [];
    for (const m of medicines) out.push(await this.forecastOne(m, batches, txs, today));
    return out;
  },

  async forecastOne(m: Medicine, batches: MedicineBatch[], txs: InventoryTransaction[], today = todayISO()): Promise<MedicineForecast> {
    const { series, dates } = dailyConsumption(m, txs, today);
    const { result, engine } = await runEngine(series);
    const own = batches.filter((b) => b.medicine_id === m.id && isUsable(b, today));
    const usableStock = own.reduce((s, b) => s + b.quantity, 0);
    const stockExpiringWithin90 = own.filter((b) => daysToExpiry(b.expiry_date, today) <= 90).reduce((s, b) => s + b.quantity, 0);
    return {
      medicine: m, result, engine, usableStock, stockExpiringWithin90,
      history: series.map((units, i) => ({ date: dates[i], units })),
      supply: assessSupply(result, usableStock, stockExpiringWithin90),
    };
  },

  /** Persist the 7/30/90-day forecasts for traceability (and to trigger shortage notifications). */
  async save(facilityId: UUID, f: MedicineForecast): Promise<void> {
    const method = f.result.method ? `${f.result.method}${f.result.seasonal ? '+weekly' : ''}` : 'none';
    const horizons = f.result.horizons.length ? f.result.horizons : [7, 30, 90].map((h) => ({ horizon: h, predicted: NaN, lower: NaN, upper: NaN }));
    for (const h of horizons) {
      const valid = Number.isFinite(h.predicted);
      await store.insert('forecast_records', {
        facility_id: facilityId, medicine_id: f.medicine.id, horizon_days: h.horizon as 7 | 30 | 90, method, engine: f.engine,
        predicted_quantity: valid ? h.predicted : null, lower_bound: valid ? h.lower : null, upper_bound: valid ? h.upper : null,
        history_days: f.result.historyDays, status: f.result.status, stock_on_hand: f.usableStock,
        projected_shortfall: valid ? f.supply.shortfall[h.horizon] ?? 0 : null,
      });
    }
  },

  history(medicineId?: UUID): Promise<ForecastRecord[]> {
    return store.select('forecast_records', {
      eq: medicineId ? { medicine_id: medicineId } : {},
      order: { column: 'generated_at', ascending: false },
      limit: 500,
    });
  },
};

export const PRIORITY_ORDER: Record<ReviewPriority, number> = { critical: 0, high: 1, medium: 2, low: 3 };
