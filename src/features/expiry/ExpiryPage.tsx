import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, CalendarClock } from 'lucide-react';
import { useAsync } from '@/hooks/useAsync';
import { inventoryService } from '@/services/inventory';
import { store } from '@/data';
import { expiryDistribution } from '@/domain/analytics';
import { daysToExpiry, expiryBand, isMonitored, type ExpiryBand } from '@/domain/expiry';
import { projectedUnused } from '@/domain/eligibility';
import { CONSUMPTION_WINDOW_DAYS, MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION } from '@/domain/constants';
import {
  BatchStatusBadge, Button, Card, CardHeader, EmptyState, ErrorState, ExpiryBadge, LoadingState, PageHeader, TableWrap, Alert, DataKind,
} from '@/components/ui';
import { ExpiryBandChart, STATUS_COLORS } from '@/components/charts/Charts';
import { cn, downloadCSV, fmtDate, fmtNum, toCSV } from '@/lib/format';

async function load() {
  const since = new Date(Date.now() - CONSUMPTION_WINDOW_DAYS * 86400000).toISOString();
  const [snapshot, dispenses] = await Promise.all([
    inventoryService.snapshot(),
    store.select('inventory_transactions', { eq: { tx_type: 'dispense' }, gte: { created_at: since } }),
  ]);
  const avgDaily = new Map<string, number>();
  for (const t of dispenses) avgDaily.set(t.medicine_id, (avgDaily.get(t.medicine_id) ?? 0) - t.quantity_change / CONSUMPTION_WINDOW_DAYS);
  return { snapshot, avgDaily };
}

export function ExpiryPage() {
  const q = useAsync(load, []);
  const [band, setBand] = useState<ExpiryBand | 'attention'>('attention');

  const rows = useMemo(() => {
    if (!q.data) return [];
    return q.data.snapshot.flatMap((m) => m.batches.filter(isMonitored).map((b) => {
      const days = daysToExpiry(b.expiry_date);
      const earlier = m.batches.filter((x) => x.id !== b.id && x.status === 'active' && daysToExpiry(x.expiry_date) >= 0 && x.expiry_date < b.expiry_date)
        .reduce((s, x) => s + x.quantity, 0);
      const unused = b.status === 'active' && days >= 0
        ? projectedUnused({ batchQuantity: b.quantity, daysToExpiry: days, avgDailyConsumption: q.data!.avgDaily.get(m.id) ?? 0, earlierExpiringStock: earlier })
        : b.quantity;
      let action: string;
      if (days < 0) action = 'Quarantine and record disposal';
      else if (b.status !== 'active') action = 'Resolve batch status (not dispensable)';
      else if (unused > 0 && days >= MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION) action = `About ${fmtNum(unused)} units may expire unused — consider redistribution`;
      else if (unused > 0) action = `About ${fmtNum(unused)} units at risk; too close to expiry to redistribute — prioritise use`;
      else action = 'Dispense first (FEFO)';
      return { m, b, days, band: expiryBand(days), unused, action };
    })).sort((a, b) => a.days - b.days);
  }, [q.data]);

  const visible = rows.filter((r) => (band === 'attention' ? r.band !== 'safe' : r.band === band));
  const dist = q.data ? expiryDistribution(q.data.snapshot.flatMap((m) => m.batches)) : [];

  const exportCsv = () => downloadCSV(`expiry-report-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(visible.map((r) => ({
    medicine: r.m.name, strength: r.m.strength, batch: r.b.batch_number, quantity: r.b.quantity, expiry_date: r.b.expiry_date,
    days_to_expiry: r.days, band: r.band, status: r.b.status, projected_unused_estimate: r.unused, suggested_action: r.action,
  }))));

  return (
    <>
      <PageHeader title="Expiry monitoring"
        description="Days to expiry are calculated from each batch's recorded expiry date. Use FEFO — First Expiry, First Out — and act early on stock that will not be used in time."
        actions={<Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportCsv} disabled={!visible.length}>Export expiry report</Button>} />
      {q.loading ? <LoadingState /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : !rows.length ? (
        <Card><EmptyState icon={<CalendarClock className="h-6 w-6" />} title="No batches with stock" description="Expiry monitoring starts when batches are recorded in inventory." action={<Link to="/inventory/new"><Button>Add medicine</Button></Link>} /></Card>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {dist.map((d) => (
              <button key={d.band} onClick={() => setBand(d.band)} aria-pressed={band === d.band}
                className={cn('card p-3 text-left transition-shadow hover:shadow-md', band === d.band && 'ring-2 ring-teal-600')}>
                <span className="flex items-center gap-2 text-xs font-medium text-ink-2">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLORS[d.tone] }} aria-hidden />{d.label}
                </span>
                <span className="mt-1 block text-xl font-semibold tabular-nums">{fmtNum(d.batches)}</span>
                <span className="text-xs text-ink-3">batches · {fmtNum(d.units)} units</span>
              </button>
            ))}
          </div>
          <div className="grid gap-5 xl:grid-cols-3">
            <Card>
              <CardHeader title="Units by expiry band" />
              <div className="p-3"><ExpiryBandChart data={dist} /></div>
            </Card>
            <Card className="xl:col-span-2">
              <CardHeader title={band === 'attention' ? 'Batches needing attention (≤ 90 days or expired)' : dist.find((d) => d.band === band)?.label ?? ''}
                subtitle={<span className="inline-flex items-center gap-1">Projected unused units are an estimate from 90-day dispensing <DataKind kind="estimate" /></span>}
                action={band !== 'attention' ? <Button size="sm" variant="ghost" onClick={() => setBand('attention')}>Show all needing attention</Button> : undefined} />
              {!visible.length ? <EmptyState title="No batches in this band" /> : (
                <TableWrap>
                  <table className="table-base min-w-[760px]">
                    <thead><tr><th>Medicine / batch</th><th className="text-right">Qty</th><th>Expiry</th><th>Status</th><th>Suggested action</th></tr></thead>
                    <tbody>
                      {visible.map((r) => (
                        <tr key={r.b.id}>
                          <td>
                            <Link to={`/inventory/${r.m.id}`} className="font-medium hover:underline">{r.m.name} {r.m.strength}</Link>
                            <p className="font-mono text-xs text-ink-3">{r.b.batch_number}</p>
                          </td>
                          <td className="text-right tabular-nums">{fmtNum(r.b.quantity)}</td>
                          <td><div className="flex flex-col items-start gap-1"><ExpiryBadge expiry={r.b.expiry_date} /><span className="text-xs text-ink-3">{fmtDate(r.b.expiry_date)}</span></div></td>
                          <td><BatchStatusBadge status={r.b.status} /></td>
                          <td className="text-ink-2">{r.action}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </Card>
          </div>
          <Alert tone="info">
            Expired, recalled, damaged, quarantined or storage-non-compliant batches can never be listed for redistribution.
            Redistribution also requires at least {MIN_SHELF_LIFE_DAYS_FOR_REDISTRIBUTION} days of remaining shelf life.
          </Alert>
        </div>
      )}
    </>
  );
}
