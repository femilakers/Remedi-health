import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from './AuthProvider';
import { LoadingState, EmptyState } from '@/components/ui';
import type { Capability } from '@/domain/permissions';

/** Requires a signed-in user. Users without an active facility are sent to onboarding. */
export function RequireAuth({ children, allowWithoutFacility = false }: { children: ReactNode; allowWithoutFacility?: boolean }) {
  const { loading, user, facility, role, recovering } = useAuth();
  const location = useLocation();
  if (loading) return <LoadingState label="Checking your session…" className="min-h-screen" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (recovering) return <Navigate to="/reset-password" replace />;
  const global = role === 'platform_admin' || role === 'clinical_reviewer';
  if (!facility && !global && !allowWithoutFacility) return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}

/** Hides a page from roles that lack the capability. The database enforces the same rule. */
export function RequireCapability({ capability, children }: { capability: Capability; children: ReactNode }) {
  const { can } = useAuth();
  if (!can(capability)) {
    return (
      <div className="card">
        <EmptyState
          icon={<ShieldAlert className="h-6 w-6" aria-hidden />}
          title="You don't have access to this page"
          description="Your role does not include this permission. Ask your facility administrator if you need access."
        />
      </div>
    );
  }
  return <>{children}</>;
}
