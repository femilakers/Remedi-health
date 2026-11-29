import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Pill, CalendarClock, LineChart, Repeat2, HeartPulse, ShieldAlert, Bell, BarChart3, Building2,
  ScrollText, Menu, X, LogOut, UserRound, Landmark, FlaskConical, RotateCcw,
} from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { isDemoMode, resetDemoData, demoPersistence } from '@/data';
import { notificationService } from '@/services/notifications';
import type { Capability } from '@/domain/permissions';
import { ROLE_LABELS } from '@/domain/permissions';
import { cn } from '@/lib/format';
import { Brand } from './Brand';
import { ConfirmDialog, VerificationBadge } from '@/components/ui';

interface NavItem { to: string; label: string; icon: ReactNode; cap?: Capability; mobile?: boolean; end?: boolean }

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Overview',
    items: [{ to: '/', label: 'Dashboard', icon: <LayoutDashboard className="h-4 w-4" />, mobile: true, end: true }],
  },
  {
    section: 'Pharmaceutical intelligence',
    items: [
      { to: '/inventory', label: 'Inventory', icon: <Pill className="h-4 w-4" />, cap: 'inventory.view', mobile: true },
      { to: '/expiry', label: 'Expiry monitoring', icon: <CalendarClock className="h-4 w-4" />, cap: 'inventory.view', mobile: true },
      { to: '/forecasting', label: 'Demand forecasting', icon: <LineChart className="h-4 w-4" />, cap: 'inventory.view' },
      { to: '/redistribution', label: 'Redistribution', icon: <Repeat2 className="h-4 w-4" />, cap: 'inventory.view', mobile: true },
    ],
  },
  {
    section: 'Safety',
    items: [
      { to: '/maternal-safety', label: 'Maternal safety', icon: <HeartPulse className="h-4 w-4" /> },
      { to: '/quality', label: 'Quality & ADR', icon: <ShieldAlert className="h-4 w-4" /> },
    ],
  },
  {
    section: 'Insights',
    items: [
      { to: '/reports', label: 'Reports & analytics', icon: <BarChart3 className="h-4 w-4" /> },
      { to: '/notifications', label: 'Notifications', icon: <Bell className="h-4 w-4" /> },
    ],
  },
  {
    section: 'Administration',
    items: [
      { to: '/facility', label: 'My facility', icon: <Building2 className="h-4 w-4" />, cap: 'inventory.view' },
      { to: '/facilities', label: 'Facility verification', icon: <Landmark className="h-4 w-4" />, cap: 'facility.verify' },
      { to: '/audit', label: 'Audit log', icon: <ScrollText className="h-4 w-4" />, cap: 'audit.view' },
    ],
  },
];

function useUnreadCount() {
  const { user } = useAuth();
  const location = useLocation();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    notificationService.list(200).then((n) => alive && setCount(n.filter((x) => !x.read_at).length)).catch(() => undefined);
    return () => { alive = false; };
  }, [user, location.pathname]);
  return count;
}

export function AppLayout() {
  const { profile, facility, role, signOut, can } = useAuth();
  const [drawer, setDrawer] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const unread = useUnreadCount();

  useEffect(() => setDrawer(false), [location.pathname]);

  const visible = NAV.map((s) => ({ ...s, items: s.items.filter((i) => !i.cap || can(i.cap)) })).filter((s) => s.items.length);
  const mobileItems = visible.flatMap((s) => s.items).filter((i) => i.mobile).slice(0, 4);

  const navList = (
    <nav aria-label="Main" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {visible.map((s) => (
        <div key={s.section}>
          <p className="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-navy-100/50 uppercase">{s.section}</p>
          <ul className="space-y-0.5">
            {s.items.map((i) => (
              <li key={i.to}>
                <NavLink to={i.to} end={i.end}
                  className={({ isActive }) => cn('flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors',
                    isActive ? 'bg-white/10 font-medium text-white' : 'text-navy-100/75 hover:bg-white/5 hover:text-white')}>
                  {({ isActive }) => (<>
                    <span className={cn(isActive ? 'text-teal-500' : '')}>{i.icon}</span>
                    <span className="flex-1">{i.label}</span>
                    {i.to === '/notifications' && unread > 0 && (
                      <span className="rounded-full bg-teal-500 px-1.5 text-[11px] font-semibold text-navy-950">{unread > 99 ? '99+' : unread}</span>
                    )}
                  </>)}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );

  const userBlock = (
    <div className="border-t border-white/10 p-3">
      <Link to="/profile" className="flex items-center gap-2.5 rounded-lg p-2 hover:bg-white/5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-600/20 text-teal-500"><UserRound className="h-4 w-4" /></span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-white">{profile?.full_name}</span>
          <span className="block truncate text-xs text-navy-100/60">{role ? ROLE_LABELS[role] : ''}</span>
        </span>
      </Link>
      <button onClick={() => signOut().then(() => navigate('/login'))}
        className="mt-1 flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-sm text-navy-100/75 hover:bg-white/5 hover:text-white">
        <LogOut className="h-4 w-4" /> Sign out
      </button>
    </div>
  );

  return (
    <div className="min-h-screen lg:pl-64">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-navy-900 lg:flex">
        <div className="px-5 pt-5 pb-2"><Brand dark /></div>
        {navList}
        {userBlock}
      </aside>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-navy-950/60" onClick={() => setDrawer(false)} aria-hidden />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-navy-900">
            <div className="flex items-center justify-between px-5 pt-5 pb-2">
              <Brand dark />
              <button onClick={() => setDrawer(false)} className="rounded p-1 text-navy-100 hover:bg-white/10" aria-label="Close menu"><X className="h-5 w-5" /></button>
            </div>
            {navList}
            {userBlock}
          </aside>
        </div>
      )}

      {/* Top bar */}
      <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
        <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
          <button className="rounded-md p-1.5 text-ink-2 hover:bg-navy-50 lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <div className="lg:hidden"><Brand compact /></div>
          <div className="hidden min-w-0 items-center gap-2 lg:flex">
            {facility ? (
              <>
                <Building2 className="h-4 w-4 text-ink-3" aria-hidden />
                <span className="truncate text-sm font-medium text-ink">{facility.name}</span>
                <VerificationBadge status={facility.verification_status} />
              </>
            ) : (
              <span className="text-sm text-ink-3">{role === 'platform_admin' ? 'Platform administration' : 'No facility linked'}</span>
            )}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Link to="/notifications" className="relative rounded-md p-2 text-ink-2 hover:bg-navy-50" aria-label={`Notifications, ${unread} unread`}>
              <Bell className="h-5 w-5" />
              {unread > 0 && <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-red-500" />}
            </Link>
          </div>
        </div>
        {isDemoMode && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-violet-200 bg-violet-50 px-4 py-1.5 text-xs text-violet-900 sm:px-6">
            <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              <strong>Demonstration mode.</strong> Supabase is not configured; fictional data is stored only in this browser.
              {!demoPersistence() && ' Browser storage is unavailable, so changes will be lost on reload.'}
            </span>
            <button onClick={() => setConfirmReset(true)} className="inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline">
              <RotateCcw className="h-3 w-3" aria-hidden /> Reset demo data
            </button>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[1400px] px-4 pt-5 pb-24 sm:px-6 lg:pb-10">
        <Outlet />
      </main>

      {/* Mobile bottom navigation */}
      <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        {mobileItems.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end}
            className={({ isActive }) => cn('flex flex-col items-center gap-0.5 py-2 text-[11px]', isActive ? 'text-teal-700' : 'text-ink-3')}>
            {i.icon}
            <span className="max-w-full truncate px-1">{i.label.split(' ')[0]}</span>
          </NavLink>
        ))}
        <button onClick={() => setDrawer(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] text-ink-3">
          <Menu className="h-4 w-4" />
          More
        </button>
      </nav>

      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={() => { resetDemoData(); window.location.assign('/'); }}
        title="Reset demonstration data?"
        message="All changes you made in demonstration mode will be replaced with a fresh copy of the fictional sample data."
        confirmLabel="Reset data"
        danger
      />
    </div>
  );
}
