import type { ReactNode } from 'react';
import { AlertTriangle, CircleAlert, Info, Inbox, CheckCircle2, FlaskConical, LineChart, Database } from 'lucide-react';
import { Button, Spinner } from './primitives';
import { cn } from '@/lib/format';

export function LoadingState({ label = 'Loading…', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex items-center justify-center gap-3 py-14 text-sm text-ink-3', className)} role="status">
      <Spinner />
      {label}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-12 text-center" role="alert">
      <CircleAlert className="h-8 w-8 text-red-500" aria-hidden />
      <p className="max-w-md text-sm text-ink-2">{message}</p>
      {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
      <div className="mb-1 rounded-full bg-navy-50 p-3 text-navy-600">{icon ?? <Inbox className="h-6 w-6" aria-hidden />}</div>
      <p className="text-sm font-semibold text-ink">{title}</p>
      {description && <div className="max-w-md text-sm text-ink-3">{description}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

type AlertTone = 'info' | 'warning' | 'danger' | 'success';
const ALERT: Record<AlertTone, { cls: string; icon: ReactNode }> = {
  info: { cls: 'border-blue-200 bg-blue-50 text-blue-900', icon: <Info className="h-4 w-4 shrink-0" aria-hidden /> },
  warning: { cls: 'border-amber-200 bg-amber-50 text-amber-900', icon: <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> },
  danger: { cls: 'border-red-200 bg-red-50 text-red-900', icon: <CircleAlert className="h-4 w-4 shrink-0" aria-hidden /> },
  success: { cls: 'border-emerald-200 bg-emerald-50 text-emerald-900', icon: <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> },
};

export function Alert({ tone = 'info', title, children, className }: { tone?: AlertTone; title?: ReactNode; children?: ReactNode; className?: string }) {
  const a = ALERT[tone];
  return (
    <div className={cn('flex gap-2.5 rounded-lg border px-3.5 py-3 text-sm', a.cls, className)} role={tone === 'danger' ? 'alert' : undefined}>
      <span className="mt-0.5">{a.icon}</span>
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5', 'opacity-90')}>{children}</div>}
      </div>
    </div>
  );
}

/** Labels the provenance of a number: recorded data, demonstration data, prediction or estimate. */
export function DataKind({ kind }: { kind: 'actual' | 'demo' | 'prediction' | 'estimate' }) {
  const map = {
    actual: { label: 'Recorded', cls: 'bg-slate-100 text-slate-700', icon: <Database className="h-3 w-3" aria-hidden /> },
    demo: { label: 'Demo data', cls: 'bg-violet-50 text-violet-700', icon: <FlaskConical className="h-3 w-3" aria-hidden /> },
    prediction: { label: 'Prediction', cls: 'bg-orange-50 text-orange-800', icon: <LineChart className="h-3 w-3" aria-hidden /> },
    estimate: { label: 'Estimate', cls: 'bg-amber-50 text-amber-800', icon: <Info className="h-3 w-3" aria-hidden /> },
  }[kind];
  return (
    <span className={cn('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium', map.cls)}>
      {map.icon}
      {map.label}
    </span>
  );
}
