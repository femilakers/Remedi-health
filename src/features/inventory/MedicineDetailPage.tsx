import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Plus, ArrowRightLeft, MoreHorizontal, Archive, Trash2, Snowflake, PackageOpen, ShieldAlert, ArchiveRestore } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { inventoryService } from '@/services/inventory';
import { facilityService } from '@/services/facilities';
import type { MedicineBatch } from '@/types/domain';
import {
  Badge, BatchStatusBadge, Button, Card, CardHeader, ConfirmDialog, DefinitionList, EmptyState, ErrorState, ExpiryBadge, LoadingState,
  PageHeader, StockBadge, TableWrap, useToast, StatCard,
} from '@/components/ui';
import { AddBatchDialog, BatchStatusDialog, EditBatchDialog, EditMedicineDialog, ListSurplusDialog, StockMovementDialog } from './dialogs';
import { errorMessage, fmtDate, fmtDateTime, fmtNum, humanize } from '@/lib/format';
import { isUsable } from '@/domain/expiry';

type Dialog = null | 'move' | 'add' | 'edit' | 'editBatch' | 'status' | 'list' | 'delete' | 'archive';

export function MedicineDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const med = useAsync(() => inventoryService.getMedicine(id!), [id]);
  const txs = useAsync(() => inventoryService.listTransactions({ medicineId: id!, limit: 200 }), [id]);
  const people = useAsync(() => facilityService.profiles(), []);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [batch, setBatch] = useState<MedicineBatch | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const reload = () => { void med.reload(); void txs.reload(); };
  const open = (d: Dialog, b: MedicineBatch | null = null) => { setBatch(b); setMenu(null); setActionError(null); setDialog(d); };

  if (med.loading && !med.data) return <LoadingState />;
  if (med.error) return <ErrorState message={med.error} onRetry={med.reload} />;
  const m = med.data;
  if (!m) return <Card><EmptyState title="Medicine not found" description="It may belong to another facility or have been deleted." action={<Link to="/inventory"><Button variant="secondary">Back to inventory</Button></Link>} /></Card>;

  const name = (uid: string | null) => (uid ? people.data?.find((p) => p.id === uid)?.full_name ?? 'Staff member' : 'System');
  const batchNo = (bid: string) => m.batches.find((b) => b.id === bid)?.batch_number ?? '—';

  const doDelete = async () => {
    setPending(true);
    try {
      await inventoryService.deleteMedicine(m.id);
      toast.success('Medicine deleted');
      navigate('/inventory');
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };
  const doArchive = async () => {
    setPending(true);
    try {
      await inventoryService.updateMedicine(m.id, { archived: !m.archived });
      toast.success(m.archived ? 'Medicine restored' : 'Medicine archived');
      setDialog(null);
      reload();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <Link to="/inventory" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-3 hover:text-ink"><ArrowLeft className="h-4 w-4" /> Inventory</Link>
      <PageHeader
        title={`${m.name} ${m.strength}`}
        description={<span className="flex flex-wrap items-center gap-2">{m.generic_name} · {m.dosage_form} · {m.category}
          {m.requires_cold_chain && <Badge tone="info" icon={<Snowflake className="h-3 w-3" />}>Cold chain</Badge>}
          {m.archived && <Badge>Archived</Badge>}</span>}
        actions={<>
          {can('stock.receive_dispense') && m.batches.length > 0 && <Button icon={<ArrowRightLeft className="h-4 w-4" />} onClick={() => open('move')}>Record movement</Button>}
          {can('stock.receive_dispense') && <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => open('add')}>Receive batch</Button>}
          {can('inventory.edit') && <Button variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={() => open('edit')}>Edit</Button>}
          {can('inventory.edit') && <Button variant="ghost" icon={m.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />} onClick={() => open('archive')}>{m.archived ? 'Restore' : 'Archive'}</Button>}
          {can('inventory.delete') && <Button variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => open('delete')}>Delete</Button>}
        </>}
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Usable units" value={fmtNum(m.usableQuantity)} hint={<StockBadge level={m.stockLevel} />} />
        <StatCard label="Units held (all batches)" value={fmtNum(m.totalQuantity)} hint="includes expired / quarantined" />
        <StatCard label="Minimum threshold" value={fmtNum(m.min_stock_threshold)} hint={m.unit} />
        <StatCard label="Next to dispense (FEFO)" value={m.fefoBatch?.batch_number ?? '—'} hint={m.fefoBatch ? `expires ${fmtDate(m.fefoBatch.expiry_date)}` : 'no usable batch'} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Batches" subtitle="Ordered by expiry date (FEFO). Batches are never merged." />
          {m.batches.length === 0 ? (
            <EmptyState title="No batches recorded" description="Receive a batch to add stock." action={can('stock.receive_dispense') ? <Button size="sm" onClick={() => open('add')}>Receive batch</Button> : undefined} />
          ) : (
            <TableWrap>
              <table className="table-base min-w-[720px]">
                <thead><tr><th>Batch</th><th className="text-right">Qty</th><th>Expiry</th><th>Status</th><th>Supplier</th><th className="w-10"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {m.batches.map((b) => (
                    <tr key={b.id} className={b.quantity === 0 ? 'text-ink-3' : ''}>
                      <td>
                        <span className="font-mono text-xs font-medium">{b.batch_number}</span>
                        {m.fefoBatch?.id === b.id && <Badge tone="teal" className="ml-2">FEFO next</Badge>}
                        {b.received_via_transfer_id && <Badge tone="violet" className="ml-2">Via transfer</Badge>}
                        {!b.storage_compliant && <Badge tone="critical" className="ml-2">Storage issue</Badge>}
                        {b.status_reason && <p className="mt-0.5 text-xs text-ink-3">{b.status_reason}</p>}
                      </td>
                      <td className="text-right tabular-nums">{fmtNum(b.quantity)}</td>
                      <td><div className="flex flex-col items-start gap-1">{b.quantity > 0 ? <ExpiryBadge expiry={b.expiry_date} /> : null}<span className="text-xs text-ink-3">{fmtDate(b.expiry_date)}</span></div></td>
                      <td><BatchStatusBadge status={b.status} /></td>
                      <td className="text-ink-2">{b.supplier ?? '—'}</td>
                      <td className="relative">
                        <button className="rounded p-1 hover:bg-navy-50" aria-label={`Actions for batch ${b.batch_number}`} aria-expanded={menu === b.id}
                          onClick={() => setMenu(menu === b.id ? null : b.id)}><MoreHorizontal className="h-4 w-4" /></button>
                        {menu === b.id && (
                          <div className="absolute right-2 z-10 mt-1 w-52 rounded-lg border border-line bg-white py-1 text-sm shadow-lg" role="menu">
                            {can('stock.receive_dispense') && <MenuItem onClick={() => open('move', b)}>Record movement</MenuItem>}
                            {can('redistribution.list') && isUsable(b) && <MenuItem onClick={() => open('list', b)}><PackageOpen className="h-4 w-4" /> List as surplus</MenuItem>}
                            {can('batch.set_status') && b.status !== 'disposed' && <MenuItem onClick={() => open('status', b)}><ShieldAlert className="h-4 w-4" /> Change status</MenuItem>}
                            {can('inventory.edit') && <MenuItem onClick={() => open('editBatch', b)}><Pencil className="h-4 w-4" /> Edit details</MenuItem>}
                            <Link className="flex items-center gap-2 px-3 py-2 hover:bg-navy-50" to={`/quality?report=${encodeURIComponent(b.batch_number)}&medicine=${encodeURIComponent(m.name)}`}>Report quality concern</Link>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>

        <Card>
          <CardHeader title="Details" />
          <div className="p-4 sm:p-5">
            <DefinitionList items={[
              ['Brand name', m.brand_name], ['Manufacturer', m.manufacturer], ['Unit', m.unit], ['Storage', m.storage_requirements],
              ['Recorded on', fmtDateTime(m.created_at)], ['Last updated', fmtDateTime(m.updated_at)],
            ]} />
          </div>
        </Card>
      </div>

      <Card className="mt-5">
        <CardHeader title="Transaction history" subtitle="Every change in quantity, with who made it and why" />
        {txs.loading ? <LoadingState /> : txs.error ? <ErrorState message={txs.error} onRetry={txs.reload} /> : !txs.data?.length ? (
          <EmptyState title="No transactions yet" />
        ) : (
          <TableWrap>
            <table className="table-base min-w-[720px]">
              <thead><tr><th>Date</th><th>Type</th><th>Batch</th><th className="text-right">Change</th><th className="text-right">Batch balance</th><th>By</th><th>Reason</th></tr></thead>
              <tbody>
                {txs.data.map((t) => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap text-ink-2">{fmtDateTime(t.created_at)}</td>
                    <td>{humanize(t.tx_type)}</td>
                    <td className="font-mono text-xs">{batchNo(t.batch_id)}</td>
                    <td className={`text-right tabular-nums ${t.quantity_change > 0 ? 'text-emerald-700' : 'text-ink'}`}>{t.quantity_change > 0 ? '+' : ''}{fmtNum(t.quantity_change)}</td>
                    <td className="text-right tabular-nums text-ink-2">{fmtNum(t.quantity_after)}</td>
                    <td className="text-ink-2">{name(t.performed_by)}</td>
                    <td className="max-w-[280px] text-ink-3">{t.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      <StockMovementDialog open={dialog === 'move'} onClose={() => setDialog(null)} medicine={m} initialBatch={batch} onDone={reload} />
      <AddBatchDialog open={dialog === 'add'} onClose={() => setDialog(null)} medicine={m} onDone={reload} />
      <EditMedicineDialog open={dialog === 'edit'} onClose={() => setDialog(null)} medicine={m} onDone={reload} />
      <EditBatchDialog open={dialog === 'editBatch'} onClose={() => setDialog(null)} batch={batch} onDone={reload} />
      <BatchStatusDialog open={dialog === 'status'} onClose={() => setDialog(null)} batch={batch} onDone={reload} />
      <ListSurplusDialog open={dialog === 'list'} onClose={() => setDialog(null)} medicine={m} batch={batch} onDone={reload} />
      <ConfirmDialog open={dialog === 'delete'} onClose={() => setDialog(null)} onConfirm={doDelete} pending={pending} error={actionError} danger
        title="Delete this medicine?" confirmLabel="Delete permanently"
        message={<>This permanently removes <strong>{m.name}</strong>. Records with stock history cannot be deleted — archive them instead so the audit trail is kept.</>} />
      <ConfirmDialog open={dialog === 'archive'} onClose={() => setDialog(null)} onConfirm={doArchive} pending={pending} error={actionError}
        title={m.archived ? 'Restore this medicine?' : 'Archive this medicine?'} confirmLabel={m.archived ? 'Restore' : 'Archive'}
        message={m.archived ? 'It will appear in inventory lists, alerts and forecasts again.' : 'Archived medicines are hidden from lists, alerts and forecasts. History is kept and it can be restored.'} />
    </>
  );
}

function MenuItem({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button role="menuitem" onClick={onClick} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-navy-50">{children}</button>;
}
