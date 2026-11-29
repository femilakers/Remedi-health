import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { auth, store } from '@/data';
import type { AuthUser } from '@/data/store';
import type { AppRole, Facility, FacilityMembership, Profile } from '@/types/domain';
import { can as canDo, type Capability } from '@/domain/permissions';
import { notificationService } from '@/services/notifications';

interface AuthState {
  loading: boolean;
  user: AuthUser | null;
  profile: Profile | null;
  /** The user's facility, only when their membership is active. */
  facility: Facility | null;
  memberships: FacilityMembership[];
  role: AppRole | null;
  /** Password-recovery link was opened: show the reset form. */
  recovering: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  can: (c: Capability) => boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [facility, setFacility] = useState<Facility | null>(null);
  const [memberships, setMemberships] = useState<FacilityMembership[]>([]);
  const [recovering, setRecovering] = useState(false);

  const load = useCallback(async (u: AuthUser | null) => {
    setUser(u);
    if (!u) {
      setProfile(null);
      setFacility(null);
      setMemberships([]);
      setLoading(false);
      return;
    }
    try {
      const [p, ms] = await Promise.all([
        store.get('profiles', u.id),
        store.select('facility_memberships', { eq: { user_id: u.id } }),
      ]);
      setProfile(p);
      setMemberships(ms);
      const active = p?.facility_id ? ms.find((m) => m.facility_id === p.facility_id && m.status === 'active') : undefined;
      const f = active ? await store.get('facilities', active.facility_id) : null;
      setFacility(f);
      if (f) await notificationService.refreshAlerts(u.id).catch(() => 0);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    auth.getUser().then((u) => {
      if (alive) void load(u);
    });
    const off = auth.onChange((u, event) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      if (event === 'TOKEN_REFRESHED') return;
      setLoading(true);
      void load(u);
    });
    return () => {
      alive = false;
      off();
    };
  }, [load]);

  const value = useMemo<AuthState>(() => {
    const role = profile?.role ?? null;
    return {
      loading, user, profile, facility, memberships, role, recovering,
      refresh: () => load(user),
      signOut: async () => {
        setRecovering(false);
        await auth.signOut();
      },
      can: (c) => {
        if (!canDo(role, c)) return false;
        // Facility-scoped capabilities require an active facility membership.
        const global: Capability[] = ['reports.review', 'maternal.review', 'maternal.edit_references', 'facility.verify'];
        return global.includes(c) || role === 'platform_admin' ? true : !!facility;
      },
    };
  }, [loading, user, profile, facility, memberships, recovering, load]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
