import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Building2, FlaskConical, KeyRound, LogIn, UserPlus, Users } from 'lucide-react';
import { auth, isDemoMode } from '@/data';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync } from '@/hooks/useAsync';
import { Alert, Button, Field, Input, Select, StatusBadge, Tabs, LoadingState } from '@/components/ui';
import { Brand } from '@/components/layout/Brand';
import { ROLE_LABELS } from '@/domain/permissions';
import { NIGERIAN_STATES } from '@/domain/constants';
import { facilityService } from '@/services/facilities';
import { errorMessage, humanize } from '@/lib/format';
import { CONFIG_ERROR } from '@/lib/config';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function AuthShell({ title, subtitle, children, wide }: { title: string; subtitle?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden bg-navy-900 p-10 text-white lg:flex lg:flex-col">
        <Brand dark />
        <div className="my-auto max-w-md">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight">Less medicine waste. Safer care for mothers.</h2>
          <p className="mt-4 text-navy-100/75">
            Batch-level inventory, expiry monitoring, demand forecasting and a verified redistribution network for
            hospitals and pharmacies — with maternal medication safety references and quality reporting built in.
          </p>
          <div className="mt-8 grid grid-cols-2 gap-3 text-sm">
            {['FEFO expiry control', 'Statistical demand forecasts', 'Verified facility network', 'NAFDAC-ready escalation'].map((t) => (
              <div key={t} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-navy-100/90">{t}</div>
            ))}
          </div>
        </div>
        <p className="text-xs text-navy-100/50">Aligned with UN SDG 3 (Good Health) and SDG 12 (Responsible Consumption and Production).</p>
      </div>
      <div className="flex items-start justify-center px-4 py-10 sm:items-center sm:px-8">
        <div className={wide ? 'w-full max-w-xl' : 'w-full max-w-md'}>
          <div className="mb-8 lg:hidden"><Brand /></div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-ink-2">{subtitle}</p>}
          {CONFIG_ERROR && <Alert tone="danger" className="mt-4">{CONFIG_ERROR}</Alert>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

function DemoAccounts() {
  const navigate = useNavigate();
  const { data, loading } = useAsync(() => auth.listDemoAccounts!(), []);
  const [busy, setBusy] = useState<string | null>(null);
  if (loading) return <LoadingState label="Loading demo accounts…" />;
  return (
    <div>
      <Alert tone="info" title="Demonstration mode" className="mb-4">
        Supabase is not configured, so there is no real authentication. Choose a fictional account to explore each role.
        Data stays in this browser.
      </Alert>
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-white">
        {(data ?? []).map((a) => (
          <li key={a.id}>
            <button
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-navy-50 disabled:opacity-60"
              disabled={!!busy}
              onClick={async () => {
                setBusy(a.id);
                await auth.signInAsDemo!(a.id);
                navigate('/');
              }}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-navy-50 text-navy-700"><Users className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink">{a.full_name}</span>
                <span className="block truncate text-xs text-ink-3">{ROLE_LABELS[a.role]}{a.facility_name ? ` · ${a.facility_name}` : ''}</span>
              </span>
              <LogIn className="h-4 w-4 text-ink-3" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-center text-sm text-ink-2">
        Want to try registration? <Link to="/register" className="font-medium text-teal-700 hover:underline">Create a demo account</Link>
      </p>
    </div>
  );
}

export function LoginPage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!loading && user) return <Navigate to={(location.state as { from?: string })?.from ?? '/'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!EMAIL.test(email)) return setError('Enter a valid email address.');
    if (!password) return setError('Enter your password.');
    setPending(true);
    try {
      await auth.signIn(email.trim(), password);
      navigate('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  if (isDemoMode) {
    return (
      <AuthShell title="Sign in" subtitle={<span className="inline-flex items-center gap-1"><FlaskConical className="h-4 w-4" /> Demonstration mode</span>}>
        <DemoAccounts />
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Sign in" subtitle="Access your facility's pharmaceutical intelligence workspace.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email" htmlFor="email" required>
          <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password" required>
          <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" className="w-full" loading={pending} icon={<LogIn className="h-4 w-4" />}>Sign in</Button>
        <div className="flex justify-between text-sm">
          <Link to="/forgot-password" className="text-teal-700 hover:underline">Forgot password?</Link>
          <Link to="/register" className="text-teal-700 hover:underline">Create an account</Link>
        </div>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (form.fullName.trim().length < 2) errs.fullName = 'Enter your full name.';
    if (!EMAIL.test(form.email)) errs.email = 'Enter a valid email address.';
    if (!isDemoMode) {
      if (form.password.length < 10) errs.password = 'Use at least 10 characters.';
      else if (!/[A-Za-z]/.test(form.password) || !/\d/.test(form.password)) errs.password = 'Include both letters and numbers.';
      if (form.confirm !== form.password) errs.confirm = 'Passwords do not match.';
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setPending(true);
    setError(null);
    try {
      const r = await auth.signUp(form.email.trim(), form.password, form.fullName.trim());
      if (r.needsEmailConfirmation) setDone(true);
      else navigate('/onboarding');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  if (done) {
    return (
      <AuthShell title="Check your email">
        <Alert tone="success" title="Confirm your email address">
          We sent a confirmation link to {form.email}. After confirming, sign in to register or join your facility.
        </Alert>
        <Link to="/login" className="mt-4 inline-block text-sm font-medium text-teal-700 hover:underline">Back to sign in</Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Create your account" subtitle="After signing up you can register a new facility or request to join an existing one.">
      {isDemoMode && <Alert tone="info" className="mb-4">Demonstration mode: accounts are stored in this browser only and no password is used.</Alert>}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name" htmlFor="fullName" error={errors.fullName} required>
          <Input id="fullName" autoComplete="name" value={form.fullName} onChange={set('fullName')} />
        </Field>
        <Field label="Work email" htmlFor="email" error={errors.email} required>
          <Input id="email" type="email" autoComplete="email" value={form.email} onChange={set('email')} />
        </Field>
        {!isDemoMode && (
          <>
            <Field label="Password" htmlFor="password" error={errors.password} hint="At least 10 characters with letters and numbers." required>
              <Input id="password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} />
            </Field>
            <Field label="Confirm password" htmlFor="confirm" error={errors.confirm} required>
              <Input id="confirm" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} />
            </Field>
          </>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <Button type="submit" className="w-full" loading={pending} icon={<UserPlus className="h-4 w-4" />}>Create account</Button>
        <p className="text-center text-sm text-ink-2">Already registered? <Link to="/login" className="font-medium text-teal-700 hover:underline">Sign in</Link></p>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!EMAIL.test(email)) return setError('Enter a valid email address.');
    setPending(true);
    setError(null);
    try {
      await auth.sendPasswordReset(email.trim());
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  return (
    <AuthShell title="Reset your password" subtitle="We will email you a secure link to choose a new password.">
      {sent ? (
        <Alert tone="success">If an account exists for {email}, a reset link is on its way.</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Email" htmlFor="email" required>
            <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" className="w-full" loading={pending} icon={<KeyRound className="h-4 w-4" />}>Send reset link</Button>
        </form>
      )}
      <Link to="/login" className="mt-4 inline-block text-sm font-medium text-teal-700 hover:underline">Back to sign in</Link>
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return setError('Use at least 10 characters with letters and numbers.');
    if (pw !== confirm) return setError('Passwords do not match.');
    setPending(true);
    try {
      await auth.updatePassword(pw);
      await signOut();
      navigate('/login');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  return (
    <AuthShell title="Choose a new password">
      {!user ? (
        <Alert tone="warning">This reset link is invalid or has expired. Request a new one from the sign-in page.</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="New password" htmlFor="pw" required><Input id="pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="Confirm new password" htmlFor="cpw" required><Input id="cpw" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" className="w-full" loading={pending}>Update password</Button>
        </form>
      )}
    </AuthShell>
  );
}

const FACILITY_TYPES = [
  { value: 'hospital', label: 'Hospital' }, { value: 'pharmacy', label: 'Pharmacy' },
  { value: 'primary_health_centre', label: 'Primary health centre' }, { value: 'clinic', label: 'Clinic' },
];

export function OnboardingPage() {
  const { user, profile, facility, memberships, refresh, signOut, role } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<'register' | 'join'>('register');
  const [f, setF] = useState({ name: '', facility_type: 'hospital', state: 'Lagos', lga: '', address: '', license_number: '', contact_email: '', contact_phone: '' });
  const [join, setJoin] = useState({ code: '', role: 'pharmacist' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!user) return <Navigate to="/login" replace />;
  if (facility || role === 'platform_admin') return <Navigate to="/" replace />;
  const pendingMembership = memberships.find((m) => m.status === 'pending');

  const run = async (fn: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    try {
      await fn();
      await refresh();
      navigate('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  };

  const submitRegister = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (f.name.trim().length < 3) errs.name = 'Enter the registered facility name.';
    if (!f.license_number.trim()) errs.license_number = 'A licence or registration number is needed for verification.';
    if (f.contact_email && !EMAIL.test(f.contact_email)) errs.contact_email = 'Enter a valid email.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    void run(() => facilityService.register({ ...f, facility_type: f.facility_type as never }));
  };

  const submitJoin = (e: FormEvent) => {
    e.preventDefault();
    if (!/^[A-Za-z0-9-]{4,24}$/.test(join.code.trim())) return setErrors({ code: 'Enter the facility code shared by your administrator.' });
    setErrors({});
    void run(() => facilityService.requestMembership(join.code.trim(), join.role as never));
  };

  return (
    <AuthShell title={`Welcome, ${profile?.full_name ?? ''}`} subtitle="Link your account to a healthcare facility to start working." wide>
      {pendingMembership ? (
        <div className="space-y-4">
          <Alert tone="info" title="Membership request pending">
            Your request to join as {humanize(pendingMembership.role)} is waiting for the facility administrator's approval.
          </Alert>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => refresh()}>Check again</Button>
            <Button variant="ghost" onClick={() => signOut()}>Sign out</Button>
          </div>
          <StatusBadge status="pending" />
        </div>
      ) : (
        <>
          <Tabs value={tab} onChange={setTab} tabs={[
            { value: 'register', label: <span className="flex items-center gap-1.5"><Building2 className="h-4 w-4" /> Register a facility</span> },
            { value: 'join', label: <span className="flex items-center gap-1.5"><Users className="h-4 w-4" /> Join a facility</span> },
          ]} />
          {tab === 'register' ? (
            <form onSubmit={submitRegister} className="grid gap-4 sm:grid-cols-2" noValidate>
              <Alert tone="info" className="sm:col-span-2">
                You become the facility administrator. A platform administrator verifies the facility before it can join the redistribution network.
              </Alert>
              <Field label="Facility name" htmlFor="fname" error={errors.name} required className="sm:col-span-2">
                <Input id="fname" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
              </Field>
              <Field label="Facility type" htmlFor="ftype" required>
                <Select id="ftype" value={f.facility_type} options={FACILITY_TYPES} onChange={(e) => setF({ ...f, facility_type: e.target.value })} />
              </Field>
              <Field label="State" htmlFor="fstate" required>
                <Select id="fstate" value={f.state} options={NIGERIAN_STATES} onChange={(e) => setF({ ...f, state: e.target.value })} />
              </Field>
              <Field label="LGA" htmlFor="flga"><Input id="flga" value={f.lga} onChange={(e) => setF({ ...f, lga: e.target.value })} /></Field>
              <Field label="Licence / registration no." htmlFor="flic" error={errors.license_number} required>
                <Input id="flic" value={f.license_number} onChange={(e) => setF({ ...f, license_number: e.target.value })} />
              </Field>
              <Field label="Address" htmlFor="faddr" className="sm:col-span-2"><Input id="faddr" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
              <Field label="Contact email" htmlFor="femail" error={errors.contact_email}><Input id="femail" type="email" value={f.contact_email} onChange={(e) => setF({ ...f, contact_email: e.target.value })} /></Field>
              <Field label="Contact phone" htmlFor="fphone"><Input id="fphone" type="tel" value={f.contact_phone} onChange={(e) => setF({ ...f, contact_phone: e.target.value })} /></Field>
              {error && <Alert tone="danger" className="sm:col-span-2">{error}</Alert>}
              <div className="sm:col-span-2"><Button type="submit" loading={pending}>Register facility</Button></div>
            </form>
          ) : (
            <form onSubmit={submitJoin} className="space-y-4" noValidate>
              <Field label="Facility code" htmlFor="code" error={errors.code} hint="Your facility administrator can find this on the My facility page (for example NG-DEMO01)." required>
                <Input id="code" value={join.code} onChange={(e) => setJoin({ ...join, code: e.target.value })} />
              </Field>
              <Field label="Requested role" htmlFor="role" required>
                <Select id="role" value={join.role} onChange={(e) => setJoin({ ...join, role: e.target.value })}
                  options={(['pharmacist', 'facility_staff', 'clinical_reviewer'] as const).map((r) => ({ value: r, label: ROLE_LABELS[r] }))} />
              </Field>
              {error && <Alert tone="danger">{error}</Alert>}
              <Button type="submit" loading={pending}>Request to join</Button>
            </form>
          )}
          <button onClick={() => signOut()} className="mt-6 text-sm text-ink-3 hover:text-ink">Sign out</button>
        </>
      )}
    </AuthShell>
  );
}
