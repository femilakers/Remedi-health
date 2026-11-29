import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { notificationService } from '@/services/notifications';
import type { NotificationType } from '@/types/domain';
import { Button, Card, Checkbox, EmptyState, ErrorState, LoadingState, PageHeader, Select, Toolbar, useToast, Badge } from '@/components/ui';
import { cn, errorMessage, fmtRelative, humanize } from '@/lib/format';

const TYPES: NotificationType[] = ['expiry', 'expired', 'low_stock', 'shortage', 'redistribution_request', 'request_decision', 'transfer', 'quality_report', 'adr_report', 'maternal_review', 'membership', 'system'];

export function NotificationsPage() {
  const { user, facility } = useAuth();
  const toast = useToast();
  const q = useAsync(() => notificationService.list(500), []);
  const [type, setType] = useState('');
  const [unread, setUnread] = useState(false);
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => (q.data ?? []).filter((n) => (!type || n.type === type) && (!unread || !n.read_at)), [q.data, type, unread]);
  const unreadIds = (q.data ?? []).filter((n) => !n.read_at).map((n) => n.id);

  const act = async (fn: () => Promise<unknown>, msg?: string) => {
    setBusy(true);
    try {
      await fn();
      if (msg) toast.success(msg);
      await q.reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Notifications" description="Alerts generated from system events and scheduled stock checks."
        actions={<>
          {facility && <Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} loading={busy}
            onClick={() => act(() => notificationService.refreshAlerts(user!.id, true), 'Expiry and stock checks completed')}>Run checks now</Button>}
          <Button variant="secondary" icon={<CheckCheck className="h-4 w-4" />} disabled={!unreadIds.length || busy}
            onClick={() => act(() => notificationService.markAllRead(unreadIds), 'All marked as read')}>Mark all read</Button>
        </>} />
      <Card>
        <Toolbar>
          <Select aria-label="Type" className="sm:w-60" value={type} placeholder="All types" onChange={(e) => setType(e.target.value)} options={TYPES.map((t) => ({ value: t, label: humanize(t) }))} />
          <Checkbox id="unread" label="Unread only" checked={unread} onChange={setUnread} />
          <span className="text-xs text-ink-3 sm:ml-auto">{unreadIds.length} unread</span>
        </Toolbar>
        {q.loading && !q.data ? <LoadingState /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : !rows.length ? (
          <EmptyState icon={<Bell className="h-6 w-6" />} title="No notifications" description="Expiry, stock, redistribution and safety-review alerts will appear here." />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((n) => (
              <li key={n.id} className={cn('flex items-start gap-3 px-4 py-3', !n.read_at && 'bg-teal-50/40')}>
                <span className={cn('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', n.severity === 'critical' ? 'bg-red-600' : n.severity === 'warning' ? 'bg-amber-500' : 'bg-slate-400')} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className={cn('text-sm', !n.read_at ? 'font-semibold' : 'font-medium')}>{n.title}</p>
                    <Badge tone={n.severity === 'critical' ? 'critical' : n.severity === 'warning' ? 'warning' : 'neutral'}>{humanize(n.severity)}</Badge>
                    <Badge>{humanize(n.type)}</Badge>
                  </div>
                  {n.body && <p className="mt-0.5 text-sm text-ink-2">{n.body}</p>}
                  <div className="mt-1 flex flex-wrap gap-3 text-xs text-ink-3">
                    <span>{fmtRelative(n.created_at)}</span>
                    {n.link && <Link to={n.link} onClick={() => !n.read_at && void notificationService.markRead(n.id)} className="font-medium text-teal-700 hover:underline">View related record</Link>}
                    {!n.read_at && <button className="hover:text-ink" onClick={() => act(() => notificationService.markRead(n.id))}>Mark as read</button>}
                  </div>
                </div>
                <button className="rounded p-1 text-ink-3 hover:bg-navy-50 hover:text-ink" aria-label="Delete notification" onClick={() => act(() => notificationService.remove(n.id))}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
