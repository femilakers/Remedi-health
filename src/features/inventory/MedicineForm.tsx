import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { inventoryService, type MedicineInput } from '@/services/inventory';
import { DOSAGE_FORMS, MEDICINE_CATEGORIES } from '@/domain/constants';
import { Alert, Button, Card, Checkbox, Field, Input, PageHeader, Select, Textarea, useToast, RequireCapabilityInline } from './shared';
import { errorMessage } from '@/lib/format';
import type { Medicine } from '@/types/domain';
import { todayISO } from '@/domain/dates';

export function validateMedicine(v: MedicineInput): Record<string, string> {
  const e: Record<string, string> = {};
  if (v.name.trim().length < 2) e.name = 'Enter the medicine name.';
  if (v.generic_name.trim().length < 2) e.generic_name = 'Enter the generic (INN) name.';
  if (!v.category) e.category = 'Choose a category.';
  if (!v.dosage_form) e.dosage_form = 'Choose a dosage form.';
  if (!v.strength.trim()) e.strength = 'Enter the strength, e.g. 500 mg.';
  if (!Number.isInteger(v.min_stock_threshold) || v.min_stock_threshold < 0) e.min_stock_threshold = 'Enter a whole number of 0 or more.';
  if (!v.storage_requirements.trim()) e.storage_requirements = 'Describe the storage requirements.';
  return e;
}

export const emptyMedicine = (): MedicineInput => ({
  name: '', generic_name: '', brand_name: '', category: '', dosage_form: '', strength: '', manufacturer: '', unit: 'units',
  storage_requirements: 'Store below 30°C in a dry place', requires_cold_chain: false, min_stock_threshold: 0,
});

export function MedicineFields({ value, onChange, errors }: { value: MedicineInput; onChange: (v: MedicineInput) => void; errors: Record<string, string> }) {
  const set = <K extends keyof MedicineInput>(k: K, v: MedicineInput[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Medicine name" htmlFor="m-name" error={errors.name} required><Input id="m-name" value={value.name} onChange={(e) => set('name', e.target.value)} /></Field>
      <Field label="Generic name (INN)" htmlFor="m-generic" error={errors.generic_name} required hint="Used to match safety references and network listings.">
        <Input id="m-generic" value={value.generic_name} onChange={(e) => set('generic_name', e.target.value)} />
      </Field>
      <Field label="Brand name" htmlFor="m-brand"><Input id="m-brand" value={value.brand_name ?? ''} onChange={(e) => set('brand_name', e.target.value)} /></Field>
      <Field label="Manufacturer" htmlFor="m-manu"><Input id="m-manu" value={value.manufacturer ?? ''} onChange={(e) => set('manufacturer', e.target.value)} /></Field>
      <Field label="Category" htmlFor="m-cat" error={errors.category} required>
        <Select id="m-cat" value={value.category} placeholder="Select…" options={MEDICINE_CATEGORIES} onChange={(e) => set('category', e.target.value)} />
      </Field>
      <Field label="Dosage form" htmlFor="m-form" error={errors.dosage_form} required>
        <Select id="m-form" value={value.dosage_form} placeholder="Select…" options={DOSAGE_FORMS} onChange={(e) => set('dosage_form', e.target.value)} />
      </Field>
      <Field label="Strength" htmlFor="m-str" error={errors.strength} required><Input id="m-str" placeholder="e.g. 500 mg" value={value.strength} onChange={(e) => set('strength', e.target.value)} /></Field>
      <Field label="Unit of count" htmlFor="m-unit" hint="e.g. tablets, vials, bottles"><Input id="m-unit" value={value.unit} onChange={(e) => set('unit', e.target.value)} /></Field>
      <Field label="Minimum stock threshold" htmlFor="m-min" error={errors.min_stock_threshold} hint="Low-stock alerts fire below this number of usable units.">
        <Input id="m-min" type="number" min={0} step={1} inputMode="numeric" value={Number.isNaN(value.min_stock_threshold) ? '' : value.min_stock_threshold}
          onChange={(e) => set('min_stock_threshold', e.target.value === '' ? NaN : Number(e.target.value))} />
      </Field>
      <div className="flex items-end pb-2">
        <Checkbox id="m-cold" label="Requires cold chain (2–8°C)" checked={value.requires_cold_chain} onChange={(v) => set('requires_cold_chain', v)} />
      </div>
      <Field label="Storage requirements" htmlFor="m-storage" error={errors.storage_requirements} required className="sm:col-span-2">
        <Textarea id="m-storage" rows={2} value={value.storage_requirements} onChange={(e) => set('storage_requirements', e.target.value)} />
      </Field>
    </div>
  );
}

export function NewMedicinePage() {
  const { facility } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [m, setM] = useState<MedicineInput>(emptyMedicine());
  const [addBatch, setAddBatch] = useState(true);
  const [b, setB] = useState({ batch_number: '', quantity: '', expiry_date: '', manufacturing_date: '', supplier: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validateMedicine(m);
    if (addBatch) {
      if (!b.batch_number.trim()) errs.batch_number = 'Enter the batch number printed on the pack.';
      if (!/^\d+$/.test(b.quantity)) errs.quantity = 'Enter a whole number.';
      if (!b.expiry_date) errs.expiry_date = 'Enter the expiry date.';
      if (b.manufacturing_date && b.expiry_date && b.manufacturing_date >= b.expiry_date) errs.manufacturing_date = 'Must be before the expiry date.';
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setPending(true);
    setError(null);
    let created: Medicine | null = null;
    try {
      created = await inventoryService.createMedicine(facility!.id, { ...m, brand_name: m.brand_name || null, manufacturer: m.manufacturer || null });
      if (addBatch) {
        await inventoryService.addBatch(created.id, {
          batch_number: b.batch_number.trim(), quantity: Number(b.quantity), expiry_date: b.expiry_date,
          manufacturing_date: b.manufacturing_date || null, supplier: b.supplier || null,
        });
      }
      toast.success(`${created.name} added to inventory`);
      navigate(`/inventory/${created.id}`);
    } catch (err) {
      if (created) {
        toast.error(`Medicine saved, but the batch was not: ${errorMessage(err)}`);
        navigate(`/inventory/${created.id}`);
      } else setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <RequireCapabilityInline capability="inventory.edit">
      <PageHeader title="Add medicine" description="Medicines are recorded per facility. Each delivery is tracked as a separate batch with its own expiry date." />
      <form onSubmit={submit} noValidate className="space-y-5">
        <Card className="p-4 sm:p-5">
          <h2 className="mb-4 text-sm font-semibold text-ink">Medicine details</h2>
          <MedicineFields value={m} onChange={setM} errors={errors} />
        </Card>
        <Card className="p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ink">First batch</h2>
            <Checkbox id="add-batch" label="Record a batch now" checked={addBatch} onChange={setAddBatch} />
          </div>
          {addBatch && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Batch number" htmlFor="b-num" error={errors.batch_number} required><Input id="b-num" value={b.batch_number} onChange={(e) => setB({ ...b, batch_number: e.target.value })} /></Field>
              <Field label="Quantity received" htmlFor="b-qty" error={errors.quantity} required><Input id="b-qty" inputMode="numeric" value={b.quantity} onChange={(e) => setB({ ...b, quantity: e.target.value })} /></Field>
              <Field label="Supplier" htmlFor="b-sup"><Input id="b-sup" value={b.supplier} onChange={(e) => setB({ ...b, supplier: e.target.value })} /></Field>
              <Field label="Manufacturing date" htmlFor="b-mfg" error={errors.manufacturing_date}><Input id="b-mfg" type="date" max={todayISO()} value={b.manufacturing_date} onChange={(e) => setB({ ...b, manufacturing_date: e.target.value })} /></Field>
              <Field label="Expiry date" htmlFor="b-exp" error={errors.expiry_date} required><Input id="b-exp" type="date" value={b.expiry_date} onChange={(e) => setB({ ...b, expiry_date: e.target.value })} /></Field>
            </div>
          )}
        </Card>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" loading={pending}>Save medicine</Button>
          <Button variant="secondary" onClick={() => navigate('/inventory')}>Cancel</Button>
        </div>
      </form>
    </RequireCapabilityInline>
  );
}
