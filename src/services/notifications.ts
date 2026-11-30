import { store } from '@/data';
import type { AppNotification, UUID } from '@/types/domain';

const LAST_REFRESH_KEY = 'remedi-health-alerts-refreshed';

export const notificationService = {
  list(limit = 200): Promise<AppNotification[]> {
    return store.select('notifications', { order: { column: 'created_at', ascending: false }, limit });
  },
  markRead(id: UUID) {
    return store.update('notifications', id, { read_at: new Date().toISOString() });
  },
  async markAllRead(ids: UUID[]) {
    for (const id of ids) await this.markRead(id);
  },
  remove(id: UUID) {
    return store.remove('notifications', id);
  },
  /** Runs the scheduled expiry / low-stock check for the user's facility at most every 30 minutes. */
  async refreshAlerts(userId: UUID, force = false): Promise<number> {
    const key = `${LAST_REFRESH_KEY}:${userId}`;
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(key) ?? 0);
    } catch {
      /* storage unavailable */
    }
    if (!force && Date.now() - last < 30 * 60 * 1000) return 0;
    const n = await store.rpc<number>('refresh_alerts');
    try {
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      /* ignore */
    }
    return n;
  },
};
