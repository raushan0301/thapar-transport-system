import React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Smartphone } from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import SetupSteps from '../../components/driver/SetupSteps';
import useDeviceSetup from '../../utils/useDeviceSetup';

/** TTMS driver app: one-time phone setup so trips are tracked reliably in the background. */
const AppSetup = () => {
  const { native, status, missing } = useDeviceSetup();

  if (!native) {
    return (
      <DashboardLayout>
        <div className="max-w-xl mx-auto bg-white rounded-2xl border border-gray-200 p-6 text-center space-y-3">
          <Smartphone className="w-10 h-10 text-blue-600 mx-auto" />
          <h1 className="text-xl font-bold text-gray-900">App setup is for the TTMS driver app</h1>
          <p className="text-sm text-gray-600">Open this page inside the TTMS app on your Android phone.</p>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="max-w-xl mx-auto space-y-4">
        <h1 className="text-2xl font-bold text-gray-900">App Setup</h1>
        {!status && <p className="text-gray-600">Checking your phone…</p>}
        {status && missing.length > 0 && (
          <p className="text-lg text-gray-700">Tap each blue button. <b>{missing.length} left.</b></p>
        )}
        {status && missing.length === 0 && (
          <div className="p-5 rounded-2xl bg-green-600 text-white text-center space-y-3">
            <CheckCircle2 className="w-12 h-12 mx-auto" />
            <p className="text-xl font-bold">All done. You are ready to drive.</p>
            <Link to="/driver/assignments" className="block py-3 bg-white text-green-700 rounded-xl text-lg font-bold">See my trips</Link>
          </div>
        )}
        <SetupSteps status={status} missing={missing} />
        {status && (
          <p className="text-xs text-gray-400 pt-2">{status.manufacturer} {status.model} · Android {status.androidVersion} · TTMS {status.appVersion}</p>
        )}
      </div>
    </DashboardLayout>
  );
};

export default AppSetup;
