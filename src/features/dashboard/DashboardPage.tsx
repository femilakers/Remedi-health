import { Link } from 'react-router-dom';
import {
  Building2, Pill, Boxes, CalendarClock, AlertOctagon, TrendingDown, PackageOpen, Repeat2, Recycle, Gauge, ArrowRight, Bell, History,
} from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { inventoryService } from '@/services/inventory';
import { facilityService } from '@/services/facilities';
import { redistributionService } from '@/services/redistribution';
import { notificationService } from '@/services/notifications';
import { forecastingService } from '@/services/forecasting';
import { qualityService } from '@/services/safety';
import { expiryDistribution, redistributionOutcome, stockHistory, weekly } from '@/domain/analytics';
import { daysToExpiry } from '@/domain/expiry';
import { isDemoMode } from '@/data';
import {
  Card, CardHeader, DataKind, EmptyState, ErrorState, LoadingState, PageHeader, StatCard, StatusBadge, Badge, Alert, Button,
} from '@/components/ui';
import { ExpiryBandChart, ForecastChart, MovementChart, StockTrendChart, SimpleBarChart } from '@/components/charts/Charts';
import { fmtDateTime, fmtNum, fmtRelative, humanize } from '@/lib/format';
import { addDays, todayISO } from '@/domain/dates';

async function loadDashboard(facilityId: string | null) {
  const since90 = new Date(Date.now() - 90 * 86400000).toISOString();
  const [stats, notes, listings, requests, transfers] = await Promise.all([
    facilityService.stats(), notificationService.list(8), redistributionService.listings(),
    redistributionService.requests(), redistributionService.transfers(),
  ]);
  const base = { stats, notes, listings, requests, transfers };
  if (!facilityId) {
    const [facilities, qr, adr] = await Promise.all([facilityService.list(), qualityService.qualityReports(), qualityService.adrReports()]);
    return { kind: 'platform' as const, ...base, facilities, qr, adr };
  }
  const [snapshot, txs, forecasts] = await Promise.all([
    inventoryService.snapshot(), inventoryService.listTransactions({ since: since90 }), forecastingService.forecastAll(),
  ]);
  return { kind: 'facility' as const, ...base, snapshot, txs, forecasts };
}

type DashData = Awaited<ReturnType<typeof loadDashboard>>;
type FacilityData = Extract<DashData, { kind: 'facility' }>;
type PlatformData = Extract<DashData, { kind: 'platform' }>;

export function DashboardPage() {
  const { facility, profile } = useAuth();
  const isPlatform = !facility;
  const q = useAsync(() => loadDashboard(facility?.id ?? null), [facility?.id]);
  const hour = new Date().getHours();

  return (
    <>
      <PageHeader
        eyebrow={isPlatform ? 'Platform overview' : facility?.name}
        title={`Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, ${profile?.full_name.split(' ')[0] ?? ''}`}
        description={isPlatform ? 'Network-wide view of facilities, redistribution and safety reports.' : 'Stock, expiry risk, predicted demand and redistribution activity for your facility.'}
        actions={isDemoMode ? <DataKind kind="demo" /> : <DataKind kind="actual" />}
      />
      {q.loading && !q.data ? <LoadingState label="Loading dashboard…" /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} />
        : q.data?.kind === 'platform' ? <PlatformDashboard d={q.data} />
        : q.data?.kind === 'facility' ? <FacilityDashboard d={q.data} /> : null}
    </>
  );
}

function FacilityDashboard({ d }: { d: FacilityData }) {
  const { facility } = useAuth();
  const meds = d.snapshot;
  const batches = meds.flatMap((m) => m.batches);
  const usable = meds.reduce((s, m) => s + m.usableQuantity, 0);
  const held = meds.reduce((s, m) => s + m.totalQuantity, 0);
  const dist = expiryDistribution(batches);
  const expiringSoon = dist.filter((b) => ['7d', '30d', '60d', '90d'].includes(b.band));
  const expiringUnits = expiringSoon.reduce((s, b) => s + b.units, 0);
  const expired = dist.find((b) => b.band === 'expired')!;
  const low = meds.filter((m) => m.stockLevel !== 'ok' && m.min_stock_threshold > 0);
  const shortages = d.forecasts.filter((f) => f.supply.priority === 'critical' || f.supply.priority === 'high');
  const myListings = d.listings.filter((l) => l.facility_id === facility!.id && l.status === 'open');
  const networkOpen = d.listings.filter((l) => l.facility_id !== facility!.id && l.status === 'open');
  const incoming = d.requests.filter((r) => r.supplying_facility_id === facility!.id && r.status === 'pending');
  const outgoing = d.requests.filter((r) => r.requesting_facility_id === facility!.id && ['pending', 'approved'].includes(r.status));
  const outcome = redistributionOutcome(d.transfers.filter((t) => t.from_facility_id === facility!.id || t.to_facility_id === facility!.id), d.listings);

  const history = stockHistory(d.txs, held, 90);
  const weeks = weekly(history).slice(-12);
  const last30 = history.slice(-30);
  const dispensed30 = last30.reduce((s, p) => s + p.dispensed, 0);
  const wasted30 = last30.reduce((s, p) => s + p.wasted, 0);
  const utilisation = dispensed30 + wasted30 ? Math.round((dispensed30 / (dispensed30 + wasted30)) * 100) : null;

  const top = [...d.forecasts].filter((f) => f.result.status !== 'insufficient_data').sort((a, b) => b.result.avgDaily - a.result.avgDaily)[0];
  const forecastData = top ? [
    ...top.history.slice(-45).map((h) => ({ date: h.date, actual: h.units, forecast: null, band: null })),
    ...top.result.daily.slice(0, 30).map((v, i) => {
      const m = 1.96 * (top.result.sigma ?? 0);
      return { date: addDays(todayISO(), i), actual: null, forecast: v, band: [Math.max(0, v - m), v + m] as [number, number] };
    }),
  ] : [];

  if (!meds.length) {
    return (
      <Card>
        <EmptyState icon={<Pill className="h-6 w-6" />} title="No medicines recorded yet"
          description="Add your first medicine and batch to start tracking stock, expiry and demand. Statistics on this page are calculated from your records."
          action={<Link to="/inventory/new"><Button>Add first medicine</Button></Link>} />
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {facility!.verification_status !== 'verified' && (
        <Alert tone="warning" title="Facility verification pending">
          Inventory tools are available now. Listing or requesting surplus on the redistribution network is enabled once a platform administrator verifies your facility.
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Registered facilities" value={fmtNum(d.stats.facilities_total)} hint={`${fmtNum(d.stats.facilities_verified)} verified on the network`} icon={<Building2 className="h-4 w-4" />} />
        <StatCard label="Medicines recorded" value={fmtNum(meds.length)} hint={`${fmtNum(batches.length)} batches`} icon={<Pill className="h-4 w-4" />} />
        <StatCard label="Usable stock (units)" value={fmtNum(usable)} hint={`${fmtNum(held)} units held in total`} icon={<Boxes className="h-4 w-4" />} tone="teal" />
        <StatCard label="Approaching expiry" value={fmtNum(expiringUnits)} hint={`units within 90 days · ${expiringSoon.reduce((s, b) => s + b.batches, 0)} batches`} icon={<CalendarClock className="h-4 w-4" />} tone="amber" />
        <StatCard label="Expired records" value={fmtNum(expired.batches)} hint={`${fmtNum(expired.units)} units awaiting disposal`} icon={<AlertOctagon className="h-4 w-4" />} tone="red" />
        <StatCard label="Low-stock medicines" value={fmtNum(low.length)} hint="below minimum threshold" icon={<TrendingDown className="h-4 w-4" />} tone="red" />
        <StatCard label="Predicted shortages" value={fmtNum(shortages.length)} hint={<span className="inline-flex items-center gap-1">within 30 days <DataKind kind="prediction" /></span>} icon={<TrendingDown className="h-4 w-4" />} tone="amber" />
        <StatCard label="Surplus available" value={fmtNum(networkOpen.length)} hint={`open network listings · ${myListings.length} yours`} icon={<PackageOpen className="h-4 w-4" />} tone="teal" />
        <StatCard label="Redistribution requests" value={fmtNum(incoming.length + outgoing.length)} hint={`${incoming.length} to review · ${outgoing.length} outgoing active`} icon={<Repeat2 className="h-4 w-4" />} />
        <StatCard label="Units redistributed" value={fmtNum(outcome.unitsRedistributed)} hint={<span className="inline-flex items-center gap-1">received transfers <DataKind kind="actual" /></span>} icon={<Recycle className="h-4 w-4" />} tone="teal" />
        <StatCard label="Est. waste prevented" value={fmtNum(outcome.estimatedWastePrevented)} hint={<span className="inline-flex items-center gap-1">units <DataKind kind="estimate" /></span>} icon={<Recycle className="h-4 w-4" />} tone="violet" />
        <StatCard label="30-day utilisation" value={utilisation === null ? '—' : `${utilisation}%`} hint={`${fmtNum(dispensed30)} dispensed · ${fmtNum(wasted30)} disposed`} icon={<Gauge className="h-4 w-4" />} />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader title="Units on hand — last 90 days" subtitle="Reconstructed from recorded stock movements" />
          <div className="p-3 sm:p-4"><StockTrendChart data={history} /></div>
        </Card>
        <Card>
          <CardHeader title="Weekly stock movement" subtitle="Units received vs dispensed" />
          <div className="p-3 sm:p-4"><MovementChart data={weeks} /></div>
        </Card>
        <Card>
          <CardHeader title="Expiry profile" subtitle="Units held, by time to expiry" action={<Link to="/expiry" className="text-xs font-medium text-teal-700 hover:underline">Open expiry monitor</Link>} />
          <div className="p-3 sm:p-4"><ExpiryBandChart data={dist} /></div>
        </Card>
        <Card>
          <CardHeader
            title={top ? `Demand forecast — ${top.medicine.name}` : 'Demand forecast'}
            subtitle={top ? 'Highest-volume medicine: last 45 days recorded, next 30 days predicted' : undefined}
            action={<Link to="/forecasting" className="text-xs font-medium text-teal-700 hover:underline">All forecasts</Link>}
          />
          <div className="p-3 sm:p-4">
            {top ? <ForecastChart data={forecastData} height={220} /> : <EmptyState title="Not enough history" description="Forecasts appear once at least 28 days of dispensing are recorded." />}
          </div>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card>
          <CardHeader title="Redistribution activity" subtitle="Requests involving your facility" action={<Link to="/redistribution" className="text-xs font-medium text-teal-700 hover:underline">Open</Link>} />
          <div className="p-3 sm:p-4">
            <SimpleBarChart label="Requests" height={200}
              data={['pending', 'approved', 'fulfilled', 'rejected', 'cancelled'].map((s) => ({
                name: humanize(s), value: d.requests.filter((r) => r.status === s && (r.requesting_facility_id === facility!.id || r.supplying_facility_id === facility!.id)).length,
              }))} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Recent alerts" action={<Link to="/notifications" className="text-xs font-medium text-teal-700 hover:underline">View all</Link>} />
          <AlertList notes={d.notes} />
        </Card>
        <Card>
          <CardHeader title="Recent inventory activity" />
          <ul className="divide-y divide-line">
            {d.txs.slice(0, 7).map((t) => {
              const m = meds.find((x) => x.id === t.medicine_id);
              return (
                <li key={t.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <History className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <Link to={`/inventory/${t.medicine_id}`} className="block truncate font-medium text-ink hover:underline">{m?.name ?? 'Medicine'}</Link>
                    <p className="text-xs text-ink-3">{humanize(t.tx_type)} · {fmtRelative(t.created_at)}</p>
                  </div>
                  <span className={t.quantity_change > 0 ? 'text-emerald-700 tabular-nums' : 'text-ink-2 tabular-nums'}>
                    {t.quantity_change > 0 ? '+' : ''}{fmtNum(t.quantity_change)}
                  </span>
                </li>
              );
            })}
            {!d.txs.length && <li className="px-4 py-6 text-center text-sm text-ink-3">No stock movements in the last 90 days.</li>}
          </ul>
        </Card>
      </div>

      {shortages.length > 0 && (
        <Card>
          <CardHeader title="Review priorities" subtitle="Predicted from recorded dispensing; confirm before acting" action={<DataKind kind="prediction" />} />
          <ul className="divide-y divide-line">
            {shortages.slice(0, 6).map((f) => (
              <li key={f.medicine.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <StatusBadge status={f.supply.priority} />
                <Link to={`/inventory/${f.medicine.id}`} className="font-medium text-ink hover:underline">{f.medicine.name} {f.medicine.strength}</Link>
                <span className="text-ink-3">{f.supply.summary}</span>
                <span className="ml-auto text-xs text-ink-3">usable {fmtNum(f.usableStock)} · 30-day demand ≈ {fmtNum(f.result.horizons.find((h) => h.horizon === 30)?.predicted)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function AlertList({ notes }: { notes: FacilityData['notes'] }) {
  if (!notes.length) return <p className="px-4 py-6 text-center text-sm text-ink-3">No alerts yet.</p>;
  return (
    <ul className="divide-y divide-line">
      {notes.slice(0, 7).map((n) => (
        <li key={n.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
          <Bell className={`mt-0.5 h-4 w-4 shrink-0 ${n.severity === 'critical' ? 'text-red-600' : n.severity === 'warning' ? 'text-amber-600' : 'text-ink-3'}`} aria-hidden />
          <div className="min-w-0 flex-1">
            {n.link ? <Link to={n.link} className="block truncate font-medium text-ink hover:underline">{n.title}</Link> : <p className="truncate font-medium text-ink">{n.title}</p>}
            <p className="text-xs text-ink-3">{fmtRelative(n.created_at)}</p>
          </div>
          {!n.read_at && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-teal-500" aria-label="Unread" />}
        </li>
      ))}
    </ul>
  );
}

function PlatformDashboard({ d }: { d: PlatformData }) {
  const pending = d.facilities.filter((f) => f.verification_status === 'pending');
  const openReports = [...d.qr, ...d.adr].filter((r) => r.status !== 'closed');
  const outcome = redistributionOutcome(d.transfers, d.listings);
  const byState = Object.entries(d.facilities.reduce<Record<string, number>>((acc, f) => ({ ...acc, [f.state]: (acc[f.state] ?? 0) + 1 }), {}))
    .map(([name, value]) => ({ name, value }));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Registered facilities" value={fmtNum(d.stats.facilities_total)} icon={<Building2 className="h-4 w-4" />} />
        <StatCard label="Verified facilities" value={fmtNum(d.stats.facilities_verified)} icon={<Building2 className="h-4 w-4" />} tone="teal" />
        <StatCard label="Awaiting verification" value={fmtNum(pending.length)} icon={<Building2 className="h-4 w-4" />} tone="amber" />
        <StatCard label="Open surplus listings" value={fmtNum(d.stats.open_listings)} icon={<PackageOpen className="h-4 w-4" />} tone="teal" />
        <StatCard label="Units redistributed" value={fmtNum(outcome.unitsRedistributed)} hint={<DataKind kind="actual" />} icon={<Recycle className="h-4 w-4" />} />
        <StatCard label="Open safety reports" value={fmtNum(openReports.length)} icon={<AlertOctagon className="h-4 w-4" />} tone="red" />
      </div>
      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Facilities awaiting verification" action={<Link to="/facilities" className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline">Review <ArrowRight className="h-3 w-3" /></Link>} />
          {pending.length ? (
            <ul className="divide-y divide-line">
              {pending.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
                  <span className="font-medium text-ink">{f.name}</span>
                  <Badge>{humanize(f.facility_type)}</Badge>
                  <span className="text-ink-3">{f.state}</span>
                  <span className="ml-auto text-xs text-ink-3">registered {fmtDateTime(f.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No facilities awaiting verification" />}
        </Card>
        <Card>
          <CardHeader title="Facilities by state" />
          <div className="p-3 sm:p-4"><SimpleBarChart data={byState} label="Facilities" height={200} /></div>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Open safety reports" action={<Link to="/quality" className="text-xs font-medium text-teal-700 hover:underline">Review dashboard</Link>} />
          <ul className="divide-y divide-line">
            {openReports.slice(0, 6).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
                <span className="font-mono text-xs text-ink-3">{r.report_number}</span>
                <span className="font-medium text-ink">{r.medicine_name}</span>
                <StatusBadge status={r.status} />
                <span className="ml-auto text-xs text-ink-3">{fmtRelative(r.created_at)}</span>
              </li>
            ))}
            {!openReports.length && <li className="px-4 py-6 text-center text-sm text-ink-3">No open reports.</li>}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Recent alerts" />
          <AlertList notes={d.notes} />
        </Card>
      </div>
      <p className="text-xs text-ink-3">Open listings expiring soonest: {d.listings.filter((l) => l.status === 'open').sort((a, b) => a.expiry_date.localeCompare(b.expiry_date)).slice(0, 3).map((l) => `${l.medicine_name} (${daysToExpiry(l.expiry_date)}d)`).join(', ') || 'none'}.</p>
    </div>
  );
}
