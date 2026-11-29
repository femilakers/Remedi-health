import { DATA_MODE } from '@/lib/config';
import type { AuthBackend, DataStore } from './store';
import { SupabaseAuth, SupabaseStore } from './supabaseStore';
import { LocalAuth, LocalStore, demoDatabase } from './local/localStore';

function build(): { auth: AuthBackend; store: DataStore } {
  if (DATA_MODE === 'supabase') return { auth: new SupabaseAuth(), store: new SupabaseStore() };
  const auth = new LocalAuth();
  return { auth, store: new LocalStore(auth.currentUserId) };
}

const backends = build();

/** Data access for the whole app. Services use this; components use services. */
export const store: DataStore = backends.store;
export const auth: AuthBackend = backends.auth;
export const isDemoMode = DATA_MODE === 'demo';

export function resetDemoData() {
  if (!isDemoMode) return;
  demoDatabase().reset();
}

export function demoPersistence(): boolean {
  return isDemoMode ? demoDatabase().persisted : true;
}

export { AppError } from './store';
export type { DataStore, AuthBackend } from './store';
