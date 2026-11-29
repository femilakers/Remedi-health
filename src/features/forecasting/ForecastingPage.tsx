import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Save, Info, Cpu, Server, Download } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { forecastingService, PRIORITY_ORDER, type MedicineForecast } from '@/services/forecasting';
import { METHOD_LABELS } from '@/domain/forecasting';
import { FORECAST_FULL_HISTORY_DAYS, FORECAST_MIN_HISTORY_DAYS } from '@/domain/constants';
import { addDays, todayISO } from '@/domain/dates';
import { config } from '@/lib/config';
import {
  Alert, Badge, Button, Card, CardHeader, DataKind, DefinitionList, EmptyState, ErrorState, LoadingState, PageHeader, StatusBadge, TableWrap, useToast,
} from '@/components/ui';
import { ForecastChart } from '@/components/charts/Charts';
import { cn, downloadCSV, errorMessage, fmtDateTime, fmtNum, toCSV } from '@/lib/format';

export function ForecastingPage() {
  const { facility, can } = useAuth();
  const toast = useToast();
  const q = useAsync(() => forecastingService.forecastAll(), []);
  const saved = useAsync(() => forecastingService.history(), []);
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const rows = useMemo(() => [...(q.data ?? [])].sort((a, b) =>
    PRIORITY_ORDER[a.supply.priority] - PRIORITY_ORDER[b.supply.priority] || b.result.avgDaily - a.result.avgDaily), [q.data]);
  const current = rows.find((r) => r.medicine.id === selected) ?? rows.find((r) => r.result.status !== 'insufficient_data') ?? rows[0];
  const lastSaved = saved.data?.[0]?.generated_at;

  const saveAll = async () => {
    if (!facility || !q.data) return;
    setSaving(true);
    try {
      for (const f of q.data) await forecastingService.save(facility.id, f);
      toast.success(`Saved forecasts for ${q.data.length} medicines`);
      void saved.reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const exportCsv = () => downloadCSV(`demand-forecast-${todayISO()}.csv`, toCSV(rows.map((r) => {
    const h = (n: number) => r.result.horizons.find((x) => x.horizon === n);
    return {
      medicine: r.medicine.name, strength: r.medicine.strength, status: r.result.status, method: r.result.method, engine: r.engine,
      history_days: r.result.historyDays, avg_daily_recent: r.result.avgDaily, usable_stock: r.usableStock,
      predicted_7d: h(7)?.predicted, predicted_30d: h(30)?.predicted, range_30d: h(30) ? `${h(30)!.lower}-${h(30)!.upper}` : '',
      predicted_90d: h(90)?.predicted, shortfall_30d: r.supply.shortfall[30], overstock_at_risk: r.supply.overstockAtRisk, priority: r.supply.priority,
    };
  })));

  return (
    <>
      <PageHeader title="Demand forecasting"
        description="Statistical forecasts of medicine demand from your recorded dispensing history. Predictions support — and never replace — pharmacist judgement."
        actions={<>
          <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportCsv} disabled={!rows.length}>Export</Button>
          {can('forecast.generate') && <Button icon={<Save className="h-4 w-4" />} onClick={saveAll} loading={saving} disabled={!rows.length}>Save forecast snapshot</Button>}
        </>} />

      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-ink-3">
        <Badge tone={config.forecastApiUrl ? 'teal' : 'neutral'} icon={config.forecastApiUrl ? <Server className="h-3 w-3" /> : <Cpu className="h-3 w-3" />}>
          {config.forecastApiUrl ? 'Python forecasting service configured' : 'In-browser forecasting engine'}
        </Badge>
        <DataKind kind="prediction" />
        {lastSaved && <span>Last saved snapshot: {fmtDateTime(lastSaved)}</span>}
      </div>

      {q.loading ? <LoadingState label="Running forecasts…" /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : !rows.length ? (
        <Card><EmptyState title="No medicines to forecast" description="Forecasts use dispensing records. Add medicines and record stock withdrawals to build history." action={<Link to="/inventory/new"><Button>Add medicine</Button></Link>} /></Card>
      ) : (
        <div className="space-y-5">
          {current && <Detail f={current} />}
          <Card>
            <CardHeader title="All medicines" subtitle="Sorted by review priority. Select a row to see its forecast." />
            <TableWrap>
              <table className="table-base min-w-[900px]">
                <thead><tr>
                  <th>Medicine</th><th>Forecast</th><th className="text-right">Avg/day (28d)</th><th className="text-right">Usable</th>
                  <th className="text-right">7 days</th><th className="text-right">30 days</th><th className="text-right">90 days</th><th>Review priority</th>
                </tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const h = (n: number) => r.result.horizons.find((x) => x.horizon === n)?.predicted;
                    const short = (n: number) => (r.supply.shortfall[n] ?? 0) > 0;
                    return (
                      <tr key={r.medicine.id} onClick={() => setSelected(r.medicine.id)} className={cn('cursor-pointer', current?.medicine.id === r.medicine.id && 'bg-teal-50/60')}>
                        <td><span className="font-medium">{r.medicine.name}</span> <span className="text-ink-3">{r.medicine.strength}</span></td>
                        <td><StatusBadge status={r.result.status} /></td>
                        <td className="text-right tabular-nums">{fmtNum(r.result.avgDaily, 1)}</td>
                        <td className="text-right tabular-nums">{fmtNum(r.usableStock)}</td>
                        {[7, 30, 90].map((n) => (
                          <td key={n} className={cn('text-right tabular-nums', short(n) && 'font-semibold text-red-700')}>
                            {h(n) === undefined ? '—' : fmtNum(h(n))}{short(n) && <span className="sr-only"> (shortfall)</span>}
                          </td>
                        ))}
                        <td><div className="flex flex-col items-start gap-0.5"><StatusBadge status={r.supply.priority} /><span className="text-xs text-ink-3">{r.supply.summary}</span></div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
            <p className="px-4 py-3 text-xs text-ink-3">Red figures: predicted demand exceeds usable stock within that horizon.</p>
          </Card>
          <Methodology />
        </div>
      )}
    </>
  );
}

function Detail({ f }: { f: MedicineForecast }) {
  const r = f.result;
  const sigma = r.sigma ?? 0;
  const data = [
    ...f.history.slice(-90).map((h) => ({ date: h.date, actual: h.units, forecast: null, band: null })),
    ...r.daily.slice(0, 90).map((v, i) => ({ date: addDays(todayISO(), i), actual: null, forecast: v, band: [Math.max(0, v - 1.96 * sigma), v + 1.96 * sigma] as [number, number] })),
  ];
  return (
    <Card>
      <CardHeader title={`${f.medicine.name} ${f.medicine.strength}`} subtitle="Recorded daily dispensing (last 90 days) and predicted daily demand (next 90 days)"
        action={<StatusBadge status={r.status} />} />
      <div className="grid gap-5 p-4 lg:grid-cols-3 sm:p-5 [&>*]:min-w-0">
        <div className="lg:col-span-2">
          {r.status === 'insufficient_data' ? (
            <Alert tone="info" title="Forecast unavailable">{r.message}</Alert>
          ) : (
            <>
              {r.status === 'preliminary' && <Alert tone="warning" className="mb-3">{r.message}</Alert>}
              <ForecastChart data={data} />
            </>
          )}
        </div>
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {[7, 30, 90].map((n) => {
              const h = r.horizons.find((x) => x.horizon === n);
              const short = (f.supply.shortfall[n] ?? 0) > 0;
              return (
                <div key={n} className={cn('rounded-lg border p-2.5', short ? 'border-red-200 bg-red-50' : 'border-line bg-navy-50/50')}>
                  <p className="text-[11px] text-ink-3">Next {n} days</p>
                  <p className="text-lg font-semibold tabular-nums">{h ? fmtNum(h.predicted) : '—'}</p>
                  <p className="text-[11px] text-ink-3">{h ? `≈ ${fmtNum(h.lower)}–${fmtNum(h.upper)}` : 'n/a'}</p>
                </div>
              );
            })}
          </div>
          <DefinitionList items={[
            ['Method', r.method ? `${METHOD_LABELS[r.method] ?? r.method}${r.seasonal ? ' with weekly pattern' : ''}` : '—'],
            ['History used', `${r.historyDays} days`],
            ['Holdout error (MAE, units/day)', r.holdoutMae === null ? '—' : fmtNum(r.holdoutMae, 2)],
            ['Engine', f.engine === 'python-service' ? 'Python service' : 'In-browser'],
            ['Usable stock now', fmtNum(f.usableStock)],
            ['Usable stock expiring ≤ 90 days', fmtNum(f.stockExpiringWithin90)],
          ]} />
          <Alert tone={f.supply.priority === 'critical' || f.supply.priority === 'high' ? 'warning' : 'info'} title={`Review priority: ${f.supply.priority}`}>
            {f.supply.summary}{' '}
            {f.supply.overstockAtRisk > 0 && <Link to={`/inventory/${f.medicine.id}`} className="font-medium underline">Review batches</Link>}
          </Alert>
        </div>
      </div>
    </Card>
  );
}

function Methodology() {
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><Info className="h-4 w-4 text-ink-3" /> How these forecasts are produced</span>} />
      <div className="grid gap-4 p-4 text-sm text-ink-2 sm:p-5 md:grid-cols-2">
        <div className="space-y-2">
          <p>Daily dispensing totals are taken from the inventory transaction log. Three statistical methods are fitted —
            a 28-day moving average, simple exponential smoothing and Holt's damped trend — and the one with the lowest error on the most recent 14 days
            (held out from fitting) is used.</p>
          <p>With {FORECAST_FULL_HISTORY_DAYS}+ days of history the methods are also tried on day-of-week adjusted data, to capture weekly patterns.
            Longer seasonal effects (for example rainy-season malaria) need at least a year of history and are not modelled yet.</p>
        </div>
        <div className="space-y-2">
          <p>Ranges are approximate 95% intervals (± 1.96 × the standard deviation of one-step errors × √days). They describe statistical uncertainty only;
            outbreaks, stock-outs that suppressed recorded dispensing, or programme changes are not captured.</p>
          <p>Fewer than {FORECAST_MIN_HISTORY_DAYS} days of history: no forecast is produced. Fewer than {FORECAST_FULL_HISTORY_DAYS} days: the forecast is marked preliminary.
            These are statistical methods, not machine-learned models.</p>
        </div>
      </div>
    </Card>
  );
}
