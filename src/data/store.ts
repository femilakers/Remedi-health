import type { TableName, Tables, UUID, AppRole, Profile } from '@/types/domain';

export type Row<K extends TableName> = Tables[K];

export interface QueryOptions<T> {
  eq?: Partial<{ [P in keyof T]: T[P] }>;
  in?: Partial<{ [P in keyof T]: T[P][] }>;
  /** Inclusive lower bound (dates / timestamps / numbers). */
  gte?: Partial<{ [P in keyof T]: string | number }>;
  lte?: Partial<{ [P in keyof T]: string | number }>;
  order?: { column: keyof T & string; ascending?: boolean };
  limit?: number;
}

/** Server-side operations. Names and argument names match the SQL functions. */
export type RpcName =
  | 'register_facility'
  | 'request_membership'
  | 'decide_membership'
  | 'set_facility_verification'
  | 'add_medicine_batch'
  | 'record_stock_movement'
  | 'set_batch_status'
  | 'create_surplus_listing'
  | 'withdraw_surplus_listing'
  | 'request_redistribution'
  | 'review_redistribution_request'
  | 'cancel_redistribution_request'
  | 'dispatch_transfer'
  | 'receive_transfer'
  | 'refresh_alerts'
  | 'update_report_status'
  | 'add_report_followup'
  | 'review_medication_record'
  | 'platform_stats';

export interface DataStore {
  readonly mode: 'supabase' | 'demo';
  select<K extends TableName>(table: K, q?: QueryOptions<Row<K>>): Promise<Row<K>[]>;
  get<K extends TableName>(table: K, id: UUID): Promise<Row<K> | null>;
  insert<K extends TableName>(table: K, row: Partial<Row<K>>): Promise<Row<K>>;
  update<K extends TableName>(table: K, id: UUID, patch: Partial<Row<K>>): Promise<Row<K>>;
  remove<K extends TableName>(table: K, id: UUID): Promise<void>;
  rpc<R = unknown>(fn: RpcName, args?: Record<string, unknown>): Promise<R>;
}

export interface AuthUser {
  id: UUID;
  email: string | null;
}

export interface AuthBackend {
  readonly mode: 'supabase' | 'demo';
  getUser(): Promise<AuthUser | null>;
  onChange(cb: (user: AuthUser | null, event?: string) => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string, fullName: string): Promise<{ needsEmailConfirmation: boolean }>;
  signOut(): Promise<void>;
  sendPasswordReset(email: string): Promise<void>;
  updatePassword(password: string): Promise<void>;
  /** Demo mode only: list fictional accounts that can be used without a password. */
  listDemoAccounts?(): Promise<(Profile & { facility_name: string | null; membership_role: AppRole | null })[]>;
  signInAsDemo?(userId: UUID): Promise<void>;
}

export class AppError extends Error {
  constructor(message: string, public readonly code?: string) {
    super(message);
    this.name = 'AppError';
  }
}
