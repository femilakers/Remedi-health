import { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { inventoryService, type MedicineSummary, type MedicineInput } from '@/services/inventory';
import { redistributionService } from '@/services/redistribution';
import { qualityService } from '@/services/safety';
import { fefoNext, daysToExpiry, isUsable } from '@/domain/expiry';
import { checkBatchEligibility } from '@/domain/eligibility';
import { MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION } from '@/domain/constants';
import type { MedicineBatch, QualityReport } from '@/types/domain';
import { Alert, Button, Checkbox, ExpiryBadge, Field, Input, Modal, Select, Textarea, useToast, BatchStatusBadge, LoadingState } from '@/components/ui';
import { MedicineFields, validateMedicine } from './MedicineForm';
import { cn, errorMessage, fmtDate, fmtNum } from '@/lib/format';

type MoveType = 'receipt' | 'dispense' | 'adjustment' | 'disposal';

const TYPES: { value: MoveType; label: string; icon: React.ReactNode; help: string }[] = [
  { value: 'dispense', label: 'Withdraw / dispense', icon: <ArrowUpFromLine className="h-4 w-4" />, help: 'Stock issued to wards or patients. FEFO applies.' },
  { value: 'receipt', label: 'Add stock', icon: <ArrowDownToLine className="h-4 w-4" />, help: 'Additional units of an existing batch.' },
  { value: 'adjustment', label: 'Adjustment', icon: <SlidersHorizontal className="h-4 w-4" />, help: 'Correct a count after stock-taking (use a negative number to reduce).' },
  { value: 'disposal', label: 'Disposal', icon: <Trash2 className="h-4 w-4" />, help: 'Expired, damaged or recalled stock removed for approved disposal.' },
];

export function StockMovementDialog({ open, onClose, medicine, initialBatch, onDone }: {
  open: boolean; onClose: () => void; medicine: MedicineSummary; initialBatch?: MedicineBatch | null; onDone: () => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const allowed = TYPES.filter((t) => (t.value === 'adjustment' || t.value === 'disposal' ? can('stock.adjust_dispose') : can('stock.receive_dispense')));
  const [type, setType] = useState<MoveType>('dispense');
  const [batchId, setBatchId] = useState('');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const fefo = fefoNext(medicine.batches);

  useEffect(() => {
    if (!open) return;
    setType(initialBatch && !isUsable(initialBatch) ? 'disposal' : 'dispense');
    setBatchId(initialBatch?.id ?? fefo?.id ?? medicine.batches[0]?.id ?? '');
    setQty('');
    setReason('');
    setError(null);
  }, [open, initialBatch, fefo?.id, medicine.batches]);

  const candidates = medicine.batches.filter((b) => (type === 'dispense' ? isUsable(b) : type === 'receipt' ? !['recalled', 'disposed'].includes(b.status) : b.quantity > 0 || type === 'adjustment'));
  const batch = medicine.batches.find((b) => b.id === batchId);
  const outOfOrder = type === 'dispense' && batch && fefo && batch.id !== fefo.id && batch.expiry_date > fefo.expiry_date;
  const reasonRequired = type === 'adjustment' || type === 'disposal' || !!outOfOrder;

  const submit = async () => {
    const n = Number(qty);
    if (!batch) return setError('Choose a batch.');
    if (!/^-?\d+$/.test(qty.trim()) || n === 0) return setError('Enter a whole, non-zero quantity.');
    if (type !== 'adjustment' && n < 0) return setError('Quantity must be positive.');
    if ((type === 'dispense' || type === 'disposal') && n > batch.quantity) return setError(`Batch ${batch.batch_number} has only ${batch.quantity} units.`);
    if (reasonRequired && reason.trim().length < 3) return setError(outOfOrder ? `Batch ${fefo!.batch_number} expires earlier (FEFO). Give a reason to use this batch instead.` : 'A reason is required.');
    setPending(true);
    setError(null);
    try {
      const r = await inventoryService.recordMovement(batch.id, type, n, reason.trim() || undefined);
      toast.success(`Recorded. Batch ${batch.batch_number} now has ${fmtNum(r.quantity_after)} units.`);
      onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Record stock movement" description={`${medicine.name} ${medicine.strength}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending}>Record movement</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {allowed.map((t) => (
            <button key={t.value} onClick={() => setType(t.value)} aria-pressed={type === t.value}
              className={cn('flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm',
                type === t.value ? 'border-teal-600 bg-teal-50 text-navy-900' : 'border-line hover:bg-navy-50')}>
              {t.icon}{t.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-ink-3">{TYPES.find((t) => t.value === type)?.help}</p>
        <Field label="Batch" htmlFor="mv-batch" required hint={type === 'dispense' && fefo ? `FEFO suggests batch ${fefo.batch_number} (expires ${fmtDate(fefo.expiry_date)}).` : undefined}>
          <Select id="mv-batch" value={batchId} onChange={(e) => setBatchId(e.target.value)} placeholder={candidates.length ? undefined : 'No eligible batches'}
            options={candidates.map((b) => ({
              value: b.id,
              label: `${b.batch_number} · ${fmtNum(b.quantity)} units · exp ${fmtDate(b.expiry_date)}${fefo?.id === b.id ? ' · FEFO' : ''}${b.status !== 'active' ? ` · ${b.status}` : ''}`,
            }))} />
        </Field>
        {outOfOrder && <Alert tone="warning">Batch {fefo!.batch_number} expires earlier and should normally be used first (FEFO). A reason is required to proceed.</Alert>}
        <Field label={type === 'adjustment' ? 'Quantity change (+/−)' : 'Quantity'} htmlFor="mv-qty" required>
          <Input id="mv-qty" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label="Reason / reference" htmlFor="mv-reason" required={reasonRequired}>
          <Textarea id="mv-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder={type === 'disposal' ? 'e.g. Expired — sent for approved incineration' : type === 'adjustment' ? 'e.g. Physical count 12 Nov' : 'Optional'} />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

export function AddBatchDialog({ open, onClose, medicine, onDone }: { open: boolean; onClose: () => void; medicine: MedicineSummary; onDone: () => void }) {
  const toast = useToast();
  const [b, setB] = useState({ batch_number: '', quantity: '', expiry_date: '', manufacturing_date: '', supplier: '', manufacturer: '' });
  const [compliant, setCompliant] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (open) { setB({ batch_number: '', quantity: '', expiry_date: '', manufacturing_date: '', supplier: '', manufacturer: medicine.manufacturer ?? '' }); setErrors({}); setError(null); setCompliant(true); }
  }, [open, medicine.manufacturer]);

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!b.batch_number.trim()) e.batch_number = 'Required';
    else if (medicine.batches.some((x) => x.batch_number.toLowerCase() === b.batch_number.trim().toLowerCase())) e.batch_number = 'This batch already exists — record a receipt on it instead.';
    if (!/^\d+$/.test(b.quantity)) e.quantity = 'Whole number required';
    if (!b.expiry_date) e.expiry_date = 'Required';
    if (b.manufacturing_date && b.expiry_date && b.manufacturing_date >= b.expiry_date) e.manufacturing_date = 'Must be before expiry';
    setErrors(e);
    if (Object.keys(e).length) return;
    setPending(true);
    setError(null);
    try {
      await inventoryService.addBatch(medicine.id, { ...b, batch_number: b.batch_number.trim(), quantity: Number(b.quantity), storage_compliant: compliant });
      toast.success(`Batch ${b.batch_number} received`);
      onDone();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Receive new batch" description={`${medicine.name} ${medicine.strength}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending}>Save batch</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Batch number" htmlFor="nb-num" error={errors.batch_number} required><Input id="nb-num" value={b.batch_number} onChange={(e) => setB({ ...b, batch_number: e.target.value })} /></Field>
        <Field label="Quantity" htmlFor="nb-qty" error={errors.quantity} required><Input id="nb-qty" inputMode="numeric" value={b.quantity} onChange={(e) => setB({ ...b, quantity: e.target.value })} /></Field>
        <Field label="Manufacturing date" htmlFor="nb-mfg" error={errors.manufacturing_date}><Input id="nb-mfg" type="date" value={b.manufacturing_date} onChange={(e) => setB({ ...b, manufacturing_date: e.target.value })} /></Field>
        <Field label="Expiry date" htmlFor="nb-exp" error={errors.expiry_date} required><Input id="nb-exp" type="date" value={b.expiry_date} onChange={(e) => setB({ ...b, expiry_date: e.target.value })} /></Field>
        <Field label="Supplier" htmlFor="nb-sup"><Input id="nb-sup" value={b.supplier} onChange={(e) => setB({ ...b, supplier: e.target.value })} /></Field>
        <Field label="Manufacturer" htmlFor="nb-man"><Input id="nb-man" value={b.manufacturer} onChange={(e) => setB({ ...b, manufacturer: e.target.value })} /></Field>
        <div className="sm:col-span-2">
          <Checkbox id="nb-comp" label="Received and stored according to the required conditions" checked={compliant} onChange={setCompliant}
            description={`Storage: ${medicine.storage_requirements}`} />
        </div>
        {b.expiry_date && daysToExpiry(b.expiry_date) < 90 && (
          <Alert tone="warning" className="sm:col-span-2">This batch expires in {daysToExpiry(b.expiry_date)} days. Confirm it can be used before expiry.</Alert>
        )}
        {error && <Alert tone="danger" className="sm:col-span-2">{error}</Alert>}
      </div>
    </Modal>
  );
}

export function EditBatchDialog({ open, onClose, batch, onDone }: { open: boolean; onClose: () => void; batch: MedicineBatch | null; onDone: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ batch_number: '', supplier: '', manufacturer: '', manufacturing_date: '', expiry_date: '' });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (batch && open) setV({ batch_number: batch.batch_number, supplier: batch.supplier ?? '', manufacturer: batch.manufacturer ?? '', manufacturing_date: batch.manufacturing_date ?? '', expiry_date: batch.expiry_date });
    setError(null);
  }, [batch, open]);
  if (!batch) return null;
  const submit = async () => {
    if (!v.batch_number.trim() || !v.expiry_date) return setError('Batch number and expiry date are required.');
    if (v.manufacturing_date && v.manufacturing_date >= v.expiry_date) return setError('Manufacturing date must be before expiry date.');
    setPending(true);
    try {
      await inventoryService.updateBatch(batch.id, {
        batch_number: v.batch_number.trim(), supplier: v.supplier || null, manufacturer: v.manufacturer || null,
        manufacturing_date: v.manufacturing_date || null, expiry_date: v.expiry_date,
      });
      toast.success('Batch details updated (change recorded in the audit log)');
      onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={`Edit batch ${batch.batch_number}`} description="Quantities can only change through stock movements."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Batch number" htmlFor="eb-num" required><Input id="eb-num" value={v.batch_number} onChange={(e) => setV({ ...v, batch_number: e.target.value })} /></Field>
        <Field label="Supplier" htmlFor="eb-sup"><Input id="eb-sup" value={v.supplier} onChange={(e) => setV({ ...v, supplier: e.target.value })} /></Field>
        <Field label="Manufacturer" htmlFor="eb-man"><Input id="eb-man" value={v.manufacturer} onChange={(e) => setV({ ...v, manufacturer: e.target.value })} /></Field>
        <Field label="Manufacturing date" htmlFor="eb-mfg"><Input id="eb-mfg" type="date" value={v.manufacturing_date} onChange={(e) => setV({ ...v, manufacturing_date: e.target.value })} /></Field>
        <Field label="Expiry date" htmlFor="eb-exp" required><Input id="eb-exp" type="date" value={v.expiry_date} onChange={(e) => setV({ ...v, expiry_date: e.target.value })} /></Field>
        {error && <Alert tone="danger" className="sm:col-span-2">{error}</Alert>}
      </div>
    </Modal>
  );
}

export function BatchStatusDialog({ open, onClose, batch, onDone }: { open: boolean; onClose: () => void; batch: MedicineBatch | null; onDone: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<'active' | 'quarantined' | 'recalled' | 'damaged'>('quarantined');
  const [compliant, setCompliant] = useState(true);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (batch && open) {
      setStatus(batch.status === 'active' || batch.status === 'depleted' ? 'quarantined' : 'active');
      setCompliant(batch.storage_compliant);
      setReason('');
      setError(null);
    }
  }, [batch, open]);
  if (!batch) return null;
  const submit = async () => {
    if (status !== 'active' && reason.trim().length < 3) return setError('Give a reason for this status.');
    setPending(true);
    try {
      await inventoryService.setBatchStatus(batch.id, status, reason.trim(), compliant);
      toast.success(`Batch ${batch.batch_number} updated`);
      onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={`Batch status — ${batch.batch_number}`} description="Quarantined, recalled or damaged batches cannot be dispensed or redistributed."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending} variant={status === 'active' ? 'primary' : 'danger'}>Update status</Button></>}>
      <div className="space-y-4">
        <p className="text-sm">Current status: <BatchStatusBadge status={batch.status} /></p>
        <Field label="New status" htmlFor="bs-status">
          <Select id="bs-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}
            options={[{ value: 'active', label: 'Active (release)' }, { value: 'quarantined', label: 'Quarantined' }, { value: 'recalled', label: 'Recalled' }, { value: 'damaged', label: 'Damaged' }]} />
        </Field>
        <Checkbox id="bs-comp" label="Storage conditions confirmed as compliant" checked={compliant} onChange={setCompliant}
          description="Untick if a temperature excursion or other storage failure occurred. The batch is then removed from redistribution." />
        <Field label="Reason" htmlFor="bs-reason" required={status !== 'active'}><Textarea id="bs-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {status !== 'active' && <Alert tone="warning">Any open redistribution listing for this batch will be withdrawn and pending requests cancelled.</Alert>}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

export function ListSurplusDialog({ open, onClose, medicine, batch, onDone }: {
  open: boolean; onClose: () => void; medicine: MedicineSummary; batch: MedicineBatch | null; onDone: () => void;
}) {
  const { facility } = useAuth();
  const toast = useToast();
  const [reports, setReports] = useState<QualityReport[] | null>(null);
  const [qty, setQty] = useState('');
  const [notes, setNotes] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!open) return;
    setQty(batch ? String(batch.quantity) : '');
    setNotes('');
    setConfirm(false);
    setError(null);
    qualityService.qualityReports().then(setReports).catch(() => setReports([]));
  }, [open, batch]);

  const eligibility = useMemo(() => batch && reports ? checkBatchEligibility(batch, {
    medicineNames: [medicine.name, medicine.generic_name], qualityReports: reports, facility: facility ?? undefined,
  }) : null, [batch, reports, medicine, facility]);

  if (!batch) return null;
  const submit = async () => {
    const n = Number(qty);
    if (!Number.isInteger(n) || n <= 0 || n > batch.quantity) return setError(`Enter a whole number between 1 and ${batch.quantity}.`);
    if (!confirm) return setError('Confirm the quality and storage declaration.');
    setPending(true);
    setError(null);
    try {
      await redistributionService.createListing(batch.id, n, notes.trim() || undefined);
      toast.success('Surplus listed on the redistribution network');
      onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="List surplus for redistribution" description={`${medicine.name} ${medicine.strength} · batch ${batch.batch_number}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="accent" onClick={submit} loading={pending} disabled={!eligibility?.eligible}>List surplus</Button></>}>
      {!eligibility ? <LoadingState label="Checking eligibility…" /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <ExpiryBadge expiry={batch.expiry_date} /><BatchStatusBadge status={batch.status} />
            <span className="text-ink-3">{fmtNum(batch.quantity)} units in batch</span>
          </div>
          {eligibility.eligible ? (
            <Alert tone="success" title="Eligibility checks passed">
              Active batch, at least {MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION} days of shelf life, storage compliant, no open quality report, verified facility.
              The server re-checks these rules, and each transfer still needs professional and regulatory approval.
            </Alert>
          ) : (
            <Alert tone="danger" title="This batch cannot be listed">
              <ul className="list-disc pl-4">{eligibility.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            </Alert>
          )}
          {eligibility.eligible && (
            <>
              <Field label="Quantity to list" htmlFor="ls-qty" required><Input id="ls-qty" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
              <Field label="Notes for receiving facilities" htmlFor="ls-notes"><Textarea id="ls-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. cold-chain log available" /></Field>
              <Checkbox id="ls-confirm" checked={confirm} onChange={setConfirm}
                label="I confirm this stock is genuine, undamaged, stored as required, and not subject to any recall or quality concern." />
            </>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
        </div>
      )}
    </Modal>
  );
}

export function EditMedicineDialog({ open, onClose, medicine, onDone }: { open: boolean; onClose: () => void; medicine: MedicineSummary; onDone: () => void }) {
  const toast = useToast();
  const [v, setV] = useState<MedicineInput>(medicine);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (open) {
      setV({
        name: medicine.name, generic_name: medicine.generic_name, brand_name: medicine.brand_name ?? '', category: medicine.category,
        dosage_form: medicine.dosage_form, strength: medicine.strength, manufacturer: medicine.manufacturer ?? '', unit: medicine.unit,
        storage_requirements: medicine.storage_requirements, requires_cold_chain: medicine.requires_cold_chain, min_stock_threshold: medicine.min_stock_threshold,
      });
      setErrors({});
      setError(null);
    }
  }, [open, medicine]);
  const submit = async () => {
    const e = validateMedicine(v);
    setErrors(e);
    if (Object.keys(e).length) return;
    setPending(true);
    try {
      await inventoryService.updateMedicine(medicine.id, { ...v, brand_name: v.brand_name || null, manufacturer: v.manufacturer || null });
      toast.success('Medicine updated');
      onDone();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Edit medicine" size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending}>Save changes</Button></>}>
      <MedicineFields value={v} onChange={setV} errors={errors} />
      {error && <Alert tone="danger" className="mt-4">{error}</Alert>}
    </Modal>
  );
}
