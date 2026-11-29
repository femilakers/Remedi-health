import { Component, lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '@/auth/AuthProvider';
import { RequireAuth, RequireCapability } from '@/auth/guards';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button, EmptyState, LoadingState, ToastProvider } from '@/components/ui';
import { LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage, OnboardingPage } from '@/features/auth/AuthPages';

const named = <T extends Record<string, unknown>>(loader: () => Promise<T>, key: keyof T) =>
  lazy(() => loader().then((m) => ({ default: m[key] as React.ComponentType })));

const DashboardPage = named(() => import('@/features/dashboard/DashboardPage'), 'DashboardPage');
const InventoryPage = named(() => import('@/features/inventory/InventoryPage'), 'InventoryPage');
const NewMedicinePage = named(() => import('@/features/inventory/MedicineForm'), 'NewMedicinePage');
const MedicineDetailPage = named(() => import('@/features/inventory/MedicineDetailPage'), 'MedicineDetailPage');
const ExpiryPage = named(() => import('@/features/expiry/ExpiryPage'), 'ExpiryPage');
const ForecastingPage = named(() => import('@/features/forecasting/ForecastingPage'), 'ForecastingPage');
const RedistributionPage = named(() => import('@/features/redistribution/RedistributionPage'), 'RedistributionPage');
const MaternalSafetyPage = named(() => import('@/features/maternal/MaternalSafetyPage'), 'MaternalSafetyPage');
const QualityPage = named(() => import('@/features/quality/QualityPage'), 'QualityPage');
const NotificationsPage = named(() => import('@/features/notifications/NotificationsPage'), 'NotificationsPage');
const ReportsPage = named(() => import('@/features/reports/ReportsPage'), 'ReportsPage');
const MyFacilityPage = named(() => import('@/features/admin/AdminPages'), 'MyFacilityPage');
const FacilitiesPage = named(() => import('@/features/admin/AdminPages'), 'FacilitiesPage');
const AuditPage = named(() => import('@/features/admin/AdminPages'), 'AuditPage');
const ProfilePage = named(() => import('@/features/admin/AdminPages'), 'ProfilePage');

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="card mx-auto mt-10 max-w-lg">
          <EmptyState title="Something went wrong on this page" description={this.state.error.message}
            action={<Button onClick={() => window.location.reload()}>Reload</Button>} />
        </div>
      );
    }
    return this.props.children;
  }
}

const page = (node: ReactNode) => (
  <ErrorBoundary>
    <Suspense fallback={<LoadingState />}>{node}</Suspense>
  </ErrorBoundary>
);

function NotFound() {
  return (
    <div className="card">
      <EmptyState title="Page not found" description="The page you requested does not exist." action={<Link to="/"><Button>Go to dashboard</Button></Link>} />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/onboarding" element={<RequireAuth allowWithoutFacility><OnboardingPage /></RequireAuth>} />
            <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
              <Route index element={page(<DashboardPage />)} />
              <Route path="inventory" element={page(<RequireCapability capability="inventory.view"><InventoryPage /></RequireCapability>)} />
              <Route path="inventory/new" element={page(<NewMedicinePage />)} />
              <Route path="inventory/:id" element={page(<RequireCapability capability="inventory.view"><MedicineDetailPage /></RequireCapability>)} />
              <Route path="expiry" element={page(<RequireCapability capability="inventory.view"><ExpiryPage /></RequireCapability>)} />
              <Route path="forecasting" element={page(<RequireCapability capability="inventory.view"><ForecastingPage /></RequireCapability>)} />
              <Route path="redistribution" element={page(<RequireCapability capability="inventory.view"><RedistributionPage /></RequireCapability>)} />
              <Route path="maternal-safety" element={page(<MaternalSafetyPage />)} />
              <Route path="quality" element={page(<QualityPage />)} />
              <Route path="notifications" element={page(<NotificationsPage />)} />
              <Route path="reports" element={page(<ReportsPage />)} />
              <Route path="facility" element={page(<RequireCapability capability="inventory.view"><MyFacilityPage /></RequireCapability>)} />
              <Route path="facilities" element={page(<RequireCapability capability="facility.verify"><FacilitiesPage /></RequireCapability>)} />
              <Route path="audit" element={page(<RequireCapability capability="audit.view"><AuditPage /></RequireCapability>)} />
              <Route path="profile" element={page(<ProfilePage />)} />
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
