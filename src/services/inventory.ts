import { store } from '@/data';
import type { InventoryTransaction, Medicine, MedicineBatch, UUID } from '@/types/domain';
import { daysToExpiry, expiryBand, isMonitored, isUsable, fefoNext, type ExpiryBand } from '@/domain/expiry';
import { todayISO } from '@/domain/dates';

export type MedicineInput = Pick<
  Medicine,
  'name' | 'generic_name' | 'brand_name' | 'category' | 'dosage_form' | 'strength' | 'manufacturer' | 'unit' |
  'storage_requirements' | 'requires_cold_chain' | 'min_stock_threshold'
>;

export interface BatchInput {
  batch_number: string;
  quantity: number;
  expiry_date: string;
  manufacturing_date?: string | null;
  supplier?: string | null;
  manufacturer?: string | null;
  storage_compliant?: boolean;
}

export type StockLevel = 'out' | 'low' | 'ok';

export interface MedicineSummary extends Medicine {
  batches: MedicineBatch[];
  totalQuantity: number; // all batches still holding stock
  usableQuantity: number; // active & in date
  stockLevel: StockLevel;
  nearestExpiry: string | null;
  nearestBand: ExpiryBand | null;
  fefoBatch: MedicineBatch | null;
}

export function summarise(m: Medicine, batches: MedicineBatch[], today = todayISO()): MedicineSummary {
  const own = batches.filter((b) => b.medicine_id === m.id);
  const held = own.filter(isMonitored);
  const usable = own.filter((b) => isUsable(b, today)).reduce((s, b) => s + b.quantity, 0);
  const nearest = held.map((b) => b.expiry_date).sort()[0] ?? null;
  return {
    ...m,
    batches: own.sort((a, b) => a.expiry_date.localeCompare(b.expiry_date)),
    totalQuantity: held.reduce((s, b) => s + b.quantity, 0),
    usableQuantity: usable,
    stockLevel: usable === 0 ? 'out' : usable < m.min_stock_threshold ? 'low' : 'ok',
    nearestExpiry: nearest,
    nearestBand: nearest ? expiryBand(daysToExpiry(nearest, today)) : null,
    fefoBatch: fefoNext(own, today) ?? null,
  };
}

export const inventoryService = {
  async listMedicines(includeArchived = false): Promise<Medicine[]> {
    const rows = await store.select('medicines', { order: { column: 'name' } });
    return includeArchived ? rows : rows.filter((m) => !m.archived);
  },

  async listBatches(medicineId?: UUID): Promise<MedicineBatch[]> {
    return store.select('medicine_batches', { eq: medicineId ? { medicine_id: medicineId } : {}, order: { column: 'expiry_date' } });
  },

  /** All medicines with derived stock/expiry figures for the current facility. */
  async snapshot(includeArchived = false): Promise<MedicineSummary[]> {
    const [meds, batches] = await Promise.all([this.listMedicines(includeArchived), this.listBatches()]);
    return meds.map((m) => summarise(m, batches));
  },

  async getMedicine(id: UUID): Promise<MedicineSummary | null> {
    const [m, batches] = await Promise.all([store.get('medicines', id), this.listBatches(id)]);
    return m ? summarise(m, batches) : null;
  },

  createMedicine(facilityId: UUID, input: MedicineInput) {
    return store.insert('medicines', { ...input, facility_id: facilityId });
  },

  updateMedicine(id: UUID, patch: Partial<MedicineInput & { archived: boolean }>) {
    return store.update('medicines', id, patch);
  },

  deleteMedicine(id: UUID) {
    return store.remove('medicines', id);
  },

  addBatch(medicineId: UUID, b: BatchInput) {
    return store.rpc<string>('add_medicine_batch', {
      p_medicine_id: medicineId,
      p_batch_number: b.batch_number,
      p_quantity: b.quantity,
      p_expiry: b.expiry_date,
      p_manufacturing: b.manufacturing_date || null,
      p_supplier: b.supplier || null,
      p_manufacturer: b.manufacturer || null,
      p_storage_compliant: b.storage_compliant ?? true,
    });
  },

  updateBatch(id: UUID, patch: Partial<Pick<MedicineBatch, 'batch_number' | 'supplier' | 'manufacturer' | 'manufacturing_date' | 'expiry_date'>>) {
    return store.update('medicine_batches', id, patch);
  },

  recordMovement(batchId: UUID, type: 'receipt' | 'dispense' | 'adjustment' | 'disposal', quantity: number, reason?: string) {
    return store.rpc<{ quantity_after: number; fefo_override: boolean }>('record_stock_movement', {
      p_batch_id: batchId, p_type: type, p_quantity: quantity, p_reason: reason || null,
    });
  },

  setBatchStatus(batchId: UUID, status: 'active' | 'quarantined' | 'recalled' | 'damaged', reason: string, storageCompliant?: boolean) {
    return store.rpc<null>('set_batch_status', {
      p_batch_id: batchId, p_status: status, p_reason: reason || null,
      p_storage_compliant: storageCompliant ?? null,
    });
  },

  listTransactions(opts: { medicineId?: UUID; batchId?: UUID; since?: string; limit?: number } = {}): Promise<InventoryTransaction[]> {
    return store.select('inventory_transactions', {
      eq: { ...(opts.medicineId ? { medicine_id: opts.medicineId } : {}), ...(opts.batchId ? { batch_id: opts.batchId } : {}) },
      gte: opts.since ? { created_at: opts.since } : undefined,
      order: { column: 'created_at', ascending: false },
      limit: opts.limit,
    });
  },
};
