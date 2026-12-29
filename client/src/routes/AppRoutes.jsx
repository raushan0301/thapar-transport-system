import React, { useState, useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PrivateRoute from './PrivateRoute';
import RoleRoute from './RoleRoute';
import { ROLES } from '../utils/constants';
import lazyPage from '../utils/lazyPage';
import { getCachedRole } from '../utils/profileCache';
import Loader from '../components/common/Loader';

// The two pages a signed-out visitor lands on ship with the app. Every other page is
// downloaded when needed, so opening the site doesn't load all of them.
import Login from '../pages/auth/Login';
import LandingPage from '../pages/LandingPage';

// Auth Pages
const Register = lazyPage(() => import('../pages/auth/Register'));
const ForgotPassword = lazyPage(() => import('../pages/auth/ForgotPassword'));
const SetNewPassword = lazyPage(() => import('../components/auth/SetNewPassword'));

// Shared Pages
const NotFound = lazyPage(() => import('../pages/shared/NotFound'));
const Unauthorized = lazyPage(() => import('../pages/shared/Unauthorized'));
const Profile = lazyPage(() => import('../pages/shared/Profile'));
const Developer = lazyPage(() => import('../pages/shared/Developer'));
const DriverApp = lazyPage(() => import('../pages/shared/DriverApp'));

// User Pages
const UserDashboard = lazyPage(() => import('../pages/user/UserDashboard'));
const NewRequest = lazyPage(() => import('../pages/user/NewRequest'));
const MyRequests = lazyPage(() => import('../pages/user/MyRequests'));
const RequestDetails = lazyPage(() => import('../pages/user/RequestDetails'));
const EditRequest = lazyPage(() => import('../pages/user/EditRequest'));

// Head Pages
const HeadDashboard = lazyPage(() => import('../pages/head/HeadDashboard'));
const HeadPendingApprovals = lazyPage(() => import('../pages/head/PendingApprovals'));
const HeadApprovalHistory = lazyPage(() => import('../pages/head/ApprovalHistory'));
// Admin Pages
const AdminDashboard = lazyPage(() => import('../pages/admin/AdminDashboard'));
const VehicleAssignment = lazyPage(() => import('../pages/admin/VehicleAssignment'));
const LiveFleet = lazyPage(() => import('../pages/admin/LiveFleet'));
const VehicleManagement = lazyPage(() => import('../pages/admin/VehicleManagement'));
const UserManagement = lazyPage(() => import('../pages/admin/UserManagement'));
const RateSettings = lazyPage(() => import('../pages/admin/RateSettings'));
const ExportData = lazyPage(() => import('../pages/admin/ExportData'));
const FindNumber = lazyPage(() => import('../pages/admin/FindNumber'));
const AuditLogs = lazyPage(() => import('../pages/admin/AuditLogs'));
const Departments = lazyPage(() => import('../pages/admin/Departments'));

// Driver Pages
const DriverDashboard = lazyPage(() => import('../pages/driver/DriverDashboard'));
const DriverAppSetup = lazyPage(() => import('../pages/driver/AppSetup'));
const MyAssignments = lazyPage(() => import('../pages/driver/MyAssignments'));

// Registrar Pages
const RegistrarDashboard = lazyPage(() => import('../pages/registrar/RegistrarDashboard'));
const RegistrarPendingApprovals = lazyPage(() => import('../pages/registrar/PendingApprovals'));
const RegistrarApprovalHistory = lazyPage(() => import('../pages/registrar/ApprovalHistory'));

const requestPages = [NewRequest, MyRequests, RequestDetails];
const PAGES_BY_ROLE = {
  [ROLES.USER]: [UserDashboard, ...requestPages],
  [ROLES.HEAD]: [HeadDashboard, HeadPendingApprovals, HeadApprovalHistory, ...requestPages],
  [ROLES.ADMIN]: [AdminDashboard, VehicleAssignment, UserManagement, ...requestPages],
  [ROLES.REGISTRAR]: [RegistrarDashboard, RegistrarPendingApprovals, RegistrarApprovalHistory, ...requestPages],
  [ROLES.DRIVER]: [DriverDashboard, MyAssignments, Profile],
};

// For a returning user, start downloading the first screen right away instead of
// waiting for the session check to finish.
const startRole = getCachedRole();
if (startRole) {
  const path = window.location.pathname;
  if (path === '/' || path === '/dashboard') PAGES_BY_ROLE[startRole]?.[0].preload();
  else if (path.startsWith('/request/')) RequestDetails.preload();
}

// Dashboard Router - Shows correct dashboard based on user role
const DashboardRouter = () => {
  const { profile, loading, refreshProfile } = useAuth();
  const [showRetry, setShowRetry] = useState(false);

  // If auth has finished loading and profile still hasn't arrived after a short
  // grace period, stop spinning forever and offer a retry instead.
  useEffect(() => {
    if (loading || profile) {
      setShowRetry(false);
      return;
    }
    const timer = setTimeout(() => setShowRetry(true), 1500);
    return () => clearTimeout(timer);
  }, [loading, profile]);

  if (loading || (!profile && !showRetry)) {
    return (
      <div className="flex justify-center items-center h-64">
        <Loader size="lg" />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-4">
        <p className="text-gray-600">We couldn't load your profile.</p>
        <button
          onClick={refreshProfile}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
        >
          Retry
        </button>
      </div>
    );
  }

  // Route to appropriate dashboard based on role
  switch (profile.role) {
    case ROLES.HEAD:
      return <HeadDashboard />;
    case ROLES.ADMIN:
      return <AdminDashboard />;
    case ROLES.REGISTRAR:
      return <RegistrarDashboard />;
    case ROLES.DRIVER:
      return <DriverDashboard />;
    case ROLES.USER:
    default:
      return <UserDashboard />;
  }
};

const AppRoutes = () => {
  const { user, profile, loading, settingPassword } = useAuth();
  const { pathname } = useLocation();
  const role = profile?.role;

  // While someone is signing in, fetch the dashboards (about 30 KB) so theirs is ready
  const signedOut = !loading && !user;
  useEffect(() => {
    if (!signedOut) return;
    const timer = setTimeout(() => {
      Object.values(PAGES_BY_ROLE).forEach(([dashboard]) => dashboard.preload());
    }, 1000);
    return () => clearTimeout(timer);
  }, [signedOut]);

  // Once the first screen is up, fetch the pages this role is likely to open next,
  // so moving between them is instant.
  useEffect(() => {
    if (!role) return;
    const timer = setTimeout(() => {
      (PAGES_BY_ROLE[role] || []).forEach((page) => page.preload());
    }, 1500);
    return () => clearTimeout(timer);
  }, [role]);

  // By the link of the "Forgot password" email: first a new password, whatever page was asked for
  if (user && settingPassword && pathname !== '/developer') return <SetNewPassword />;

  return (
    <Routes>
      {/* Landing Page */}
      <Route
        path="/"
        element={user ? <Navigate to="/dashboard" replace /> : <LandingPage />}
      />

      {/* Public Routes */}
      <Route
        path="/login"
        element={user ? <Navigate to="/dashboard" replace /> : <Login />}
      />
      <Route
        path="/register"
        element={user ? <Navigate to="/dashboard" replace /> : <Register />}
      />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/developer" element={<Developer />} />
      <Route path="/about" element={<Navigate to="/developer" replace />} />
      {/* Driver app download: public, so drivers can install before signing in */}
      <Route path="/driver-app" element={<DriverApp />} />

      {/* Protected Profile */}
      <Route
        path="/profile"
        element={
          <PrivateRoute>
            <Profile />
          </PrivateRoute>
        }
      />

      {/* Dashboard - Role Based */}
      <Route
        path="/dashboard"
        element={
          <PrivateRoute>
            <DashboardRouter />
          </PrivateRoute>
        }
      />

      {/* User Routes */}
      <Route
        path="/new-request"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.USER, ROLES.HEAD, ROLES.ADMIN, ROLES.REGISTRAR]}>
              <NewRequest />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/my-requests"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.USER, ROLES.HEAD, ROLES.ADMIN, ROLES.REGISTRAR]}>
              <MyRequests />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/request/:id"
        element={
          <PrivateRoute>
            <RequestDetails />
          </PrivateRoute>
        }
      />
      <Route
        path="/edit-request/:id"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.USER, ROLES.HEAD, ROLES.ADMIN, ROLES.REGISTRAR]}>
              <EditRequest />
            </RoleRoute>
          </PrivateRoute>
        }
      />

      {/* Head Routes */}
      <Route
        path="/head/pending"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.HEAD]}>
              <HeadPendingApprovals />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/head/history"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.HEAD]}>
              <HeadApprovalHistory />
            </RoleRoute>
          </PrivateRoute>
        }
      />

      {/* Admin Routes */}
      <Route
        path="/admin/pending"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              {/* The admin review step was removed; old links land on vehicle assignment */}
              <Navigate to="/admin/vehicle-assignment" replace />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/admin/vehicle-assignment"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              <VehicleAssignment />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/admin/live-fleet"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              <LiveFleet />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/admin/travel-completion"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              {/* That page was removed; reported problems are settled on the dashboard */}
              <Navigate to="/dashboard" replace />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/admin/vehicles"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              <VehicleManagement />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route path="/admin/heads" element={<Navigate to="/admin/departments" replace />} />
      <Route
        path="/admin/departments"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              <Departments />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/admin/users"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              <UserManagement />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/admin/rates"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              <RateSettings />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/admin/export"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              <ExportData />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/admin/find"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              <FindNumber />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/admin/audit"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.ADMIN]}>
              <AuditLogs />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route path="/admin/drivers" element={<Navigate to="/admin/users" replace />} />

      {/* Driver Routes */}
      <Route
        path="/driver/assignments"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.DRIVER]}>
              <MyAssignments />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      {/* Alias for old/misspelled paths */}
      <Route path="/driver/trip" element={<Navigate to="/driver/assignments" replace />} />
      <Route path="/driver/assignment" element={<Navigate to="/driver/assignments" replace />} />
      
      <Route path="/driver/profile" element={<Navigate to="/profile" replace />} />
      <Route
        path="/driver/app-setup"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.DRIVER]}>
              <DriverAppSetup />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/registrar/pending"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.REGISTRAR]}>
              <RegistrarPendingApprovals />
            </RoleRoute>
          </PrivateRoute>
        }
      />
      <Route
        path="/registrar/history"
        element={
          <PrivateRoute>
            <RoleRoute allowedRoles={[ROLES.REGISTRAR]}>
              <RegistrarApprovalHistory />
            </RoleRoute>
          </PrivateRoute>
        }
      />

      {/* Error Routes */}
      <Route path="/unauthorized" element={<Unauthorized />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};

export default AppRoutes;