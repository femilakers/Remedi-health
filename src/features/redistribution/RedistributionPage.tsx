import { useMemo, useState } from 'react';
import { Search, Snowflake, Send, Truck, PackageCheck, XCircle, CheckCircle2, MapPin, Undo2, ShieldCheck, PackageOpen } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { redistributionService } from '@/services/redistribution';
import { facilityService } from '@/services/facilities';
import { MEDICINE_CATEGORIES, MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION } from '@/domain/constants';
import { daysToExpiry } from '@/domain/expiry';
import type { Facility, RedistributionRequest, SurplusListing, TransferRecord } from '@/types/domain';
import {
  Alert, Badge, Button, Card, Checkbox, EmptyState, ErrorState, ExpiryBadge, Field, Input, LoadingState, Modal, PageHeader, Select,
  StatusBadge, TableWrap, Tabs, Textarea, Toolbar, useToast, ConfirmDialog,
} from '@/components/ui';
import { errorMessage, fmtDate, fmtDateTime, fmtNum } from '@/lib/format';

type Tab = 'discover' | 'listings' | 'incoming' | 'outgoing' | 'transfers';

async function load() {
  const [listings, requests, transfers, facilities] = await Promise.all([
    redistributionService.listings(), redistributionService.requests(), redistributionService.transfers(), facilityService.list(),
  ]);
  return { listings, requests, transfers, facilities };
}

export function RedistributionPage() {
  const { facility, can } = useAuth();
  const q = useAsync(load, []);
  const [tab, setTab] = useState<Tab>('discover');
  const fid = facility?.id;
  const d = q.data;
  const fac = (id: string) => d?.facilities.find((f) => f.id === id);

  const counts = useMemo(() => ({
    discover: d?.listings.filter((l) => l.status === 'open' && l.facility_id !== fid).length ?? 0,
    listings: d?.listings.filter((l) => l.facility_id === fid && ['open', 'reserved'].includes(l.status)).length ?? 0,
    incoming: d?.requests.filter((r) => r.supplying_facility_id === fid && ['pending', 'approved'].includes(r.status)).length ?? 0,
    outgoing: d?.requests.filter((r) => r.requesting_facility_id === fid && ['pending', 'approved'].includes(r.status)).length ?? 0,
    transfers: d?.transfers.length ?? 0,
  }), [d, fid]);

  return (
    <>
      <PageHeader title="Redistribution network"
        description="Coordinate eligible surplus medicines between verified facilities. Every transfer requires professional and regulatory approval and keeps full batch traceability." />
      {facility && facility.verification_status !== 'verified' && (
        <Alert tone="warning" className="mb-4" title="Your facility is not yet verified">
          You can browse your own records, but listing and requesting surplus are enabled after verification by a platform administrator.
        </Alert>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'discover', label: 'Find medicines', count: counts.discover },
        { value: 'listings', label: 'My listings', count: counts.listings },
        { value: 'incoming', label: 'Requests to review', count: counts.incoming },
        { value: 'outgoing', label: 'My requests', count: counts.outgoing },
        { value: 'transfers', label: 'Transfers', count: counts.transfers },
      ]} />
      {q.loading && !d ? <LoadingState /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : d && (
        <>
          {tab === 'discover' && <Discover listings={d.listings.filter((l) => l.status === 'open' && l.facility_id !== fid)} fac={fac} canRequest={can('redistribution.request') && facility?.verification_status === 'verified'} onDone={q.reload} />}
          {tab === 'listings' && <MyListings listings={d.listings.filter((l) => l.facility_id === fid)} requests={d.requests} canManage={can('redistribution.list')} onDone={q.reload} />}
          {tab === 'incoming' && <Requests mode="incoming" requests={d.requests.filter((r) => r.supplying_facility_id === fid)} listings={d.listings} transfers={d.transfers} fac={fac} canManage={can('redistribution.review')} onDone={q.reload} />}
          {tab === 'outgoing' && <Requests mode="outgoing" requests={d.requests.filter((r) => r.requesting_facility_id === fid)} listings={d.listings} transfers={d.transfers} fac={fac} canManage={can('transfer.manage')} onDone={q.reload} />}
          {tab === 'transfers' && <Transfers transfers={d.transfers} fac={fac} />}
        </>
      )}
    </>
  );
}

function Discover({ listings, fac, canRequest, onDone }: { listings: SurplusListing[]; fac: (id: string) => Facility | undefined; canRequest: boolean; onDone: () => void }) {
  const [term, setTerm] = useState('');
  const [category, setCategory] = useState('');
  const [state, setState] = useState('');
  const [expiry, setExpiry] = useState('');
  const [target, setTarget] = useState<SurplusListing | null>(null);
  const states = Array.from(new Set(listings.map((l) => fac(l.facility_id)?.state).filter(Boolean) as string[])).sort();
  const rows = listings.filter((l) => {
    const t = term.trim().toLowerCase();
    const days = daysToExpiry(l.expiry_date);
    return (!t || [l.medicine_name, l.generic_name, l.manufacturer].some((v) => v?.toLowerCase().includes(t))) &&
      (!category || l.category === category) && (!state || fac(l.facility_id)?.state === state) &&
      (!expiry || (expiry === '90' ? days <= 90 : expiry === '180' ? days > 90 && days <= 180 : days > 180));
  }).sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));

  return (
    <Card>
      <Toolbar>
        <div className="relative flex-1 sm:min-w-[220px]">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-ink-3" aria-hidden />
          <Input className="pl-9" placeholder="Search medicine or manufacturer" aria-label="Search surplus" value={term} onChange={(e) => setTerm(e.target.value)} />
        </div>
        <Select aria-label="Category" className="sm:w-44" value={category} placeholder="All categories" options={MEDICINE_CATEGORIES} onChange={(e) => setCategory(e.target.value)} />
        <Select aria-label="Location" className="sm:w-40" value={state} placeholder="All states" options={states} onChange={(e) => setState(e.target.value)} />
        <Select aria-label="Expiry period" className="sm:w-48" value={expiry} placeholder="Any expiry" onChange={(e) => setExpiry(e.target.value)}
          options={[{ value: '90', label: 'Expires within 90 days' }, { value: '180', label: 'Expires in 91–180 days' }, { value: 'later', label: 'Expires after 180 days' }]} />
      </Toolbar>
      {!rows.length ? (
        <EmptyState icon={<PackageOpen className="h-6 w-6" />} title={listings.length ? 'No listings match these filters' : 'No surplus listed by other facilities'}
          description="Listings appear here when verified facilities offer eligible surplus." />
      ) : (
        <ul className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3">
          {rows.map((l) => {
            const f = fac(l.facility_id);
            return (
              <li key={l.id} className="flex flex-col rounded-xl border border-line p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{l.medicine_name} <span className="font-normal text-ink-3">{l.strength}</span></p>
                    <p className="text-xs text-ink-3">{l.dosage_form} · {l.category}</p>
                  </div>
                  <ExpiryBadge expiry={l.expiry_date} />
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <dt className="text-ink-3">Available</dt><dd className="text-right font-semibold tabular-nums">{fmtNum(l.quantity_available)}</dd>
                  <dt className="text-ink-3">Batch</dt><dd className="truncate text-right font-mono">{l.batch_number}</dd>
                  <dt className="text-ink-3">Expiry</dt><dd className="text-right">{fmtDate(l.expiry_date)}</dd>
                  <dt className="text-ink-3">Manufacturer</dt><dd className="truncate text-right">{l.manufacturer ?? '—'}</dd>
                  <dt className="text-ink-3">Listed</dt><dd className="text-right">{fmtDate(l.listed_at)}</dd>
                </dl>
                <p className="mt-3 flex items-center gap-1 text-xs text-ink-2"><MapPin className="h-3.5 w-3.5" />{f ? `${f.name} · ${f.lga ? f.lga + ', ' : ''}${f.state}` : 'Verified facility'}</p>
                <p className="mt-1 text-xs text-ink-3">{l.requires_cold_chain && <Snowflake className="mr-1 inline h-3 w-3 text-blue-600" />}{l.storage_requirements}</p>
                {l.notes && <p className="mt-2 rounded bg-navy-50 px-2 py-1.5 text-xs text-ink-2">{l.notes}</p>}
                <div className="mt-auto pt-3">
                  {canRequest ? <Button size="sm" className="w-full" icon={<Send className="h-3.5 w-3.5" />} onClick={() => setTarget(l)}>Request</Button>
                    : <p className="text-xs text-ink-3">Requests can be made by pharmacists and administrators of verified facilities.</p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <RequestDialog listing={target} onClose={() => setTarget(null)} onDone={onDone} />
    </Card>
  );
}

function RequestDialog({ listing, onClose, onDone }: { listing: SurplusListing | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  if (!listing) return null;
  const submit = async () => {
    const n = Number(qty);
    if (!Number.isInteger(n) || n <= 0 || n > listing.quantity_available) return setError(`Enter a whole number between 1 and ${listing.quantity_available}.`);
    if (reason.trim().length < 10) return setError('Explain the clinical or supply need (at least 10 characters).');
    setPending(true);
    setError(null);
    try {
      await redistributionService.request(listing.id, n, reason.trim());
      toast.success('Request sent to the supplying facility');
      setQty(''); setReason('');
      onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`Request ${listing.medicine_name} ${listing.strength}`} description={`Batch ${listing.batch_number} · ${fmtNum(listing.quantity_available)} available · expires ${fmtDate(listing.expiry_date)}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending}>Send request</Button></>}>
      <div className="space-y-4">
        <Field label="Quantity required" htmlFor="rq-qty" required><Input id="rq-qty" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        <Field label="Reason for request" htmlFor="rq-reason" required hint="Do not include patient-identifying information.">
          <Textarea id="rq-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Current stock below threshold due to increased admissions" />
        </Field>
        <Alert tone="info">Confirm that your facility can store this medicine as required ({listing.storage_requirements}) and use it before expiry.</Alert>
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

function MyListings({ listings, requests, canManage, onDone }: { listings: SurplusListing[]; requests: RedistributionRequest[]; canManage: boolean; onDone: () => void }) {
  const toast = useToast();
  const [target, setTarget] = useState<SurplusListing | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const withdraw = async () => {
    if (!target) return;
    setPending(true);
    try {
      await redistributionService.withdrawListing(target.id);
      toast.success('Listing withdrawn');
      setTarget(null);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  if (!listings.length) {
    return <Card><EmptyState icon={<PackageOpen className="h-6 w-6" />} title="You have not listed any surplus"
      description={`List eligible batches from a medicine's detail page (Inventory → medicine → batch actions → List as surplus). Batches need at least ${MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION} days of shelf life.`} /></Card>;
  }
  return (
    <Card>
      <TableWrap>
        <table className="table-base min-w-[820px]">
          <thead><tr><th>Medicine / batch</th><th>Expiry</th><th className="text-right">Listed</th><th className="text-right">Available</th><th className="text-right">Projected unused*</th><th>Requests</th><th>Status</th><th /></tr></thead>
          <tbody>
            {listings.map((l) => (
              <tr key={l.id}>
                <td><span className="font-medium">{l.medicine_name} {l.strength}</span><p className="font-mono text-xs text-ink-3">{l.batch_number}</p></td>
                <td><ExpiryBadge expiry={l.expiry_date} /></td>
                <td className="text-right tabular-nums">{fmtNum(l.quantity_listed)}</td>
                <td className="text-right tabular-nums">{fmtNum(l.quantity_available)}</td>
                <td className="text-right tabular-nums text-ink-3">{fmtNum(l.projected_unused_at_listing)}</td>
                <td className="text-ink-2">{requests.filter((r) => r.listing_id === l.id).length}</td>
                <td><StatusBadge status={l.status} /></td>
                <td>{canManage && ['open', 'reserved'].includes(l.status) && <Button size="sm" variant="ghost" icon={<Undo2 className="h-3.5 w-3.5" />} onClick={() => { setError(null); setTarget(l); }}>Withdraw</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <p className="px-4 py-3 text-xs text-ink-3">* Estimated at listing time from 90-day dispensing: units unlikely to be used at your facility before expiry.</p>
      <ConfirmDialog open={!!target} onClose={() => setTarget(null)} onConfirm={withdraw} pending={pending} error={error} title="Withdraw listing?" confirmLabel="Withdraw"
        message="The listing is removed from the network. Pending or approved (not yet dispatched) requests for it are cancelled and the requesting facilities are notified." />
    </Card>
  );
}

function Requests({ mode, requests, listings, transfers, fac, canManage, onDone }: {
  mode: 'incoming' | 'outgoing'; requests: RedistributionRequest[]; listings: SurplusListing[]; transfers: TransferRecord[];
  fac: (id: string) => Facility | undefined; canManage: boolean; onDone: () => void;
}) {
  const toast = useToast();
  const [review, setReview] = useState<RedistributionRequest | null>(null);
  const [receive, setReceive] = useState<TransferRecord | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'dispatch' | 'cancel'; r: RedistributionRequest } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runConfirm = async () => {
    if (!confirm) return;
    setPending(true);
    setError(null);
    try {
      if (confirm.kind === 'dispatch') await redistributionService.dispatch(confirm.r.id);
      else await redistributionService.cancel(confirm.r.id);
      toast.success(confirm.kind === 'dispatch' ? 'Transfer dispatched and stock deducted' : 'Request cancelled');
      setConfirm(null);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  if (!requests.length) {
    return <Card><EmptyState title={mode === 'incoming' ? 'No requests for your listings' : 'You have not requested any medicines'}
      description={mode === 'outgoing' ? 'Use “Find medicines” to search surplus offered by verified facilities.' : undefined} /></Card>;
  }
  return (
    <Card>
      <ul className="divide-y divide-line">
        {requests.map((r) => {
          const l = listings.find((x) => x.id === r.listing_id);
          const t = transfers.find((x) => x.request_id === r.id);
          const other = fac(mode === 'incoming' ? r.requesting_facility_id : r.supplying_facility_id);
          return (
            <li key={r.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-start">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{l?.medicine_name ?? 'Medicine'} {l?.strength}</span>
                  <StatusBadge status={t?.status === 'in_transit' ? 'in_transit' : r.status} />
                  {r.regulatory_confirmation && <Badge tone="teal" icon={<ShieldCheck className="h-3 w-3" />}>Approval confirmed</Badge>}
                </div>
                <p className="mt-1 text-sm text-ink-2">
                  {mode === 'incoming' ? 'From' : 'To'} <strong>{other?.name ?? 'facility'}</strong>{other ? ` (${other.state})` : ''} ·
                  requested {fmtNum(r.quantity_requested)}{r.quantity_approved ? ` · approved ${fmtNum(r.quantity_approved)}` : ''} · batch <span className="font-mono">{l?.batch_number}</span>
                </p>
                <p className="mt-1 text-sm text-ink-3">“{r.reason}”</p>
                {r.review_notes && <p className="mt-1 text-xs whitespace-pre-line text-ink-3">Review: {r.review_notes}</p>}
                <p className="mt-1 text-xs text-ink-3">Requested {fmtDateTime(r.created_at)}{r.reviewed_at ? ` · reviewed ${fmtDateTime(r.reviewed_at)}` : ''}</p>
              </div>
              {canManage && (
                <div className="flex flex-wrap gap-2">
                  {mode === 'incoming' && r.status === 'pending' && <Button size="sm" onClick={() => setReview(r)}>Review</Button>}
                  {mode === 'incoming' && r.status === 'approved' && !t && (
                    <Button size="sm" variant="accent" icon={<Truck className="h-3.5 w-3.5" />} onClick={() => { setError(null); setConfirm({ kind: 'dispatch', r }); }}>Dispatch</Button>
                  )}
                  {mode === 'outgoing' && ['pending', 'approved'].includes(r.status) && !t && (
                    <Button size="sm" variant="secondary" onClick={() => { setError(null); setConfirm({ kind: 'cancel', r }); }}>Cancel request</Button>
                  )}
                  {mode === 'outgoing' && t?.status === 'in_transit' && (
                    <Button size="sm" variant="accent" icon={<PackageCheck className="h-3.5 w-3.5" />} onClick={() => setReceive(t)}>Confirm receipt</Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <ReviewDialog request={review} listing={listings.find((l) => l.id === review?.listing_id)} onClose={() => setReview(null)} onDone={onDone} />
      <ReceiveDialog transfer={receive} onClose={() => setReceive(null)} onDone={onDone} />
      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} onConfirm={runConfirm} pending={pending} error={error}
        title={confirm?.kind === 'dispatch' ? 'Dispatch this transfer?' : 'Cancel this request?'}
        confirmLabel={confirm?.kind === 'dispatch' ? 'Dispatch' : 'Cancel request'} danger={confirm?.kind === 'cancel'}
        message={confirm?.kind === 'dispatch'
          ? `${fmtNum(confirm.r.quantity_approved)} units will be deducted from the batch and recorded as in transit. Eligibility is re-checked before dispatch.`
          : 'The supplying facility will be notified. Any reserved quantity returns to the listing.'} />
    </Card>
  );
}

function ReviewDialog({ request, listing, onClose, onDone }: { request: RedistributionRequest | null; listing?: SurplusListing; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [qty, setQty] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmReg, setConfirmReg] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<null | 'approve' | 'reject'>(null);
  if (!request) return null;
  const decide = async (approve: boolean) => {
    const n = qty ? Number(qty) : request.quantity_requested;
    if (approve) {
      if (!Number.isInteger(n) || n <= 0 || n > request.quantity_requested) return setError(`Approved quantity must be between 1 and ${request.quantity_requested}.`);
      if (!confirmReg) return setError('Confirm that professional and regulatory approval has been obtained.');
    } else if (notes.trim().length < 3) return setError('Give a short reason for rejecting.');
    setPending(approve ? 'approve' : 'reject');
    setError(null);
    try {
      await redistributionService.review(request.id, approve, { quantity: approve ? n : undefined, notes: notes.trim() || undefined, regulatoryConfirmation: confirmReg });
      toast.success(approve ? 'Request approved — quantity reserved' : 'Request rejected');
      setQty(''); setNotes(''); setConfirmReg(false);
      onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(null);
    }
  };
  return (
    <Modal open onClose={onClose} title="Review redistribution request" description={listing ? `${listing.medicine_name} ${listing.strength} · batch ${listing.batch_number} · ${fmtNum(listing.quantity_available)} available` : undefined}
      footer={<>
        <Button variant="secondary" icon={<XCircle className="h-4 w-4" />} onClick={() => decide(false)} loading={pending === 'reject'} disabled={!!pending}>Reject</Button>
        <Button icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => decide(true)} loading={pending === 'approve'} disabled={!!pending}>Approve</Button>
      </>}>
      <div className="space-y-4">
        <p className="rounded-lg bg-navy-50 p-3 text-sm text-ink-2">“{request.reason}”</p>
        <Field label="Quantity to approve" htmlFor="rv-qty" hint={`Requested: ${request.quantity_requested}`}>
          <Input id="rv-qty" inputMode="numeric" placeholder={String(request.quantity_requested)} value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label="Notes" htmlFor="rv-notes"><Textarea id="rv-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <Checkbox id="rv-reg" checked={confirmReg} onChange={setConfirmReg}
          label="Professional and regulatory approval for this transfer has been obtained"
          description="Being unexpired does not make a medicine legally transferable. Confirm the transfer complies with applicable PCN/NAFDAC and institutional requirements." />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

function ReceiveDialog({ transfer, onClose, onDone }: { transfer: TransferRecord | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [condition, setCondition] = useState<'good' | 'damaged'>('good');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  if (!transfer) return null;
  const submit = async () => {
    setPending(true);
    setError(null);
    try {
      await redistributionService.receive(transfer.id, condition, notes.trim() || undefined);
      toast.success('Receipt recorded — stock added to your inventory with the original batch number');
      onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="Confirm receipt" description={`${transfer.medicine_name} · batch ${transfer.batch_number} · ${fmtNum(transfer.quantity)} units`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending}>Record receipt</Button></>}>
      <div className="space-y-4">
        <Field label="Condition on arrival" htmlFor="rc-cond">
          <Select id="rc-cond" value={condition} onChange={(e) => setCondition(e.target.value as 'good' | 'damaged')}
            options={[{ value: 'good', label: 'Good — packaging intact, storage conditions maintained' }, { value: 'damaged', label: 'Damaged or storage conditions not maintained' }]} />
        </Field>
        {condition === 'damaged' && <Alert tone="warning">The received batch will be marked damaged and cannot be dispensed. Consider submitting a quality report.</Alert>}
        <Field label="Notes" htmlFor="rc-notes"><Textarea id="rc-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

function Transfers({ transfers, fac }: { transfers: TransferRecord[]; fac: (id: string) => Facility | undefined }) {
  if (!transfers.length) return <Card><EmptyState icon={<Truck className="h-6 w-6" />} title="No transfers yet" description="Transfers are created when an approved request is dispatched." /></Card>;
  return (
    <Card>
      <TableWrap>
        <table className="table-base min-w-[900px]">
          <thead><tr><th>Medicine / batch</th><th>From → To</th><th className="text-right">Qty</th><th>Batch expiry</th><th>Dispatched</th><th>Received</th><th>Status</th></tr></thead>
          <tbody>
            {transfers.map((t) => (
              <tr key={t.id}>
                <td><span className="font-medium">{t.medicine_name}</span><p className="font-mono text-xs text-ink-3">{t.batch_number}</p></td>
                <td className="text-ink-2">{fac(t.from_facility_id)?.name ?? '—'} → {fac(t.to_facility_id)?.name ?? '—'}</td>
                <td className="text-right tabular-nums">{fmtNum(t.quantity)}</td>
                <td>{fmtDate(t.expiry_date)}</td>
                <td className="text-ink-2">{fmtDateTime(t.dispatched_at)}</td>
                <td className="text-ink-2">{t.received_at ? fmtDateTime(t.received_at) : '—'}{t.condition_on_arrival && <span className="block text-xs">Condition: {t.condition_on_arrival}</span>}</td>
                <td><StatusBadge status={t.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <p className="px-4 py-3 text-xs text-ink-3">Batch numbers are preserved end-to-end: the receiving facility's stock carries the source batch number and a link to this transfer.</p>
    </Card>
  );
}
