import { lazy, Suspense, type ReactNode } from 'react';
import { Center, Loader } from '@mantine/core';
import { Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { useAppSelector } from './store/index.ts';
import { AppLayout } from './components/AppLayout.tsx';
import { RequirePermission } from './components/RequirePermission.tsx';
import { ALL_NAV_ITEMS } from './lib/nav.tsx';
import { ForgotPasswordPage, LoginPage, LogoutPage, SignedOutPage, SignupPage } from './pages/LoginPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { AuditPage } from './pages/AuditPage.tsx';
import { ComingSoonPage } from './pages/ComingSoonPage.tsx';
import { UsersPage } from './pages/UsersPage.tsx';
import { SitesPage } from './pages/SitesPage.tsx';
import { SitePage } from './pages/SitePage.tsx';
import { MastersPage } from './pages/MastersPage.tsx';
import { CompaniesPage } from './pages/CompaniesPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { EmployeesPage } from './pages/EmployeesPage.tsx';
import { RegisterPage } from './pages/RegisterPage.tsx';
import { EmployeePage } from './pages/EmployeePage.tsx';
import { ChangeRequestReviewPage } from './employees/ChangeRequest.tsx';
import { ApprovalsPage } from './pages/ApprovalsPage.tsx';
import { ReviewPage } from './pages/ReviewPage.tsx';
import { AccountPage, ChangePasswordPage } from './pages/AccountPage.tsx';
import { safeNext } from './auth/session.ts';

// the AWS SDK it needs is loaded only when a Super Admin opens it
const StoragePage = lazy(() => import('./pages/StoragePage.tsx'));

/** Screens that exist today; everything else in the nav renders its "planned" card. */
const PAGES: Record<string, ReactNode> = {
  '/': <DashboardPage />,
  '/audit': <AuditPage />,
  '/admin/users': <UsersPage />,
  '/admin/sites': <SitesPage />,
  '/admin/masters': <MastersPage />,
  '/admin/companies': <CompaniesPage />,
  '/admin/settings': <SettingsPage />,
  '/employees': <EmployeesPage />,
  '/employees/new': <RegisterPage />,
  '/approvals': <ApprovalsPage />,
  '/admin/storage': (
    <Suspense fallback={<Center h={200}><Loader /></Center>}>
      <StoragePage />
    </Suspense>
  ),
};

const FullLoader = () => (
  <Center mih="100dvh"><Loader /></Center>
);

/** Signed in → the admin panel. Signed out → /login, remembering the page asked for. */
function Protected() {
  const status = useAppSelector((s) => s.auth.status);
  const { pathname, search } = useLocation();
  if (status === 'booting') return <FullLoader />;
  if (status === 'signedOut') {
    const next = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return <Navigate to={`/login${next}`} replace />;
  }
  return <AppLayout />;
}

/** Sign-in screens: someone already signed in goes on to the dashboard (or ?next). */
function SignedOutOnly({ children }: { children: ReactNode }) {
  const status = useAppSelector((s) => s.auth.status);
  const [params] = useSearchParams();
  if (status === 'booting') return <FullLoader />;
  if (status === 'signedIn') return <Navigate to={safeNext(params.get('next'))} replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      {/* Authentication – the app's own pages, Cognito checks the password (pages/LoginPage.tsx) */}
      <Route path="/login" element={<SignedOutOnly><LoginPage /></SignedOutOnly>} />
      <Route path="/signup" element={<SignedOutOnly><SignupPage /></SignedOutOnly>} />
      <Route path="/signed-out" element={<SignedOutOnly><SignedOutPage /></SignedOutOnly>} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/logout" element={<LogoutPage />} />

      {/* Admin panel */}
      <Route element={<Protected />}>
        {ALL_NAV_ITEMS.map((i) => (
          <Route
            key={i.path}
            path={i.path}
            element={<RequirePermission permission={i.permission}>{PAGES[i.path] ?? <ComingSoonPage item={i} />}</RequirePermission>}
          />
        ))}
        <Route path="/admin/sites/:code" element={<RequirePermission permission="site.view"><SitePage /></RequirePermission>} />
        <Route path="/employees/:id" element={<RequirePermission permission="employee.view"><EmployeePage /></RequirePermission>} />
        <Route path="/employees/:id/edit" element={<RequirePermission permission="employee.edit"><RegisterPage /></RequirePermission>} />
        <Route path="/approvals/:id" element={<RequirePermission permission="kyc.approve"><ReviewPage /></RequirePermission>} />
        {/* old menu item (merged into Approvals, 05 Dec 2026) – bookmarks still work */}
        <Route path="/change-requests" element={<Navigate to="/approvals?tab=changes" replace />} />
        {/* Serial numbers became Companies (09 Dec 2026) – bookmarks still work */}
        <Route path="/admin/serial" element={<Navigate to="/admin/companies" replace />} />
        <Route path="/change-requests/:id" element={<RequirePermission permission={['employee.change.approve', 'employee.edit']}><ChangeRequestReviewPage /></RequirePermission>} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/account/password" element={<ChangePasswordPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
