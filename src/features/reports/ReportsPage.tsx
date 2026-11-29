import { useMemo, useState } from 'react';
import { Download, Leaf, Info } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { inventoryService } from '@/services/inventory';
import { redistributionService } from '@/services/redistribution';
import { qualityService } from '@/services/safety';
import { forecastingService } from '@/services/forecasting';
import { facilityService } from '@/services/facilities';
import { expiryDistribution, redistributionOutcome, stockHistory, weekly } from '@/domain/analytics';
import { daysToExpiry, expiryBand, isMonitored } from '@/domain/expiry';
import { addDays, dateOf, todayISO } from '@/domain/dates';
import {
  Alert, Button, Card, CardHeader, DataKind, EmptyState, ErrorState, Field, Input, LoadingState, PageHeader, Select, StatCard, TableWrap,
} from '@/components/ui';
import { ExpiryBandChart, MovementChart, SimpleBarChart } from '@/components/charts/Charts';
import { downloadCSV, fmtDate, fmtNum, humanize, toCSV } from '@/lib/format';

type ReportKind = 'inventory' | 'expiry' | 'waste' | 'movements' | 'forecast' | 'redistribution' | 'quality';
const KINDS: { value: ReportKind; label: string }[] = [
  { value: 'inventory', label: 'Inventory report' }, { value: 'expiry', label: 'Expiry report' }, { value: 'waste', label: 'Medicine waste report' },
  { value: 'movements', label: 'Stock movement report' }, { value: 'forecast', label: 'Demand forecasting report' },
  { value: 'redistribution', label: 'Redistribution report' }, { value: 'quality', label: 'Medicine quality report' },
];

async function load(facilityId: string | null) {
  const [listings, requests, transfers, qr, adr, facilities] = await Promise.all([
    redistributionService.listings(), redistributionService.requests(), redistributionService.transfers(),
    qualityService.qualityReports(), qualityService.adrReports(), facilityService.list(),
  ]);
  if (!facilityId) return { listings, requests, transfers, qr, adr, facilities, snapshot: [], txs: [], forecasts: [] };
  const [snapshot, txs, forecasts] = await Promise.all([
    inventoryService.snapshot(true), inventoryService.listTransactions({ since: new Date(Date.now() - 366 * 86400000).toISOString() }),
    forecastingService.forecastAll(),
  ]);
  return { listings, requests, transfers, qr, adr, facilities, snapshot, txs, forecasts };
}

export function ReportsPage() {
  const { facility } = useAuth();
  const q = useAsync(() => load(facility?.id ?? null), [facility?.id]);
  const [kind, setKind] = useState<ReportKind>(facility ? 'inventory' : 'redistribution');
  const [from, setFrom] = useState(addDays(todayISO(), -90));
  const [to, setTo] = useState(todayISO());

  const report = useMemo(() => (q.data ? build(kind, q.data, from, to, facility?.id ?? null) : null), [q.data, kind, from, to, facility?.id]);

  return (
    <>
      <PageHeader title="Reports & analytics" description="Reports are generated from recorded data. Estimates are labelled and their method is shown."
        actions={report && <Button variant="secondary" icon={<Download className="h-4 w-4" />} disabled={!report.rows.length}
          onClick={() => downloadCSV(`${kind}-report-${from}-to-${to}.csv`, toCSV(report.rows, report.columns))}>Export CSV</Button>} />
      {q.loading && !q.data ? <LoadingState /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : q.data && (
        <div className="space-y-5">
          {facility && <Sustainability d={q.data} facilityId={facility.id} />}
          <Card>
            <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-3">
              <Field label="Report" htmlFor="rp-kind">
                <Select id="rp-kind" value={kind} onChange={(e) => setKind(e.target.value as ReportKind)}
                  options={KINDS.filter((k) => facility || ['redistribution', 'quality'].includes(k.value))} />
              </Field>
              <Field label="From" htmlFor="rp-from"><Input id="rp-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To" htmlFor="rp-to"><Input id="rp-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
            </div>
            {report && (
              <div className="space-y-4 p-4">
                <p className="text-sm text-ink-2">{report.description}</p>
                {report.chart}
                {!report.rows.length ? <EmptyState title="No records for this report and period" /> : (
                  <TableWrap>
                    <table className="table-base min-w-[700px]">
                      <thead><tr>{report.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
                      <tbody>
                        {report.rows.slice(0, 200).map((r, i) => <tr key={i}>{report.columns.map((c) => <td key={c.key} className="text-ink-2">{fmtCell(r[c.key])}</td>)}</tr>)}
                      </tbody>
                    </table>
                  </TableWrap>
                )}
                {report.rows.length > 200 && <p className="text-xs text-ink-3">Showing 200 of {report.rows.length} rows. The CSV export contains all rows.</p>}
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}

const fmtCell = (v: unknown) => (typeof v === 'number' ? fmtNum(v, 2) : v == null || v === '' ? '—' : String(v));
type Data = Awaited<ReturnType<typeof load>>;
type Built = { description: string; columns: { key: string; label: string }[]; rows: Record<string, unknown>[]; chart?: React.ReactNode };

function build(kind: ReportKind, d: Data, from: string, to: string, fid: string | null): Built {
  const inRange = (iso: string) => { const x = dateOf(iso); return x >= from && x <= to; };
  const medName = (id: string) => d.snapshot.find((m) => m.id === id);
  const fac = (id: string) => d.facilities.find((f) => f.id === id)?.name ?? '—';
  switch (kind) {
    case 'inventory':
      return {
        description: 'Current stock position per medicine (snapshot as of today; the date range does not apply).',
        columns: [{ key: 'medicine', label: 'Medicine' }, { key: 'category', label: 'Category' }, { key: 'usable', label: 'Usable units' }, { key: 'held', label: 'Units held' },
          { key: 'min', label: 'Min. threshold' }, { key: 'level', label: 'Stock level' }, { key: 'batches', label: 'Batches' }, { key: 'nearest_expiry', label: 'Nearest expiry' }],
        rows: d.snapshot.map((m) => ({ medicine: `${m.name} ${m.strength}`, category: m.category, usable: m.usableQuantity, held: m.totalQuantity, min: m.min_stock_threshold,
          level: humanize(m.stockLevel), batches: m.batches.length, nearest_expiry: m.nearestExpiry ? fmtDate(m.nearestExpiry) : '' })),
        chart: <SimpleBarChart label="Medicines" height={200} data={['Analgesic', 'Antibiotic', 'Antimalarial', 'Supplement', 'Oxytocic', 'Antihypertensive', 'Other']
          .map((c) => ({ name: c, value: d.snapshot.filter((m) => (c === 'Other' ? !['Analgesic', 'Antibiotic', 'Antimalarial', 'Supplement', 'Oxytocic', 'Antihypertensive'].includes(m.category) : m.category === c)).length }))} />,
      };
    case 'expiry': {
      const batches = d.snapshot.flatMap((m) => m.batches.filter(isMonitored).map((b) => ({ m, b })));
      return {
        description: `Batches holding stock with an expiry date between ${fmtDate(from)} and ${fmtDate(to)}, plus already-expired stock still held.`,
        columns: [{ key: 'medicine', label: 'Medicine' }, { key: 'batch', label: 'Batch' }, { key: 'quantity', label: 'Quantity' }, { key: 'expiry', label: 'Expiry' },
          { key: 'days', label: 'Days to expiry' }, { key: 'band', label: 'Band' }, { key: 'status', label: 'Status' }],
        rows: batches.filter(({ b }) => (b.expiry_date >= from && b.expiry_date <= to) || daysToExpiry(b.expiry_date) < 0)
          .sort((a, b) => a.b.expiry_date.localeCompare(b.b.expiry_date))
          .map(({ m, b }) => ({ medicine: `${m.name} ${m.strength}`, batch: b.batch_number, quantity: b.quantity, expiry: b.expiry_date,
            days: daysToExpiry(b.expiry_date), band: expiryBand(daysToExpiry(b.expiry_date)), status: b.status })),
        chart: <ExpiryBandChart data={expiryDistribution(d.snapshot.flatMap((m) => m.batches))} />,
      };
    }
    case 'waste': {
      const disposals = d.txs.filter((t) => t.tx_type === 'disposal' && inRange(t.created_at));
      const expiredHeld = d.snapshot.flatMap((m) => m.batches.filter((b) => isMonitored(b) && daysToExpiry(b.expiry_date) < 0).map((b) => ({ m, b })));
      return {
        description: 'Recorded disposals in the period, and expired stock still awaiting disposal. These are recorded outcomes, not estimates.',
        columns: [{ key: 'date', label: 'Date' }, { key: 'medicine', label: 'Medicine' }, { key: 'batch', label: 'Batch' }, { key: 'units', label: 'Units' }, { key: 'kind', label: 'Record' }, { key: 'reason', label: 'Reason' }],
        rows: [
          ...disposals.map((t) => ({ date: fmtDate(t.created_at), medicine: medName(t.medicine_id)?.name ?? '—', batch: medName(t.medicine_id)?.batches.find((b) => b.id === t.batch_id)?.batch_number ?? '—',
            units: -t.quantity_change, kind: 'Disposed', reason: t.reason ?? '' })),
          ...expiredHeld.map(({ m, b }) => ({ date: fmtDate(b.expiry_date), medicine: m.name, batch: b.batch_number, units: b.quantity, kind: 'Expired, still held', reason: '' })),
        ],
      };
    }
    case 'movements': {
      const txs = d.txs.filter((t) => inRange(t.created_at));
      const held = d.snapshot.reduce((s, m) => s + m.totalQuantity, 0);
      return {
        description: 'All recorded stock movements in the period.',
        columns: [{ key: 'date', label: 'Date' }, { key: 'medicine', label: 'Medicine' }, { key: 'batch', label: 'Batch' }, { key: 'type', label: 'Type' }, { key: 'change', label: 'Change' }, { key: 'after', label: 'Batch balance' }, { key: 'reason', label: 'Reason' }],
        rows: txs.map((t) => ({ date: fmtDate(t.created_at), medicine: medName(t.medicine_id)?.name ?? '—', batch: medName(t.medicine_id)?.batches.find((b) => b.id === t.batch_id)?.batch_number ?? '—',
          type: humanize(t.tx_type), change: t.quantity_change, after: t.quantity_after, reason: t.reason ?? '' })),
        chart: <MovementChart data={weekly(stockHistory(d.txs, held, 365)).filter((w) => w.week >= addDays(from, -6) && w.week <= to)} />,
      };
    }
    case 'forecast':
      return {
        description: 'Statistical demand forecasts generated now from recorded dispensing (date range does not apply).',
        columns: [{ key: 'medicine', label: 'Medicine' }, { key: 'status', label: 'Forecast status' }, { key: 'method', label: 'Method' }, { key: 'usable', label: 'Usable stock' },
          { key: 'd7', label: 'Predicted 7d' }, { key: 'd30', label: 'Predicted 30d' }, { key: 'd90', label: 'Predicted 90d' }, { key: 'short30', label: '30d shortfall' }, { key: 'priority', label: 'Priority' }],
        rows: d.forecasts.map((f) => ({ medicine: f.medicine.name, status: humanize(f.result.status), method: f.result.method ?? '', usable: f.usableStock,
          d7: f.result.horizons.find((h) => h.horizon === 7)?.predicted, d30: f.result.horizons.find((h) => h.horizon === 30)?.predicted,
          d90: f.result.horizons.find((h) => h.horizon === 90)?.predicted, short30: f.supply.shortfall[30] ?? '', priority: f.supply.priority })),
      };
    case 'redistribution':
      return {
        description: 'Redistribution requests created in the period, with transfer outcome.',
        columns: [{ key: 'date', label: 'Requested' }, { key: 'medicine', label: 'Medicine' }, { key: 'batch', label: 'Batch' }, { key: 'from', label: 'Supplier' }, { key: 'to', label: 'Requester' },
          { key: 'requested', label: 'Requested qty' }, { key: 'approved', label: 'Approved qty' }, { key: 'status', label: 'Status' }, { key: 'transfer', label: 'Transfer' }],
        rows: d.requests.filter((r) => inRange(r.created_at) && (!fid || r.requesting_facility_id === fid || r.supplying_facility_id === fid)).map((r) => {
          const l = d.listings.find((x) => x.id === r.listing_id);
          const t = d.transfers.find((x) => x.request_id === r.id);
          return { date: fmtDate(r.created_at), medicine: l?.medicine_name ?? '—', batch: l?.batch_number ?? '—', from: fac(r.supplying_facility_id), to: fac(r.requesting_facility_id),
            requested: r.quantity_requested, approved: r.quantity_approved ?? '', status: humanize(r.status), transfer: t ? `${humanize(t.status)}${t.condition_on_arrival ? ` (${t.condition_on_arrival})` : ''}` : '' };
        }),
      };
    case 'quality':
      return {
        description: 'Quality and adverse drug reaction reports submitted in the period.',
        columns: [{ key: 'number', label: 'Report' }, { key: 'type', label: 'Type' }, { key: 'medicine', label: 'Medicine' }, { key: 'batch', label: 'Batch' }, { key: 'detail', label: 'Category / severity' },
          { key: 'facility', label: 'Facility' }, { key: 'status', label: 'Status' }, { key: 'nafdac', label: 'NAFDAC escalated' }, { key: 'date', label: 'Submitted' }],
        rows: [
          ...d.qr.filter((r) => inRange(r.created_at)).map((r) => ({ number: r.report_number, type: 'Quality', medicine: r.medicine_name, batch: r.batch_number ?? '', detail: humanize(r.category), facility: fac(r.facility_id), status: humanize(r.status), nafdac: r.nafdac_escalated ? 'Yes' : 'No', date: fmtDate(r.created_at) })),
          ...d.adr.filter((r) => inRange(r.created_at)).map((r) => ({ number: r.report_number, type: 'ADR', medicine: r.medicine_name, batch: r.batch_number ?? '', detail: humanize(r.severity), facility: fac(r.facility_id), status: humanize(r.status), nafdac: r.nafdac_escalated ? 'Yes' : 'No', date: fmtDate(r.created_at) })),
        ],
      };
  }
}

function Sustainability({ d, facilityId }: { d: Data; facilityId: string }) {
  const batches = d.snapshot.flatMap((m) => m.batches);
  const approaching = batches.filter((b) => isMonitored(b) && b.status === 'active' && daysToExpiry(b.expiry_date) >= 0 && daysToExpiry(b.expiry_date) <= 90).reduce((s, b) => s + b.quantity, 0);
  const mine = d.transfers.filter((t) => t.from_facility_id === facilityId || t.to_facility_id === facilityId);
  const outcome = redistributionOutcome(mine, d.listings);
  const sent = mine.filter((t) => t.from_facility_id === facilityId && t.status === 'received').reduce((s, t) => s + t.quantity, 0);
  const received = mine.filter((t) => t.to_facility_id === facilityId && t.status === 'received').reduce((s, t) => s + t.quantity, 0);
  const waste = d.txs.filter((t) => t.tx_type === 'disposal').reduce((s, t) => s - t.quantity_change, 0);
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><Leaf className="h-4 w-4 text-teal-600" /> Sustainability (SDG 12)</span>} subtitle="Last 12 months for your facility" />
      <div className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-5">
        <StatCard label="Stock approaching expiry (≤90d)" value={fmtNum(approaching)} hint={<DataKind kind="actual" />} />
        <StatCard label="Surplus redistributed — sent" value={fmtNum(sent)} hint={<DataKind kind="actual" />} />
        <StatCard label="Surplus redistributed — received" value={fmtNum(received)} hint={<DataKind kind="actual" />} />
        <StatCard label="Medicine waste recorded" value={fmtNum(waste)} hint={<span className="inline-flex items-center gap-1">units disposed <DataKind kind="actual" /></span>} />
        <StatCard label="Est. waste prevented" value={fmtNum(outcome.estimatedWastePrevented)} hint={<DataKind kind="estimate" />} tone="violet" />
      </div>
      <div className="px-4 pb-4">
        <Alert tone="info" title={<span className="flex items-center gap-1.5"><Info className="h-4 w-4" />How “waste prevented” is estimated</span>}>
          When a batch is listed, the system records how many of its units were projected to go unused before expiry at the supplying facility
          (90-day average dispensing × days to expiry, after earlier-expiring batches). Units later received through documented transfers count as prevented waste,
          capped at that projection. No financial value or carbon savings are calculated, because there is no defensible per-unit basis recorded in the system.
        </Alert>
      </div>
    </Card>
  );
}
