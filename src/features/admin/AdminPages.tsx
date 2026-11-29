import { useEffect, useState } from 'react';
import { Copy, Check, Building2, ScrollText, UserRound } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { facilityService } from '@/services/facilities';
import type { Facility, VerificationStatus } from '@/types/domain';
import { ROLE_LABELS } from '@/domain/permissions';
import {
  Alert, Badge, Button, Card, CardHeader, DefinitionList, EmptyState, ErrorState, Field, Input, LoadingState, Modal, PageHeader, Select,
  StatusBadge, TableWrap, Textarea, VerificationBadge, useToast, ConfirmDialog,
} from '@/components/ui';
import { errorMessage, fmtDateTime, humanize } from '@/lib/format';

export function MyFacilityPage() {
  const { facility, can, refresh, user } = useAuth();
  const toast = useToast();
  const members = useAsync(() => (facility && can('facility.manage_members') ? facilityService.memberships(facility.id) : Promise.resolve([])), [facility?.id]);
  const people = useAsync(() => facilityService.profiles(), []);
  const [copied, setCopied] = useState(false);
  const [edit, setEdit] = useState(false);
  const [decide, setDecide] = useState<{ id: string; approve: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!facility) return <EmptyState title="No facility linked" />;
  const person = (id: string) => people.data?.find((p) => p.id === id);

  const runDecide = async () => {
    if (!decide) return;
    setPending(true);
    setError(null);
    try {
      await facilityService.decideMembership(decide.id, decide.approve);
      toast.success(decide.approve ? 'Membership approved' : 'Membership declined');
      setDecide(null);
      void members.reload();
      void people.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <PageHeader title={facility.name} description="Facility profile, verification status and team membership."
        actions={can('facility.manage_members') && <Button variant="secondary" onClick={() => setEdit(true)}>Edit details</Button>} />
      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-1">
          <CardHeader title="Facility" action={<VerificationBadge status={facility.verification_status} />} />
          <div className="space-y-4 p-4">
            <div className="rounded-lg bg-navy-50 p-3">
              <p className="text-xs text-ink-3">Facility code — share with colleagues so they can request to join</p>
              <div className="mt-1 flex items-center gap-2">
                <span className="font-mono text-lg font-semibold">{facility.code}</span>
                <button className="rounded p-1 hover:bg-navy-100" aria-label="Copy facility code" onClick={() => {
                  navigator.clipboard?.writeText(facility.code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => undefined);
                }}>{copied ? <Check className="h-4 w-4 text-teal-600" /> : <Copy className="h-4 w-4" />}</button>
              </div>
            </div>
            <DefinitionList items={[
              ['Type', humanize(facility.facility_type)], ['State', facility.state], ['LGA', facility.lga], ['Address', facility.address],
              ['Licence no.', facility.license_number], ['Email', facility.contact_email], ['Phone', facility.contact_phone],
              ['Verification note', facility.verification_note], ['Registered', fmtDateTime(facility.created_at)],
            ]} />
          </div>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Team" subtitle={can('facility.manage_members') ? 'Approve or decline requests to join this facility' : undefined} />
          {!can('facility.manage_members') ? (
            <ul className="divide-y divide-line">
              {(people.data ?? []).filter((p) => p.facility_id === facility.id).map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-3 text-sm"><UserRound className="h-4 w-4 text-ink-3" />{p.full_name}<span className="ml-auto text-xs text-ink-3">{ROLE_LABELS[p.role]}</span></li>
              ))}
            </ul>
          ) : members.loading ? <LoadingState /> : members.error ? <ErrorState message={members.error} onRetry={members.reload} /> : (
            <TableWrap>
              <table className="table-base min-w-[640px]">
                <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Requested</th><th /></tr></thead>
                <tbody>
                  {(members.data ?? []).map((m) => (
                    <tr key={m.id}>
                      <td>{person(m.user_id)?.full_name ?? 'User'}<p className="text-xs text-ink-3">{person(m.user_id)?.email}</p></td>
                      <td>{ROLE_LABELS[m.role]}</td>
                      <td><StatusBadge status={m.status === 'active' ? 'approved' : m.status === 'revoked' ? 'cancelled' : 'pending'} /></td>
                      <td className="text-ink-2">{fmtDateTime(m.created_at)}</td>
                      <td className="whitespace-nowrap">
                        {m.user_id !== user?.id && m.status === 'pending' && <>
                          <Button size="sm" onClick={() => setDecide({ id: m.id, approve: true })}>Approve</Button>{' '}
                          <Button size="sm" variant="ghost" onClick={() => setDecide({ id: m.id, approve: false })}>Decline</Button>
                        </>}
                        {m.user_id !== user?.id && m.status === 'active' && <Button size="sm" variant="ghost" onClick={() => setDecide({ id: m.id, approve: false })}>Revoke</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      </div>
      <FacilityEditDialog open={edit} facility={facility} onClose={() => setEdit(false)} onDone={refresh} />
      <ConfirmDialog open={!!decide} onClose={() => setDecide(null)} onConfirm={runDecide} pending={pending} error={error}
        title={decide?.approve ? 'Approve membership?' : 'Remove access?'} confirmLabel={decide?.approve ? 'Approve' : 'Confirm'} danger={!decide?.approve}
        message={decide?.approve ? 'The user gets the requested role and access to this facility’s inventory.' : 'The user loses access to this facility’s private records.'} />
    </>
  );
}

function FacilityEditDialog({ open, facility, onClose, onDone }: { open: boolean; facility: Facility; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ name: '', lga: '', address: '', license_number: '', contact_email: '', contact_phone: '' });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (open) setV({ name: facility.name, lga: facility.lga ?? '', address: facility.address ?? '', license_number: facility.license_number ?? '', contact_email: facility.contact_email ?? '', contact_phone: facility.contact_phone ?? '' });
  }, [open, facility]);
  const submit = async () => {
    if (v.name.trim().length < 3) return setError('Facility name is required.');
    setPending(true);
    try {
      await facilityService.update(facility.id, { name: v.name.trim(), lga: v.lga || null, address: v.address || null, license_number: v.license_number || null, contact_email: v.contact_email || null, contact_phone: v.contact_phone || null });
      toast.success('Facility updated');
      await onDone();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Edit facility details" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={pending}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['name', 'lga', 'address', 'license_number', 'contact_email', 'contact_phone'] as const).map((k) => (
          <Field key={k} label={humanize(k)} htmlFor={`fe-${k}`} className={k === 'name' || k === 'address' ? 'sm:col-span-2' : ''}>
            <Input id={`fe-${k}`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
          </Field>
        ))}
        {error && <Alert tone="danger" className="sm:col-span-2">{error}</Alert>}
      </div>
    </Modal>
  );
}

export function FacilitiesPage() {
  const toast = useToast();
  const q = useAsync(() => facilityService.list(), []);
  const [filter, setFilter] = useState<VerificationStatus | ''>('pending');
  const [target, setTarget] = useState<Facility | null>(null);
  const [status, setStatus] = useState<VerificationStatus>('verified');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const rows = (q.data ?? []).filter((f) => !filter || f.verification_status === filter);
  const submit = async () => {
    if (!target) return;
    if (status !== 'verified' && note.trim().length < 3) return setError('Explain the decision so the facility knows what to do next.');
    setPending(true);
    setError(null);
    try {
      await facilityService.setVerification(target.id, status, note.trim() || undefined);
      toast.success(`${target.name}: ${status}`);
      setTarget(null);
      void q.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <PageHeader title="Facility verification" description="Verify licence and registration details before a facility can join the redistribution network." />
      <Card>
        <div className="border-b border-line p-3 sm:p-4">
          <Select aria-label="Verification status" className="sm:w-56" value={filter} placeholder="All facilities" onChange={(e) => setFilter(e.target.value as VerificationStatus | '')}
            options={(['pending', 'verified', 'rejected', 'suspended'] as const).map((s) => ({ value: s, label: humanize(s) }))} />
        </div>
        {q.loading ? <LoadingState /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : !rows.length ? <EmptyState icon={<Building2 className="h-6 w-6" />} title="No facilities in this state" /> : (
          <TableWrap>
            <table className="table-base min-w-[820px]">
              <thead><tr><th>Facility</th><th>Type</th><th>Location</th><th>Licence</th><th>Status</th><th>Registered</th><th /></tr></thead>
              <tbody>
                {rows.map((f) => (
                  <tr key={f.id}>
                    <td><span className="font-medium">{f.name}</span><p className="font-mono text-xs text-ink-3">{f.code}</p>{f.is_demo && <Badge tone="violet">Demo</Badge>}</td>
                    <td>{humanize(f.facility_type)}</td>
                    <td className="text-ink-2">{[f.lga, f.state].filter(Boolean).join(', ')}</td>
                    <td className="font-mono text-xs">{f.license_number ?? '—'}</td>
                    <td><VerificationBadge status={f.verification_status} />{f.verification_note && <p className="mt-1 text-xs text-ink-3">{f.verification_note}</p>}</td>
                    <td className="text-ink-2">{fmtDateTime(f.created_at)}</td>
                    <td><Button size="sm" variant="secondary" onClick={() => { setTarget(f); setStatus(f.verification_status === 'verified' ? 'suspended' : 'verified'); setNote(''); setError(null); }}>Decide</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
      {target && (
        <Modal open onClose={() => setTarget(null)} title={`Verification — ${target.name}`} description={`Licence: ${target.license_number ?? 'not provided'}`}
          footer={<><Button variant="secondary" onClick={() => setTarget(null)}>Cancel</Button><Button onClick={submit} loading={pending}>Save decision</Button></>}>
          <div className="space-y-4">
            <Alert tone="info">Confirm the licence with the relevant regulator (e.g. PCN for pharmacies, state Ministry of Health for hospitals) before verifying.</Alert>
            <Field label="Decision" htmlFor="fv-status">
              <Select id="fv-status" value={status} onChange={(e) => setStatus(e.target.value as VerificationStatus)}
                options={(['verified', 'pending', 'rejected', 'suspended'] as const).map((s) => ({ value: s, label: humanize(s) }))} />
            </Field>
            <Field label="Note to the facility" htmlFor="fv-note" required={status !== 'verified'}><Textarea id="fv-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            {(status === 'rejected' || status === 'suspended') && <Alert tone="warning">Open surplus listings from this facility will be withdrawn.</Alert>}
            {error && <Alert tone="danger">{error}</Alert>}
          </div>
        </Modal>
      )}
    </>
  );
}

export function AuditPage() {
  const q = useAsync(() => facilityService.auditLogs(500), []);
  const people = useAsync(() => facilityService.profiles(), []);
  const [entity, setEntity] = useState('');
  const rows = (q.data ?? []).filter((a) => !entity || a.entity_type === entity);
  const entities = Array.from(new Set((q.data ?? []).map((a) => a.entity_type))).sort();
  return (
    <>
      <PageHeader title="Audit log" description="Append-only record of changes to important records. Written by database triggers; it cannot be edited from the app." />
      <Card>
        <div className="border-b border-line p-3 sm:p-4">
          <Select aria-label="Record type" className="sm:w-64" value={entity} placeholder="All record types" onChange={(e) => setEntity(e.target.value)} options={entities.map((e) => ({ value: e, label: humanize(e) }))} />
        </div>
        {q.loading ? <LoadingState /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : !rows.length ? <EmptyState icon={<ScrollText className="h-6 w-6" />} title="No audit entries yet" /> : (
          <TableWrap>
            <table className="table-base min-w-[860px]">
              <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Record</th><th>Changes</th></tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td className="whitespace-nowrap text-ink-2">{fmtDateTime(a.created_at)}</td>
                    <td>{a.actor_id ? people.data?.find((p) => p.id === a.actor_id)?.full_name ?? 'User' : 'System'}</td>
                    <td><Badge tone={a.action === 'delete' ? 'critical' : a.action === 'insert' ? 'success' : 'info'}>{a.action}</Badge></td>
                    <td>{humanize(a.entity_type)}</td>
                    <td className="max-w-[420px]"><code className="block truncate text-xs text-ink-3" title={JSON.stringify(a.details)}>{summarise(a.details)}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
    </>
  );
}

function summarise(details: Record<string, unknown>): string {
  const changed = details.changed as Record<string, unknown> | undefined;
  if (changed) return Object.entries(changed).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ');
  const row = details.row as Record<string, unknown> | undefined;
  if (row) return ['name', 'medicine_name', 'batch_number', 'report_number', 'status', 'quantity'].filter((k) => row[k] != null).map((k) => `${k}: ${String(row[k])}`).join(' · ');
  return JSON.stringify(details);
}

export function ProfilePage() {
  const { profile, refresh, role, facility } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(profile?.full_name ?? '');
  const [reg, setReg] = useState(profile?.professional_reg_number ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  if (!profile) return null;
  const save = async () => {
    if (name.trim().length < 2) return setError('Enter your full name.');
    setPending(true);
    setError(null);
    try {
      await facilityService.updateProfile(profile.id, { full_name: name.trim(), professional_reg_number: reg.trim() || null });
      await refresh();
      toast.success('Profile saved');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <PageHeader title="Your profile" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-4 sm:p-5">
          <div className="space-y-4">
            <Field label="Full name" htmlFor="pf-name" required><Input id="pf-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Professional registration number" htmlFor="pf-reg" hint="e.g. PCN or MDCN registration (optional)"><Input id="pf-reg" value={reg} onChange={(e) => setReg(e.target.value)} /></Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <Button onClick={save} loading={pending}>Save profile</Button>
          </div>
        </Card>
        <Card className="p-4 sm:p-5">
          <DefinitionList items={[
            ['Email', profile.email], ['Role', role ? ROLE_LABELS[role] : '—'], ['Facility', facility?.name ?? '—'],
            ['Account created', fmtDateTime(profile.created_at)],
          ]} />
          <p className="mt-4 text-xs text-ink-3">Roles change only through facility membership approval or a platform administrator.</p>
        </Card>
      </div>
    </>
  );
}
