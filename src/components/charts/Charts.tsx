/**
 * Chart components. Colors follow the validated reference palette (series 1–3) and the reserved
 * status palette for expiry states. One y-axis per chart; recessive grid; hover tooltips everywhere.
 */
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, Cell,
} from 'recharts';
import type { ReactNode } from 'react';
import { fmtDate, fmtNum } from '@/lib/format';

export const SERIES = { s1: '#2a78d6', s2: '#eb6834', s3: '#1baf7a', s4: '#eda100' };
export const STATUS_COLORS: Record<string, string> = {
  critical: '#d03b3b', danger: '#e5622c', warning: '#d99a00', caution: '#c9b200', notice: '#5b8fd9', ok: '#2f9e6b',
};
const AXIS = { stroke: '#94a3b8', fontSize: 11, tickLine: false, axisLine: false } as const;
const GRID = <CartesianGrid stroke="#e2e8f0" strokeDasharray="0" vertical={false} />;

const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

function TooltipBox({ title, rows }: { title: ReactNode; rows: { label: string; value: ReactNode; color?: string }[] }) {
  return (
    <div className="rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-semibold text-ink">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2 text-ink-2">
          {r.color && <span className="inline-block h-2 w-2 rounded-full" style={{ background: r.color }} />}
          <span>{r.label}</span>
          <span className="ml-auto pl-3 font-medium text-ink tabular-nums">{r.value}</span>
        </p>
      ))}
    </div>
  );
}

type TP = { active?: boolean; label?: unknown; payload?: readonly { name?: unknown; value?: unknown; color?: string; dataKey?: unknown; payload?: unknown }[] };

export function ChartFrame({ height = 240, children, label }: { height?: number; children: ReactNode; label: string }) {
  return (
    <div style={{ height }} role="img" aria-label={label} className="w-full">
      <ResponsiveContainer width="100%" height="100%">{children as React.ReactElement}</ResponsiveContainer>
    </div>
  );
}

/** Stock on hand over time (single series). */
export function StockTrendChart({ data }: { data: { date: string; stock: number }[] }) {
  return (
    <ChartFrame label="Units on hand over time" height={220}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
        <defs>
          <linearGradient id="stockFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={SERIES.s1} stopOpacity={0.22} />
            <stop offset="100%" stopColor={SERIES.s1} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        {GRID}
        <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={28} {...AXIS} />
        <YAxis tickFormatter={(v) => fmtNum(v)} width={56} {...AXIS} />
        <Tooltip cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} content={({ active, label, payload }: TP) =>
          active && payload?.length ? <TooltipBox title={fmtDate(String(label))} rows={[{ label: 'Units on hand', value: fmtNum(payload[0].value as number), color: SERIES.s1 }]} /> : null} />
        <Area type="monotone" dataKey="stock" stroke={SERIES.s1} strokeWidth={2} fill="url(#stockFill)" activeDot={{ r: 4 }} />
      </AreaChart>
    </ChartFrame>
  );
}

/** Weekly received vs dispensed (grouped bars). */
export function MovementChart({ data }: { data: { week: string; received: number; dispensed: number }[] }) {
  return (
    <ChartFrame label="Weekly units received and dispensed" height={220}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }} barGap={2}>
        {GRID}
        <XAxis dataKey="week" tickFormatter={shortDate} minTickGap={16} {...AXIS} />
        <YAxis tickFormatter={(v) => fmtNum(v)} width={56} {...AXIS} />
        <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={({ active, label, payload }: TP) =>
          active && payload?.length ? <TooltipBox title={`Week of ${fmtDate(String(label))}`} rows={payload.map((p) => ({ label: String(p.name), value: fmtNum(p.value as number), color: p.color }))} /> : null} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="received" name="Received" fill={SERIES.s3} radius={[4, 4, 0, 0]} maxBarSize={18} />
        <Bar dataKey="dispensed" name="Dispensed" fill={SERIES.s1} radius={[4, 4, 0, 0]} maxBarSize={18} />
      </BarChart>
    </ChartFrame>
  );
}

/** Units by expiry band, colored with reserved status colors (labels always visible on axis). */
export function ExpiryBandChart({ data }: { data: { label: string; tone: string; units: number; batches: number }[] }) {
  return (
    <ChartFrame label="Units by expiry band" height={240}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 24, left: 8, bottom: 0 }}>
        <CartesianGrid stroke="#e2e8f0" horizontal={false} />
        <XAxis type="number" tickFormatter={(v) => fmtNum(v)} {...AXIS} />
        <YAxis type="category" dataKey="label" width={150} {...AXIS} tick={{ fill: '#475569', fontSize: 12 }} />
        <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={({ active, payload }: TP) => {
          const p = payload?.[0]?.payload as { label: string; units: number; batches: number } | undefined;
          return active && p ? <TooltipBox title={p.label} rows={[{ label: 'Units', value: fmtNum(p.units) }, { label: 'Batches', value: fmtNum(p.batches) }]} /> : null;
        }} />
        <Bar dataKey="units" radius={[0, 4, 4, 0]} maxBarSize={22}>
          {data.map((d) => <Cell key={d.label} fill={STATUS_COLORS[d.tone]} />)}
        </Bar>
      </BarChart>
    </ChartFrame>
  );
}

export interface ForecastPoint { date: string; actual?: number | null; forecast?: number | null; band?: [number, number] | null }

/** Historical daily consumption (solid) and predicted daily demand (dashed) with an approximate interval. */
export function ForecastChart({ data, height = 260 }: { data: ForecastPoint[]; height?: number }) {
  return (
    <ChartFrame label="Historical and predicted daily demand" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
        {GRID}
        <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={32} {...AXIS} />
        <YAxis tickFormatter={(v) => fmtNum(v)} width={48} {...AXIS} />
        <Tooltip cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }} content={({ active, label, payload }: TP) => {
          if (!active || !payload?.length) return null;
          const p = payload[0].payload as unknown as ForecastPoint;
          const rows = [];
          if (p.actual != null) rows.push({ label: 'Recorded units', value: fmtNum(p.actual), color: SERIES.s1 });
          if (p.forecast != null) rows.push({ label: 'Predicted units', value: fmtNum(p.forecast, 1), color: SERIES.s2 });
          if (p.band) rows.push({ label: 'Approx. 95% range (daily)', value: `${fmtNum(p.band[0], 1)}–${fmtNum(p.band[1], 1)}` });
          return <TooltipBox title={fmtDate(String(label))} rows={rows} />;
        }} />
        <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
        <Area dataKey="band" name="Approx. uncertainty" stroke="none" fill={SERIES.s2} fillOpacity={0.12} isAnimationActive={false} legendType="square" />
        <Line dataKey="actual" name="Recorded" stroke={SERIES.s1} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
        <Line dataKey="forecast" name="Predicted" stroke={SERIES.s2} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
      </ComposedChart>
    </ChartFrame>
  );
}

/** Simple categorical bar chart (single series). */
export function SimpleBarChart({ data, dataKey = 'value', nameKey = 'name', color = SERIES.s1, label, height = 220 }: {
  data: Record<string, string | number>[]; dataKey?: string; nameKey?: string; color?: string; label: string; height?: number;
}) {
  return (
    <ChartFrame label={label} height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
        {GRID}
        <XAxis dataKey={nameKey} {...AXIS} interval={0} tick={{ fontSize: 11, fill: '#64748b' }} />
        <YAxis tickFormatter={(v) => fmtNum(v)} width={48} {...AXIS} allowDecimals={false} />
        <Tooltip cursor={{ fill: 'rgba(148,163,184,0.12)' }} content={({ active, label: l, payload }: TP) =>
          active && payload?.length ? <TooltipBox title={String(l)} rows={[{ label, value: fmtNum(payload[0].value as number), color }]} /> : null} />
        <Bar dataKey={dataKey} fill={color} radius={[4, 4, 0, 0]} maxBarSize={36} />
      </BarChart>
    </ChartFrame>
  );
}
