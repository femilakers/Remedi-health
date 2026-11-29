import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '@/lib/config';
import type { TableName, UUID } from '@/types/domain';
import { AppError, type AuthBackend, type DataStore, type QueryOptions, type Row, type RpcName } from './store';

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient {
  if (!client) {
    client = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }
  return client;
}

function fail(error: { message: string; code?: string } | null): never {
  const msg = error?.message ?? 'Unexpected database error';
  if (error?.code === '42501') throw new AppError('You do not have permission to perform this action.', error.code);
  if (error?.code === '23505') throw new AppError('A record with these details already exists.', error.code);
  if (error?.code === '23503') throw new AppError('This record is referenced by other records and cannot be removed.', error.code);
  throw new AppError(msg, error?.code);
}

export class SupabaseStore implements DataStore {
  readonly mode = 'supabase' as const;

  async select<K extends TableName>(table: K, q: QueryOptions<Row<K>> = {}): Promise<Row<K>[]> {
    let query = supabase().from(table).select('*');
    for (const [k, v] of Object.entries(q.eq ?? {})) query = v === null ? query.is(k, null) : query.eq(k, v as never);
    for (const [k, v] of Object.entries(q.in ?? {})) query = query.in(k, v as never[]);
    for (const [k, v] of Object.entries(q.gte ?? {})) query = query.gte(k, v as never);
    for (const [k, v] of Object.entries(q.lte ?? {})) query = query.lte(k, v as never);
    if (q.order) query = query.order(q.order.column, { ascending: q.order.ascending ?? true });
    if (q.limit) query = query.limit(q.limit);
    else query = query.limit(10000);
    const { data, error } = await query;
    if (error) fail(error);
    return (data ?? []) as Row<K>[];
  }

  async get<K extends TableName>(table: K, id: UUID): Promise<Row<K> | null> {
    const { data, error } = await supabase().from(table).select('*').eq('id', id).maybeSingle();
    if (error) fail(error);
    return (data as Row<K>) ?? null;
  }

  async insert<K extends TableName>(table: K, row: Partial<Row<K>>): Promise<Row<K>> {
    const { data, error } = await supabase().from(table).insert(row as never).select('*').single();
    if (error) fail(error);
    return data as Row<K>;
  }

  async update<K extends TableName>(table: K, id: UUID, patch: Partial<Row<K>>): Promise<Row<K>> {
    const { data, error } = await supabase().from(table).update(patch as never).eq('id', id).select('*').maybeSingle();
    if (error) fail(error);
    if (!data) throw new AppError('Record not found or you do not have permission to change it.');
    return data as Row<K>;
  }

  async remove<K extends TableName>(table: K, id: UUID): Promise<void> {
    const { error, count } = await supabase().from(table).delete({ count: 'exact' }).eq('id', id);
    if (error) fail(error);
    if (count === 0) throw new AppError('Record not found or you do not have permission to delete it.');
  }

  async rpc<R>(fn: RpcName, args: Record<string, unknown> = {}): Promise<R> {
    const { data, error } = await supabase().rpc(fn, args);
    if (error) fail(error);
    return data as R;
  }
}

export class SupabaseAuth implements AuthBackend {
  readonly mode = 'supabase' as const;

  async getUser() {
    const { data } = await supabase().auth.getSession();
    const u = data.session?.user;
    return u ? { id: u.id, email: u.email ?? null } : null;
  }

  onChange(cb: (u: { id: string; email: string | null } | null, event?: string) => void) {
    const { data } = supabase().auth.onAuthStateChange((event, session) => {
      const u = session?.user;
      cb(u ? { id: u.id, email: u.email ?? null } : null, event);
    });
    return () => data.subscription.unsubscribe();
  }

  async signIn(email: string, password: string) {
    const { error } = await supabase().auth.signInWithPassword({ email, password });
    if (error) throw new AppError(error.message);
  }

  async signUp(email: string, password: string, fullName: string) {
    const { data, error } = await supabase().auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName }, emailRedirectTo: `${window.location.origin}/login` },
    });
    if (error) throw new AppError(error.message);
    return { needsEmailConfirmation: !data.session };
  }

  async signOut() {
    await supabase().auth.signOut();
  }

  async sendPasswordReset(email: string) {
    const { error } = await supabase().auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw new AppError(error.message);
  }

  async updatePassword(password: string) {
    const { error } = await supabase().auth.updateUser({ password });
    if (error) throw new AppError(error.message);
  }
}
