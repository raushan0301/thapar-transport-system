import React, { Suspense, lazy } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NotificationProvider } from './context/NotificationContext';
import AppRoutes from './routes/AppRoutes';
import ScrollToTop from './components/common/ScrollToTop';
import PendingConfirmation from './components/requests/PendingConfirmation';
import loadPart from './utils/loadPart';

// Driver-only parts (GPS sharing, app updates) are downloaded only for drivers and
// inside the Android app, so everyone else's first load stays small.
const DriverLocationSharing = lazy(() => loadPart(() => import('./components/driver/DriverLocationSharing')));
const AppUpdateNotice = lazy(() => loadPart(() => import('./components/driver/AppUpdateNotice')));
const inDriverApp = Boolean(window.Capacitor?.isNativePlatform?.());

const DriverExtras = () => {
  const { profile } = useAuth();
  const isDriver = profile?.role === 'driver';
  if (!isDriver && !inDriverApp) return null;
  return (
    <Suspense fallback={null}>
      {/* Drivers on the website share their location during a trip's tracking window */}
      {isDriver && <DriverLocationSharing />}
      {/* Driver app: tells drivers when a newer APK is available */}
      {(inDriverApp || isDriver) && <AppUpdateNotice />}
    </Suspense>
  );
};

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <NotificationProvider>
          <ScrollToTop />
          <AppRoutes />
          <PendingConfirmation />
          <DriverExtras />
          <Toaster
            position="top-right"
            toastOptions={{
              duration: 3000,
              style: {
                background: '#363636',
                color: '#fff',
              },
              success: {
                duration: 3000,
                iconTheme: {
                  primary: '#10b981',
                  secondary: '#fff',
                },
              },
              error: {
                duration: 4000,
                iconTheme: {
                  primary: '#ef4444',
                  secondary: '#fff',
                },
              },
            }}
          />
        </NotificationProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;