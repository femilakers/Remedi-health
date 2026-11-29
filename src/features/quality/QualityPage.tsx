import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, ShieldAlert, Activity, ExternalLink, Flag, MessageSquare } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { qualityService, type AdrInput, type QualityInput } from '@/services/safety';
import { facilityService } from '@/services/facilities';
import type { AdrReport, QualityReport, ReportStatus } from '@/types/domain';
import {
  Alert, Badge, Button, Card, Checkbox, EmptyState, ErrorState, Field, Input, LoadingState, Modal, PageHeader, Select, StatusBadge,
  TableWrap, Tabs, Textarea, Toolbar, useToast, StatCard,
} from '@/components/ui';
import { errorMessage, fmtDate, fmtDateTime, humanize } from '@/lib/format';

type Kind = 'quality' | 'adr';
type AnyReport = (QualityReport & { kind: 'quality' }) | (AdrReport & { kind: 'adr' });
const STATUSES: ReportStatus[] = ['submitted', 'under_review', 'info_required', 'escalated', 'closed'];
const NAFDAC_URL = 'https://nafdac.gov.ng/';

async function load() {
  const [qr, adr, facilities] = await Promise.all([qualityService.qualityReports(), qualityService.adrReports(), facilityService.list()]);
  return { qr, adr, facilities };
}

export function QualityPage() {
  const { can, role } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = useAsync(load, []);
  const [tab, setTab] = useState<Kind>('quality');
  const [status, setStatus] = useState('');
  const [form, setForm] = useState<Kind | null>(null);
  const [detail, setDetail] = useState<AnyReport | null>(null);
  const reviewer = can('reports.review');
  const prefill = { batch: params.get('report') ?? '', medicine: params.get('medicine') ?? '' };

  useEffect(() => {
    if (params.get('report') !== null) setForm('quality');
  }, [params]);

  const reports: AnyReport[] = useMemo(() => {
    if (!q.data) return [];
    const list: AnyReport[] = tab === 'quality' ? q.data.qr.map((r) => ({ ...r, kind: 'quality' as const })) : q.data.adr.map((r) => ({ ...r, kind: 'adr' as const }));
    return list.filter((r) => !status || r.status === status);
  }, [q.data, tab, status]);
  const all = q.data ? [...q.data.qr, ...q.data.adr] : [];
  const facName = (id: string) => q.data?.facilities.find((f) => f.id === id)?.name ?? 'Facility';

  return (
    <>
      <PageHeader title={reviewer ? 'Quality & pharmacovigilance review' : 'Quality & adverse drug reactions'}
        description="Report suspected substandard or falsified medicines, batch concerns, damaged products and adverse drug reactions. Reports are reviewed by qualified reviewers before any conclusion is drawn."
        actions={can('reports.submit') && role !== 'platform_admin' ? <>
          <Button variant="secondary" icon={<Activity className="h-4 w-4" />} onClick={() => setForm('adr')}>Report ADR</Button>
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setForm('quality')}>Report quality concern</Button>
        </> : undefined} />
      <Alert tone="info" className="mb-5">
        A report records a <strong>suspicion</strong>. It does not declare a medicine falsified or unsafe. Open reports on a batch block it from redistribution until closed.
        Serious cases can be escalated to <a href={NAFDAC_URL} target="_blank" rel="noopener noreferrer" className="font-medium underline">NAFDAC</a> through its official reporting channels.
      </Alert>
      {reviewer && q.data && (
        <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
          {STATUSES.map((s) => <StatCard key={s} label={humanize(s)} value={all.filter((r) => r.status === s).length} />)}
        </div>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'quality', label: <span className="flex items-center gap-1.5"><ShieldAlert className="h-4 w-4" />Medicine quality</span>, count: q.data?.qr.length },
        { value: 'adr', label: <span className="flex items-center gap-1.5"><Activity className="h-4 w-4" />Adverse drug reactions</span>, count: q.data?.adr.length },
      ]} />
      <Card>
        <Toolbar>
          <Select aria-label="Status" className="sm:w-56" value={status} placeholder="All statuses" onChange={(e) => setStatus(e.target.value)}
            options={STATUSES.map((s) => ({ value: s, label: humanize(s) }))} />
        </Toolbar>
        {q.loading && !q.data ? <LoadingState /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : !reports.length ? (
          <EmptyState title="No reports" description="Reports you submit, and their review history, appear here." />
        ) : (
          <TableWrap>
            <table className="table-base min-w-[820px]">
              <thead><tr><th>Report</th><th>Medicine</th><th>{tab === 'quality' ? 'Category' : 'Severity'}</th>{reviewer && <th>Facility</th>}<th>Submitted</th><th>Status</th></tr></thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id} className="cursor-pointer" onClick={() => setDetail(r)}>
                    <td className="font-mono text-xs">{r.report_number}</td>
                    <td><span className="font-medium">{r.medicine_name}</span>{r.batch_number && <p className="font-mono text-xs text-ink-3">{r.batch_number}</p>}</td>
                    <td>{r.kind === 'quality' ? humanize(r.category) : <Badge tone={['severe', 'life_threatening', 'fatal'].includes(r.severity) ? 'critical' : 'warning'}>{humanize(r.severity)}</Badge>}</td>
                    {reviewer && <td className="text-ink-2">{facName(r.facility_id)}</td>}
                    <td className="text-ink-2">{fmtDate(r.created_at)}</td>
                    <td><div className="flex flex-wrap gap-1"><StatusBadge status={r.status} />{r.nafdac_escalated && <Badge tone="critical" icon={<Flag className="h-3 w-3" />}>NAFDAC</Badge>}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
      <ReportForm kind={form} prefill={prefill} onClose={() => { setForm(null); if (params.get('report') !== null) setParams({}, { replace: true }); }}
        onDone={() => { setTab(form ?? 'quality'); void q.reload(); }} />
      <ReportDetail report={detail} reviewer={reviewer} facility={detail ? facName(detail.facility_id) : ''} onClose={() => setDetail(null)} onDone={q.reload} />
    </>
  );
}

function ReportForm({ kind, prefill, onClose, onDone }: { kind: Kind | null; prefill: { batch: string; medicine: string }; onClose: () => void; onDone: () => void }) {
  const { facility } = useAuth();
  const toast = useToast();
  const [qv, setQv] = useState<QualityInput>({ category: 'substandard', medicine_name: '', batch_number: '', manufacturer: '', batch_id: null, quantity_affected: null, description: '' });
  const [av, setAv] = useState<AdrInput>({ medicine_name: '', batch_number: '', manufacturer: '', reaction_description: '', onset_date: null, severity: 'moderate', outcome: 'unknown', patient_age_group: 'unknown', pregnancy_related: false });
  const [noPii, setNoPii] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!kind) return;
    setQv((v) => ({ ...v, medicine_name: prefill.medicine || '', batch_number: prefill.batch || '', description: '' }));
    setAv((v) => ({ ...v, medicine_name: '', reaction_description: '' }));
    setNoPii(false);
    setError(null);
  }, [kind, prefill.batch, prefill.medicine]);
  if (!kind) return null;

  const submit = async () => {
    if (!facility) return setError('You must belong to a facility to submit reports.');
    if (!noPii) return setError('Confirm that the report contains no patient-identifying information.');
    setPending(true);
    setError(null);
    try {
      if (kind === 'quality') {
        if (qv.medicine_name.trim().length < 2) throw new Error('Medicine name is required.');
        if (qv.description.trim().length < 10) throw new Error('Describe the concern (at least 10 characters).');
        const r = await qualityService.submitQuality(facility.id, { ...qv, batch_number: qv.batch_number || null, manufacturer: qv.manufacturer || null });
        toast.success(`Report ${r.report_number} submitted`);
      } else {
        if (av.medicine_name.trim().length < 2) throw new Error('Suspected medicine is required.');
        if (av.reaction_description.trim().length < 10) throw new Error('Describe the reaction (at least 10 characters).');
        const r = await qualityService.submitAdr(facility.id, { ...av, batch_number: av.batch_number || null, manufacturer: av.manufacturer || null, onset_date: av.onset_date || null });
        toast.success(`Report ${r.report_number} submitted`);
      }
      onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal open onClose={onClose} size="lg" title={kind === 'quality' ? 'Report a medicine quality concern' : 'Report a suspected adverse drug reaction'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending}>Submit report</Button></>}>
      {kind === 'quality' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Concern" htmlFor="q-cat" required>
            <Select id="q-cat" value={qv.category} onChange={(e) => setQv({ ...qv, category: e.target.value as QualityInput['category'] })}
              options={[{ value: 'substandard', label: 'Suspected substandard' }, { value: 'falsified', label: 'Suspected falsified' }, { value: 'batch_concern', label: 'Batch-related concern' }, { value: 'damaged', label: 'Damaged product' }, { value: 'other', label: 'Other' }]} />
          </Field>
          <Field label="Medicine name" htmlFor="q-med" required><Input id="q-med" value={qv.medicine_name} onChange={(e) => setQv({ ...qv, medicine_name: e.target.value })} /></Field>
          <Field label="Batch number" htmlFor="q-batch"><Input id="q-batch" value={qv.batch_number ?? ''} onChange={(e) => setQv({ ...qv, batch_number: e.target.value })} /></Field>
          <Field label="Manufacturer" htmlFor="q-man"><Input id="q-man" value={qv.manufacturer ?? ''} onChange={(e) => setQv({ ...qv, manufacturer: e.target.value })} /></Field>
          <Field label="Quantity affected" htmlFor="q-qty"><Input id="q-qty" inputMode="numeric" value={qv.quantity_affected ?? ''} onChange={(e) => setQv({ ...qv, quantity_affected: e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></Field>
          <Field label="Description" htmlFor="q-desc" required className="sm:col-span-2" hint="What did you observe? Packaging, appearance, labelling, supplier, storage history.">
            <Textarea id="q-desc" rows={4} value={qv.description} onChange={(e) => setQv({ ...qv, description: e.target.value })} />
          </Field>
          <Alert tone="info" className="sm:col-span-2">Consider quarantining the batch in inventory while the report is reviewed.</Alert>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Suspected medicine" htmlFor="a-med" required><Input id="a-med" value={av.medicine_name} onChange={(e) => setAv({ ...av, medicine_name: e.target.value })} /></Field>
          <Field label="Batch number" htmlFor="a-batch"><Input id="a-batch" value={av.batch_number ?? ''} onChange={(e) => setAv({ ...av, batch_number: e.target.value })} /></Field>
          <Field label="Manufacturer" htmlFor="a-man"><Input id="a-man" value={av.manufacturer ?? ''} onChange={(e) => setAv({ ...av, manufacturer: e.target.value })} /></Field>
          <Field label="Onset date" htmlFor="a-onset"><Input id="a-onset" type="date" value={av.onset_date ?? ''} onChange={(e) => setAv({ ...av, onset_date: e.target.value })} /></Field>
          <Field label="Severity" htmlFor="a-sev" required>
            <Select id="a-sev" value={av.severity} onChange={(e) => setAv({ ...av, severity: e.target.value as AdrInput['severity'] })}
              options={['mild', 'moderate', 'severe', 'life_threatening', 'fatal'].map((s) => ({ value: s, label: humanize(s) }))} />
          </Field>
          <Field label="Outcome" htmlFor="a-out">
            <Select id="a-out" value={av.outcome} onChange={(e) => setAv({ ...av, outcome: e.target.value as AdrInput['outcome'] })}
              options={['recovered', 'recovering', 'not_recovered', 'fatal', 'unknown'].map((s) => ({ value: s, label: humanize(s) }))} />
          </Field>
          <Field label="Patient age group" htmlFor="a-age" hint="Age group only — no date of birth.">
            <Select id="a-age" value={av.patient_age_group} onChange={(e) => setAv({ ...av, patient_age_group: e.target.value as AdrInput['patient_age_group'] })}
              options={['neonate', 'child', 'adolescent', 'adult', 'older_adult', 'unknown'].map((s) => ({ value: s, label: humanize(s) }))} />
          </Field>
          <div className="flex items-end pb-2"><Checkbox id="a-preg" label="Pregnancy-related" checked={av.pregnancy_related} onChange={(v) => setAv({ ...av, pregnancy_related: v })} /></div>
          <Field label="Reaction description" htmlFor="a-desc" required className="sm:col-span-2"><Textarea id="a-desc" rows={4} value={av.reaction_description} onChange={(e) => setAv({ ...av, reaction_description: e.target.value })} /></Field>
        </div>
      )}
      <div className="mt-4 space-y-3">
        <Checkbox id="no-pii" checked={noPii} onChange={setNoPii} label="This report contains no patient names, hospital numbers, phone numbers or other identifiers." />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

function ReportDetail({ report, reviewer, facility, onClose, onDone }: { report: AnyReport | null; reviewer: boolean; facility: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const follow = useAsync(() => (report ? qualityService.followups(report.kind, report.id) : Promise.resolve([])), [report?.id]);
  const [status, setStatus] = useState<ReportStatus>('under_review');
  const [note, setNote] = useState('');
  const [escalate, setEscalate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => { if (report) { setStatus(report.status === 'submitted' ? 'under_review' : report.status); setNote(''); setEscalate(false); setError(null); } }, [report]);
  if (!report) return null;

  const save = async () => {
    if (note.trim().length < 2) return setError('Add a note.');
    setPending(true);
    setError(null);
    try {
      if (reviewer) await qualityService.updateStatus(report.kind, report.id, escalate ? 'escalated' : status, note.trim(), escalate);
      else await qualityService.addFollowup(report.kind, report.id, note.trim());
      toast.success(reviewer ? 'Review recorded' : 'Follow-up added');
      setNote('');
      void follow.reload();
      onDone();
      if (reviewer) onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  const fields: [string, React.ReactNode][] = report.kind === 'quality'
    ? [['Category', humanize(report.category)], ['Batch', report.batch_number], ['Manufacturer', report.manufacturer], ['Quantity affected', report.quantity_affected], ['Description', report.description]]
    : [['Severity', humanize(report.severity)], ['Outcome', humanize(report.outcome)], ['Onset', fmtDate(report.onset_date)], ['Age group', humanize(report.patient_age_group)],
      ['Pregnancy-related', report.pregnancy_related ? 'Yes' : 'No'], ['Batch', report.batch_number], ['Manufacturer', report.manufacturer], ['Reaction', report.reaction_description]];

  return (
    <Modal open onClose={onClose} size="lg" title={`${report.report_number} · ${report.medicine_name}`} description={`${facility} · submitted ${fmtDateTime(report.created_at)}`}
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button onClick={save} loading={pending}>{reviewer ? 'Save review' : 'Add follow-up'}</Button></>}>
      <div className="space-y-5">
        <div className="flex flex-wrap gap-2"><StatusBadge status={report.status} />{report.nafdac_escalated && <Badge tone="critical" icon={<Flag className="h-3 w-3" />}>Escalated to NAFDAC {fmtDate(report.escalated_at)}</Badge>}</div>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {fields.map(([k, v]) => <div key={k} className={k === 'Description' || k === 'Reaction' ? 'sm:col-span-2' : ''}><dt className="text-xs text-ink-3">{k}</dt><dd className="whitespace-pre-line">{v ?? '—'}</dd></div>)}
        </dl>
        <div>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><MessageSquare className="h-4 w-4" /> Review & follow-up history</h3>
          {follow.loading ? <LoadingState /> : !follow.data?.length ? <p className="text-sm text-ink-3">No follow-up yet.</p> : (
            <ol className="space-y-2 border-l-2 border-line pl-4">
              {follow.data.map((f) => (
                <li key={f.id} className="text-sm">
                  <p className="text-xs text-ink-3">{fmtDateTime(f.created_at)}{f.status_to && <> · {humanize(f.status_from)} → <strong>{humanize(f.status_to)}</strong></>}</p>
                  <p className="text-ink-2">{f.note}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
        <div className="space-y-3 rounded-lg border border-line p-3">
          {reviewer ? (
            <>
              <Field label="New status" htmlFor="rd-status">
                <Select id="rd-status" value={status} onChange={(e) => setStatus(e.target.value as ReportStatus)} disabled={escalate}
                  options={STATUSES.map((s) => ({ value: s, label: humanize(s) }))} />
              </Field>
              <Checkbox id="rd-esc" checked={escalate} onChange={setEscalate} label="Escalate to NAFDAC"
                description="Records that the case has been / will be submitted to NAFDAC through its official pharmacovigilance or quality reporting channels." />
              {escalate && <a href={NAFDAC_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-teal-700 hover:underline">Open NAFDAC website <ExternalLink className="h-3.5 w-3.5" /></a>}
            </>
          ) : null}
          <Field label={reviewer ? 'Review note' : 'Add information for reviewers'} htmlFor="rd-note" required><Textarea id="rd-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          {error && <Alert tone="danger">{error}</Alert>}
        </div>
      </div>
    </Modal>
  );
}
