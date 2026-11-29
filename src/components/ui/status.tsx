import { AlertOctagon, AlertTriangle, CheckCircle2, Clock, ShieldCheck, ShieldAlert, ShieldQuestion, CircleDot } from 'lucide-react';
import { Badge, type Tone } from './primitives';
import { daysToExpiry, expiryBand, bandMeta, type ExpiryBand } from '@/domain/expiry';
import { humanize } from '@/lib/format';
import type { BatchStatus, VerificationStatus } from '@/types/domain';

const BAND_TONE: Record<ExpiryBand, Tone> = { expired: 'critical', '7d': 'critical', '30d': 'danger', '60d': 'warning', '90d': 'info', safe: 'success' };

export function ExpiryBadge({ expiry, band: bandProp }: { expiry?: string; band?: ExpiryBand }) {
  const days = expiry ? daysToExpiry(expiry) : null;
  const band = bandProp ?? expiryBand(days ?? 9999);
  const icon = band === 'expired' ? <AlertOctagon className="h-3 w-3" aria-hidden />
    : band === 'safe' ? <CheckCircle2 className="h-3 w-3" aria-hidden /> : <Clock className="h-3 w-3" aria-hidden />;
  const text = days === null ? bandMeta(band).label
    : days < 0 ? `Expired ${-days}d ago` : band === 'safe' ? `${days}d left` : `${days}d left`;
  return <Badge tone={BAND_TONE[band]} icon={icon}>{text}</Badge>;
}

export function BandBadge({ band }: { band: ExpiryBand }) {
  return <Badge tone={BAND_TONE[band]}>{bandMeta(band).label}</Badge>;
}

const BATCH_TONE: Record<BatchStatus, Tone> = {
  active: 'success', quarantined: 'warning', recalled: 'critical', damaged: 'critical', depleted: 'neutral', disposed: 'neutral',
};
export function BatchStatusBadge({ status }: { status: BatchStatus }) {
  return <Badge tone={BATCH_TONE[status]}>{humanize(status)}</Badge>;
}

export function StockBadge({ level }: { level: 'out' | 'low' | 'ok' }) {
  if (level === 'out') return <Badge tone="critical" icon={<AlertOctagon className="h-3 w-3" aria-hidden />}>Out of stock</Badge>;
  if (level === 'low') return <Badge tone="warning" icon={<AlertTriangle className="h-3 w-3" aria-hidden />}>Low stock</Badge>;
  return <Badge tone="success">In stock</Badge>;
}

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  const map: Record<VerificationStatus, [Tone, React.ReactNode]> = {
    verified: ['success', <ShieldCheck key="v" className="h-3 w-3" aria-hidden />],
    pending: ['warning', <ShieldQuestion key="p" className="h-3 w-3" aria-hidden />],
    rejected: ['critical', <ShieldAlert key="r" className="h-3 w-3" aria-hidden />],
    suspended: ['critical', <ShieldAlert key="s" className="h-3 w-3" aria-hidden />],
  };
  const [tone, icon] = map[status];
  return <Badge tone={tone} icon={icon}>{humanize(status)}</Badge>;
}

const STATUS_TONE: Record<string, Tone> = {
  pending: 'warning', approved: 'info', rejected: 'critical', cancelled: 'neutral', fulfilled: 'success',
  open: 'success', reserved: 'info', closed: 'neutral', withdrawn: 'neutral',
  in_transit: 'info', received: 'success',
  submitted: 'info', under_review: 'warning', info_required: 'danger', escalated: 'critical', completed: 'success',
  draft: 'neutral', retired: 'neutral',
  urgent: 'critical', routine: 'neutral',
  critical: 'critical', high: 'danger', medium: 'warning', low: 'neutral',
  ok: 'success', preliminary: 'warning', insufficient_data: 'neutral',
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'} icon={<CircleDot className="h-3 w-3" aria-hidden />}>{humanize(status)}</Badge>;
}
