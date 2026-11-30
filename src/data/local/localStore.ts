import type { AppRole, TableName, UUID } from '@/types/domain';
import { AppError, type AuthBackend, type AuthUser, type DataStore, type QueryOptions, type Row, type RpcName } from '../store';
import { Engine } from './engine';
import { runRpc } from './rpc';
import { emptyDB, generateDemoData, type DemoDB } from '../demo/generator';
import { todayISO } from '@/domain/dates';

const DB_KEY = 'remedi-health-demo-db-v1';
const SESSION_KEY = 'remedi-health-demo-session-v1';
const LATENCY_MS = 120;

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function safeSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
function safeRemove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** Holds the demo database for the browser tab and persists it to localStorage when possible. */
export class DemoDatabase {
  engine: Engine;
  persisted = true;
  generatedOn: string;

  constructor() {
    const raw = typeof window !== 'undefined' ? safeGet(DB_KEY) : null;
    let db: DemoDB | null = null;
    let generatedOn = todayISO();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { generatedOn: string; db: DemoDB };
        db = { ...emptyDB(), ...parsed.db };
        generatedOn = parsed.generatedOn;
      } catch {
        db = null;
      }
    }
    this.generatedOn = generatedOn;
    this.engine = new Engine(db ?? generateDemoData(generatedOn), () => this.save());
    if (!db) this.save();
  }

  save() {
    if (typeof window === 'undefined') return;
    this.persisted = safeSet(DB_KEY, JSON.stringify({ generatedOn: this.generatedOn, db: this.engine.db }));
  }

  reset() {
    this.generatedOn = todayISO();
    this.engine.db = generateDemoData(this.generatedOn);
    this.save();
  }
}

let shared: DemoDatabase | null = null;
export function demoDatabase(): DemoDatabase {
  if (!shared) shared = new DemoDatabase();
  return shared;
}

const delay = () => new Promise((r) => setTimeout(r, LATENCY_MS));

function matches<T>(row: T, q: QueryOptions<T>): boolean {
  const r = row as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(q.eq ?? {})) if (r[k] !== v) return false;
  for (const [k, v] of Object.entries(q.in ?? {})) if (!(v as unknown[]).includes(r[k])) return false;
  for (const [k, v] of Object.entries(q.gte ?? {})) if (r[k] == null || (r[k] as string | number) < (v as string | number)) return false;
  for (const [k, v] of Object.entries(q.lte ?? {})) if (r[k] == null || (r[k] as string | number) > (v as string | number)) return false;
  return true;
}

const clone = <T>(v: T): T => (v == null ? v : (JSON.parse(JSON.stringify(v)) as T));

export class LocalStore implements DataStore {
  readonly mode = 'demo' as const;
  constructor(private readonly session: () => UUID | null, private readonly holder: DemoDatabase = demoDatabase()) {}

  private get e() {
    return this.holder.engine;
  }
  private ctx() {
    return this.e.ctx(this.session());
  }

  async select<K extends TableName>(table: K, q: QueryOptions<Row<K>> = {}): Promise<Row<K>[]> {
    await delay();
    const c = this.ctx();
    let rows = this.e.table(table).filter((r) => this.e.canSelect(table, r, c) && matches(r, q));
    if (q.order) {
      const { column, ascending = true } = q.order;
      rows = [...rows].sort((a, b) => {
        const x = (a as unknown as Record<string, unknown>)[column] as string | number | null;
        const y = (b as unknown as Record<string, unknown>)[column] as string | number | null;
        if (x === y) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return (x < y ? -1 : 1) * (ascending ? 1 : -1);
      });
    }
    if (q.limit) rows = rows.slice(0, q.limit);
    return clone(rows);
  }

  async get<K extends TableName>(table: K, id: UUID): Promise<Row<K> | null> {
    const rows = await this.select(table, { eq: { id } as never });
    return rows[0] ?? null;
  }

  async insert<K extends TableName>(table: K, row: Partial<Row<K>>): Promise<Row<K>> {
    await delay();
    const out = this.e.insertAs(table, clone(row), this.ctx());
    this.e.save();
    return clone(out);
  }

  async update<K extends TableName>(table: K, id: UUID, patch: Partial<Row<K>>): Promise<Row<K>> {
    await delay();
    const out = this.e.updateAs(table, id, clone(patch), this.ctx());
    this.e.save();
    return clone(out);
  }

  async remove<K extends TableName>(table: K, id: UUID): Promise<void> {
    await delay();
    this.e.deleteAs(table, id, this.ctx());
    this.e.save();
  }

  async rpc<R>(fn: RpcName, args: Record<string, unknown> = {}): Promise<R> {
    await delay();
    // Run against a snapshot so a failing operation leaves no partial writes (like a transaction).
    const snapshot = JSON.stringify(this.e.db);
    try {
      const out = runRpc(this.e, this.ctx(), fn, args) as R;
      this.e.save();
      return clone(out);
    } catch (err) {
      this.e.db = JSON.parse(snapshot) as DemoDB;
      throw err;
    }
  }
}

type Listener = (u: AuthUser | null, event?: string) => void;

/** Demonstration-mode authentication. There are no passwords: it is clearly labelled in the UI. */
export class LocalAuth implements AuthBackend {
  readonly mode = 'demo' as const;
  private listeners = new Set<Listener>();
  private userId: UUID | null = safeGet(SESSION_KEY);

  constructor(private readonly holder: DemoDatabase = demoDatabase()) {
    if (this.userId && !holder.engine.db.profiles.some((p) => p.id === this.userId)) this.userId = null;
  }

  currentUserId = () => this.userId;

  private emit(event: string) {
    const u = this.userSync();
    this.listeners.forEach((l) => l(u, event));
  }

  private userSync(): AuthUser | null {
    if (!this.userId) return null;
    const p = this.holder.engine.db.profiles.find((x) => x.id === this.userId);
    return p ? { id: p.id, email: p.email } : null;
  }

  async getUser() {
    return this.userSync();
  }

  onChange(cb: Listener) {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  async signIn(email: string) {
    await delay();
    const p = this.holder.engine.db.profiles.find((x) => x.email?.toLowerCase() === email.trim().toLowerCase());
    if (!p) throw new AppError('No demonstration account uses that email. Choose a demo account below or create one.');
    this.setUser(p.id);
  }

  async signUp(email: string, _password: string, fullName: string) {
    await delay();
    const db = this.holder.engine.db;
    if (db.profiles.some((p) => p.email?.toLowerCase() === email.trim().toLowerCase())) {
      throw new AppError('An account with this email already exists in demonstration mode.');
    }
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    db.profiles.push({
      id, full_name: fullName.trim(), email: email.trim().toLowerCase(), role: 'facility_staff', facility_id: null,
      professional_reg_number: null, created_at: now, updated_at: now,
    });
    this.holder.save();
    this.setUser(id);
    return { needsEmailConfirmation: false };
  }

  async signOut() {
    this.setUser(null);
  }

  async sendPasswordReset() {
    await delay();
    throw new AppError('Password recovery is sent by email through Supabase Auth and is not available in demonstration mode.');
  }

  async updatePassword() {
    await delay();
    throw new AppError('Passwords are managed by Supabase Auth and are not used in demonstration mode.');
  }

  async listDemoAccounts() {
    const db = this.holder.engine.db;
    return db.profiles.map((p) => {
      const m = db.facility_memberships.find((x) => x.user_id === p.id && x.facility_id === p.facility_id && x.status === 'active');
      return {
        ...p,
        facility_name: db.facilities.find((f) => f.id === p.facility_id)?.name ?? null,
        membership_role: (m?.role ?? null) as AppRole | null,
      };
    });
  }

  async signInAsDemo(userId: UUID) {
    await delay();
    if (!this.holder.engine.db.profiles.some((p) => p.id === userId)) throw new AppError('Account not found');
    this.setUser(userId);
  }

  private setUser(id: UUID | null) {
    this.userId = id;
    if (id) safeSet(SESSION_KEY, id);
    else safeRemove(SESSION_KEY);
    this.emit(id ? 'SIGNED_IN' : 'SIGNED_OUT');
  }
}
