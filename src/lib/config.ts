// Accept common copy-paste variants such as ".../rest/v1/" and trailing slashes.
const url = ((import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '')
  .replace(/\/(rest|auth)\/v1\/?$/, '')
  .replace(/\/+$/, '');
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
const forecastApi = (import.meta.env.VITE_FORECAST_API_URL as string | undefined)?.trim() || '';

/**
 * 'supabase'  — connected to a configured Supabase project (real auth, RLS enforced by Postgres).
 * 'demo'      — Supabase is NOT configured; a browser-local store with fictional demonstration data
 *               and the same business rules is used. Nothing leaves the browser.
 */
export const DATA_MODE: 'supabase' | 'demo' = url && anonKey ? 'supabase' : 'demo';

export const config = {
  supabaseUrl: url,
  supabaseAnonKey: anonKey,
  forecastApiUrl: forecastApi.replace(/\/+$/, ''),
};

/** Defence in depth: detect a secret/service-role key placed in a browser variable. */
export function isSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  try {
    const payload = key.split('.')[1];
    if (!payload) return false;
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    return /"role"\s*:\s*"service_role"/.test(json);
  } catch {
    return false;
  }
}

export const CONFIG_ERROR: string | null =
  DATA_MODE === 'supabase' && isSecretKey(anonKey)
    ? 'VITE_SUPABASE_ANON_KEY contains a secret service-role key. Replace it with the public anon/publishable key and rotate the exposed secret.'
    : null;
