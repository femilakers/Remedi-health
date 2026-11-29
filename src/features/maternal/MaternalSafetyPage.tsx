import { useMemo, useState } from 'react';
import { ExternalLink, HeartPulse, Search, Plus, Pencil, AlertTriangle, BookOpen, ClipboardCheck, X } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { maternalService, type ReferenceInput } from '@/services/safety';
import type { InteractionFlag, MaternalSafetyReference, MedicationReview, PregnancyStage } from '@/types/domain';
import {
  Alert, Badge, Button, Card, CardHeader, Checkbox, DataKind, EmptyState, ErrorState, Field, Input, LoadingState, Modal, PageHeader, Select,
  StatusBadge, Tabs, Textarea, useToast,
} from '@/components/ui';
import { errorMessage, fmtDate, fmtDateTime, humanize } from '@/lib/format';

type Tab = 'references' | 'check' | 'reviews';

async function load() {
  const [refs, flags, reviews] = await Promise.all([maternalService.references(), maternalService.interactionFlags(), maternalService.reviews()]);
  return { refs, flags, reviews };
}

export function MaternalSafetyPage() {
  const { can } = useAuth();
  const q = useAsync(load, []);
  const [tab, setTab] = useState<Tab>('references');
  return (
    <>
      <PageHeader eyebrow="Educational & professional support" title="Maternal medication safety"
        description="Reference information about medicines in pregnancy and breastfeeding, with sources, review status and a route to qualified clinical review." />
      <Alert tone="warning" className="mb-5" title="For healthcare professionals — not a substitute for clinical judgement">
        This module does not diagnose, prescribe, or advise anyone to start or stop a medicine. Information is shown only with its source and review status.
        Where no approved reference exists, no safety statement is made. Pregnant or breastfeeding women should not change medicines without speaking to their healthcare provider.
      </Alert>
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'references', label: <span className="flex items-center gap-1.5"><BookOpen className="h-4 w-4" />References</span>, count: q.data?.refs.length },
        { value: 'check', label: <span className="flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" />Check & request review</span> },
        { value: 'reviews', label: <span className="flex items-center gap-1.5"><ClipboardCheck className="h-4 w-4" />Review records</span>, count: q.data?.reviews.filter((r) => r.status !== 'completed').length },
      ]} />
      {q.loading && !q.data ? <LoadingState /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : q.data && (
        <>
          {tab === 'references' && <References refs={q.data.refs} flags={q.data.flags} canEdit={can('maternal.edit_references')} onDone={q.reload} />}
          {tab === 'check' && <Check refs={q.data.refs} flags={q.data.flags} canSubmit={can('maternal.submit_review')} onDone={() => { void q.reload(); setTab('reviews'); }} />}
          {tab === 'reviews' && <Reviews reviews={q.data.reviews} canReview={can('maternal.review')} onDone={q.reload} />}
        </>
      )}
    </>
  );
}

const EVIDENCE_TONE = { established: 'success', limited: 'warning', insufficient: 'neutral', unverified: 'neutral' } as const;

function ReferenceBody({ r }: { r: MaternalSafetyReference }) {
  const approved = r.review_status === 'approved';
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-1.5">
        <StatusBadge status={r.review_status} />
        <Badge tone={EVIDENCE_TONE[r.evidence_status]}>Evidence: {r.evidence_status}</Badge>
        {r.is_demo && <DataKind kind="demo" />}
      </div>
      {approved ? (
        <>
          <p className="text-ink">{r.summary}</p>
          {r.pregnancy_considerations && <p><span className="font-medium">Pregnancy: </span><span className="text-ink-2">{r.pregnancy_considerations}</span></p>}
          {r.lactation_considerations && <p><span className="font-medium">Breastfeeding: </span><span className="text-ink-2">{r.lactation_considerations}</span></p>}
        </>
      ) : (
        <Alert tone="info">This entry has not been approved by a clinical reviewer, so no safety statement is shown. Consult the source directly and refer to a qualified professional.</Alert>
      )}
      {r.source_url ? (
        <a href={r.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-teal-700 hover:underline">
          {r.source_title ?? 'Source'}{r.source_publisher ? ` — ${r.source_publisher}` : ''} <ExternalLink className="h-3.5 w-3.5" />
        </a>
      ) : <p className="text-xs text-ink-3">No source recorded.</p>}
      <p className="text-xs text-ink-3">Last reviewed: {fmtDate(r.last_reviewed_at)}</p>
      {r.is_demo && <p className="text-xs text-ink-3">Demonstration entry citing a public source. Verify against the current source before any real-world use.</p>}
    </div>
  );
}

function References({ refs, flags, canEdit, onDone }: { refs: MaternalSafetyReference[]; flags: InteractionFlag[]; canEdit: boolean; onDone: () => void }) {
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<MaternalSafetyReference | 'new' | null>(null);
  const rows = refs.filter((r) => !term || [r.generic_name, r.drug_class].some((v) => v?.toLowerCase().includes(term.toLowerCase())));
  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <Card className="xl:col-span-2">
        <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:p-4">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-ink-3" aria-hidden />
            <Input className="pl-9" placeholder="Search by generic name or class" aria-label="Search references" value={term} onChange={(e) => setTerm(e.target.value)} />
          </div>
          {canEdit && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setEdit('new')}>Add reference</Button>}
        </div>
        {!rows.length ? <EmptyState icon={<HeartPulse className="h-6 w-6" />} title="No references found"
          description="No entry exists for this medicine. That means no information has been reviewed — not that it is safe. Request a clinical review instead." /> : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <button className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-navy-50" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium capitalize">{r.generic_name}</span>
                    <span className="text-xs text-ink-3">{r.drug_class ?? '—'}</span>
                  </span>
                  <StatusBadge status={r.review_status} />
                </button>
                {open === r.id && (
                  <div className="border-t border-line bg-navy-50/40 px-4 py-4">
                    <ReferenceBody r={r} />
                    {canEdit && <Button size="sm" variant="secondary" className="mt-3" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdit(r)}>Edit / review</Button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader title="Interaction flags" subtitle="Pairs that trigger review when recorded together" />
        <ul className="divide-y divide-line">
          {flags.map((f) => (
            <li key={f.id} className="space-y-1 px-4 py-3 text-sm">
              <p className="font-medium capitalize">{f.drug_a} + {f.drug_b} <StatusBadge status={f.review_status} /></p>
              <p className="text-ink-2">{f.concern}</p>
              {f.source_url && <a className="inline-flex items-center gap-1 text-xs text-teal-700 hover:underline" href={f.source_url} target="_blank" rel="noopener noreferrer">{f.source_title} <ExternalLink className="h-3 w-3" /></a>}
            </li>
          ))}
          {!flags.length && <li className="px-4 py-6 text-center text-sm text-ink-3">No interaction flags recorded.</li>}
        </ul>
      </Card>
      <ReferenceDialog value={edit} onClose={() => setEdit(null)} onDone={onDone} />
    </div>
  );
}

function ReferenceDialog({ value, onClose, onDone }: { value: MaternalSafetyReference | 'new' | null; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const initial: ReferenceInput = value && value !== 'new' ? value : {
    generic_name: '', drug_class: '', summary: '', pregnancy_considerations: '', lactation_considerations: '', evidence_status: 'unverified',
    source_title: '', source_publisher: '', source_url: '', review_status: 'draft',
  };
  const [v, setV] = useState<ReferenceInput>(initial);
  const [key, setKey] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  if (key !== value) { setKey(value); setV(initial); setError(null); }
  if (!value) return null;
  const set = <K extends keyof ReferenceInput>(k: K, x: ReferenceInput[K]) => setV({ ...v, [k]: x });
  const submit = async () => {
    if (v.generic_name.trim().length < 2) return setError('Generic name is required.');
    if (v.summary.trim().length < 10) return setError('Summary is required.');
    if (v.source_url && !/^https:\/\//.test(v.source_url)) return setError('Source URL must start with https://');
    if (v.review_status === 'approved' && (!v.source_title || !v.source_url)) return setError('An approved entry must cite a verifiable source (title and https link).');
    if (v.review_status === 'approved' && v.evidence_status === 'unverified') return setError('Set the evidence status before approving.');
    setPending(true);
    try {
      await maternalService.saveReference({
        ...v, drug_class: v.drug_class || null, pregnancy_considerations: v.pregnancy_considerations || null,
        lactation_considerations: v.lactation_considerations || null, source_title: v.source_title || null,
        source_publisher: v.source_publisher || null, source_url: v.source_url || null,
      }, user!.id, value === 'new' ? undefined : value.id);
      toast.success('Reference saved');
      onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open onClose={onClose} size="lg" title={value === 'new' ? 'Add safety reference' : `Edit ${value.generic_name}`}
      description="Only record statements supported by the cited source. Do not invent pregnancy classifications."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Generic name" htmlFor="rf-name" required><Input id="rf-name" value={v.generic_name} onChange={(e) => set('generic_name', e.target.value)} /></Field>
        <Field label="Drug class" htmlFor="rf-class"><Input id="rf-class" value={v.drug_class ?? ''} onChange={(e) => set('drug_class', e.target.value)} /></Field>
        <Field label="Summary (as stated by the source)" htmlFor="rf-sum" required className="sm:col-span-2"><Textarea id="rf-sum" value={v.summary} onChange={(e) => set('summary', e.target.value)} /></Field>
        <Field label="Pregnancy considerations" htmlFor="rf-preg" className="sm:col-span-2"><Textarea id="rf-preg" rows={2} value={v.pregnancy_considerations ?? ''} onChange={(e) => set('pregnancy_considerations', e.target.value)} /></Field>
        <Field label="Breastfeeding considerations" htmlFor="rf-lact" className="sm:col-span-2"><Textarea id="rf-lact" rows={2} value={v.lactation_considerations ?? ''} onChange={(e) => set('lactation_considerations', e.target.value)} /></Field>
        <Field label="Source title" htmlFor="rf-st"><Input id="rf-st" value={v.source_title ?? ''} onChange={(e) => set('source_title', e.target.value)} /></Field>
        <Field label="Publisher" htmlFor="rf-pub"><Input id="rf-pub" value={v.source_publisher ?? ''} onChange={(e) => set('source_publisher', e.target.value)} /></Field>
        <Field label="Source URL (https)" htmlFor="rf-url" className="sm:col-span-2"><Input id="rf-url" type="url" value={v.source_url ?? ''} onChange={(e) => set('source_url', e.target.value)} /></Field>
        <Field label="Evidence status" htmlFor="rf-ev">
          <Select id="rf-ev" value={v.evidence_status} onChange={(e) => set('evidence_status', e.target.value as ReferenceInput['evidence_status'])}
            options={['established', 'limited', 'insufficient', 'unverified'].map((x) => ({ value: x, label: humanize(x) }))} />
        </Field>
        <Field label="Review status" htmlFor="rf-rs">
          <Select id="rf-rs" value={v.review_status} onChange={(e) => set('review_status', e.target.value as ReferenceInput['review_status'])}
            options={['draft', 'under_review', 'approved', 'retired'].map((x) => ({ value: x, label: humanize(x) }))} />
        </Field>
        {error && <Alert tone="danger" className="sm:col-span-2">{error}</Alert>}
      </div>
    </Modal>
  );
}

function Check({ refs, flags, canSubmit, onDone }: { refs: MaternalSafetyReference[]; flags: InteractionFlag[]; canSubmit: boolean; onDone: () => void }) {
  const { facility } = useAuth();
  const toast = useToast();
  const [input, setInput] = useState('');
  const [names, setNames] = useState<string[]>([]);
  const [stage, setStage] = useState<PregnancyStage>('unknown');
  const [lactating, setLactating] = useState(false);
  const [concern, setConcern] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const add = () => {
    const n = input.trim().toLowerCase();
    if (n && !names.includes(n) && names.length < 10) setNames([...names, n]);
    setInput('');
  };
  const matched = useMemo(() => names.map((n) => ({ n, ref: refs.find((r) => r.generic_name.toLowerCase() === n) })), [names, refs]);
  const pairs = useMemo(() => flags.filter((f) => f.review_status !== 'retired' && names.includes(f.drug_a) && names.includes(f.drug_b)), [flags, names]);

  const submit = async () => {
    if (!names.length) return setError('Add at least one medicine (generic name).');
    if (concern.trim().length < 10) return setError('Describe the concern for the reviewer (at least 10 characters).');
    if (!facility) return setError('You must belong to a facility to submit a review.');
    setPending(true);
    setError(null);
    try {
      await maternalService.submitReview(facility.id, { medicine_names: names, pregnancy_stage: stage, lactating, concern: concern.trim(), priority: urgent ? 'urgent' : 'routine' });
      toast.success('Submitted for clinical review');
      setNames([]); setConcern(''); setUrgent(false);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card className="p-4 sm:p-5">
        <h2 className="mb-3 text-sm font-semibold">Medicines to check</h2>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <Input aria-label="Generic name" placeholder="Generic name, e.g. folic acid" value={input} onChange={(e) => setInput(e.target.value)} list="ref-names" />
          <datalist id="ref-names">{refs.map((r) => <option key={r.id} value={r.generic_name} />)}</datalist>
          <Button type="submit" variant="secondary" icon={<Plus className="h-4 w-4" />}>Add</Button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2">
          {names.map((n) => (
            <span key={n} className="inline-flex items-center gap-1 rounded-full bg-navy-50 py-1 pr-1 pl-3 text-sm capitalize">
              {n}<button onClick={() => setNames(names.filter((x) => x !== n))} className="rounded-full p-0.5 hover:bg-navy-100" aria-label={`Remove ${n}`}><X className="h-3.5 w-3.5" /></button>
            </span>
          ))}
        </div>
        {names.length > 0 && (
          <div className="mt-4 space-y-3">
            {pairs.map((f) => (
              <Alert key={f.id} tone="warning" title={<span className="capitalize">Flag for review: {f.drug_a} + {f.drug_b}</span>}>
                {f.concern} {f.source_url && <a className="underline" href={f.source_url} target="_blank" rel="noopener noreferrer">{f.source_title}</a>}
              </Alert>
            ))}
            {matched.map(({ n, ref }) => (
              <div key={n} className="rounded-lg border border-line p-3">
                <p className="mb-2 font-medium capitalize">{n}</p>
                {ref ? <ReferenceBody r={ref} /> : <Alert tone="info">No reference entry for this medicine. No safety information can be shown — request a clinical review.</Alert>}
              </div>
            ))}
          </div>
        )}
      </Card>
      <Card className="p-4 sm:p-5">
        <h2 className="mb-1 text-sm font-semibold">Request professional review</h2>
        <p className="mb-4 text-xs text-ink-3">Do not enter names, hospital numbers or other patient identifiers. Interaction flags are computed on the server from reviewed reference data.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Pregnancy stage" htmlFor="ck-stage">
            <Select id="ck-stage" value={stage} onChange={(e) => setStage(e.target.value as PregnancyStage)}
              options={['unknown', 'first_trimester', 'second_trimester', 'third_trimester', 'postpartum'].map((s) => ({ value: s, label: humanize(s) }))} />
          </Field>
          <div className="flex flex-col justify-end gap-2 pb-1">
            <Checkbox id="ck-lact" label="Breastfeeding" checked={lactating} onChange={setLactating} />
            <Checkbox id="ck-urgent" label="Urgent" checked={urgent} onChange={setUrgent} />
          </div>
          <Field label="Concern for the reviewer" htmlFor="ck-concern" required className="sm:col-span-2">
            <Textarea id="ck-concern" rows={4} value={concern} onChange={(e) => setConcern(e.target.value)} placeholder="What needs review and why?" />
          </Field>
        </div>
        {error && <Alert tone="danger" className="mt-4">{error}</Alert>}
        <Button className="mt-4" onClick={submit} loading={pending} disabled={!canSubmit}>Submit for clinical review</Button>
      </Card>
    </div>
  );
}

function Reviews({ reviews, canReview, onDone }: { reviews: MedicationReview[]; canReview: boolean; onDone: () => void }) {
  const toast = useToast();
  const [target, setTarget] = useState<MedicationReview | null>(null);
  const [status, setStatus] = useState<'under_review' | 'info_required' | 'completed'>('under_review');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submit = async () => {
    if (!target) return;
    if (notes.trim().length < 2) return setError('Reviewer notes are required.');
    setPending(true);
    try {
      await maternalService.decideReview(target.id, status, notes.trim());
      toast.success('Review updated');
      setTarget(null);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  if (!reviews.length) return <Card><EmptyState icon={<ClipboardCheck className="h-6 w-6" />} title="No review records" description="Use “Check & request review” to send a medication question to a clinical reviewer." /></Card>;
  return (
    <Card>
      <ul className="divide-y divide-line">
        {reviews.map((r) => (
          <li key={r.id} className="flex flex-col gap-3 p-4 lg:flex-row">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold capitalize">{r.medicine_names.join(', ')}</span>
                <StatusBadge status={r.status} /><StatusBadge status={r.priority} />
              </div>
              <p className="text-xs text-ink-3">{humanize(r.pregnancy_stage)}{r.lactating ? ' · breastfeeding' : ''} · submitted {fmtDateTime(r.created_at)}</p>
              <p className="text-sm text-ink-2">{r.concern}</p>
              {r.flags.length > 0 && (
                <ul className="space-y-1 text-xs">
                  {r.flags.map((f, i) => (
                    <li key={i} className="flex items-start gap-1.5 text-ink-2">
                      <AlertTriangle className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${f.type === 'interaction' ? 'text-red-600' : 'text-amber-600'}`} />
                      {f.type === 'interaction' ? <span className="capitalize-first">Interaction flag: {f.drugs.join(' + ')} — {f.concern}</span>
                        : <span>No approved reference for <span className="capitalize">{f.drug}</span></span>}
                    </li>
                  ))}
                </ul>
              )}
              {r.reviewer_notes && <p className="rounded bg-teal-50 px-3 py-2 text-sm text-teal-900"><strong>Reviewer:</strong> {r.reviewer_notes}{r.reviewed_at && <span className="block text-xs text-teal-800/70">{fmtDateTime(r.reviewed_at)}</span>}</p>}
            </div>
            {canReview && r.status !== 'completed' && (
              <div><Button size="sm" onClick={() => { setTarget(r); setStatus('under_review'); setNotes(''); setError(null); }}>Review</Button></div>
            )}
          </li>
        ))}
      </ul>
      {target && (
        <Modal open onClose={() => setTarget(null)} title="Clinical review" description={target.medicine_names.join(', ')}
          footer={<><Button variant="secondary" onClick={() => setTarget(null)}>Cancel</Button><Button onClick={submit} loading={pending}>Save review</Button></>}>
          <div className="space-y-4">
            <Field label="Status" htmlFor="rv-status">
              <Select id="rv-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}
                options={[{ value: 'under_review', label: 'Under review' }, { value: 'info_required', label: 'Additional information required' }, { value: 'completed', label: 'Completed' }]} />
            </Field>
            <Field label="Reviewer notes" htmlFor="rv-notes" required hint="Reference the sources used. Recommendations belong in the clinical record and local protocols.">
              <Textarea id="rv-notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
          </div>
        </Modal>
      )}
    </Card>
  );
}
