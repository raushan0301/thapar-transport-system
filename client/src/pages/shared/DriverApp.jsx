import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft, Download, Smartphone, ShieldCheck, MapPin, BellRing, BatteryCharging, CheckCircle2, Apple, RefreshCw,
} from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Footer from '../../components/layout/Footer';
import Loader from '../../components/common/Loader';
import { useAuth } from '../../context/AuthContext';
import { fetchLatestApp, installedApp, mustReinstall, downloadApk, formatSize } from '../../services/driverAppInfo';

const isAndroid = /Android/i.test(navigator.userAgent);
const isIPhone = /iPhone|iPad|iPod/i.test(navigator.userAgent);

const INSTALL_STEPS = [
  { title: 'Download', text: 'Tap "Download for Android". If Chrome says the file might be harmful, tap "Download anyway". It is the official TTMS app.' },
  { title: 'Remove the old app', text: 'Only if this phone has TTMS version 1.0: hold its icon and tap Uninstall. Android can\'t install the new app over that version.' },
  { title: 'Open the file', text: 'Open "ttms-driver.apk" from the notification or the Downloads folder.' },
  { title: 'Allow the install', text: 'Android asks to allow installs from Chrome (or Files). Turn on "Allow from this source", then go back.' },
  { title: 'Install', text: 'Tap Install. If Google Play Protect warns about an unknown app, tap "More details" → "Install anyway".' },
  { title: 'Sign in', text: 'Open TTMS and sign in with your driver account (the same one as the website).' },
];

// From an app signed with the earlier key. The download comes first: uninstalling closes this page.
const REINSTALL_STEPS = [
  'Do this when you have no trip running.',
  'Tap "Download update" and wait until the download is finished.',
  'Uninstall this old TTMS app: hold its icon, then tap Uninstall.',
  'Open "ttms-driver.apk" in your Downloads folder and tap Install.',
  'Open TTMS, sign in and finish App Setup again.',
];

const SETUP = [
  { icon: MapPin, text: 'Location: "Allow all the time"' },
  { icon: BellRing, text: 'Notifications: allowed' },
  { icon: BatteryCharging, text: 'Battery: no restrictions (and Autostart on Xiaomi, Vivo, Oppo, Realme, OnePlus)' },
];

const DriverAppContent = () => {
  const [latest, setLatest] = useState(null);
  const [installed, setInstalled] = useState(null);
  const [error, setError] = useState(false);
  const pageUrl = `${window.location.origin}/driver-app`;

  useEffect(() => {
    fetchLatestApp().then(setLatest).catch(() => setError(true));
    installedApp().then(setInstalled);
  }, []);

  const updateAvailable = installed && latest && latest.versionCode > installed.versionCode;
  const reinstall = mustReinstall(installed, latest);

  return (
    <div className="max-w-4xl space-y-10">
      <header className="flex flex-col sm:flex-row sm:items-center gap-5">
        {/* Transparent logo on its own tile, so a browser's forced dark mode can't turn it into a white box */}
        <div className="w-20 h-20 shrink-0 rounded-2xl shadow-md border border-gray-100 bg-white">
          <img src="/icons/logo-mark.png" alt="" className="w-full h-full" />
        </div>
        <div>
          <h1 className="text-3xl font-bold text-gray-900">TTMS Driver App</h1>
          <p className="mt-2 text-gray-600 max-w-2xl">
            For TTMS drivers with Android phones. It shares your location during a trip, even with the
            phone locked, so the requester can see you coming. Only drivers need it; everyone else uses
            the website.
          </p>
        </div>
      </header>

      {installed && (
        <div className={`rounded-2xl p-5 border ${updateAvailable ? 'bg-amber-50 border-amber-200' : 'bg-green-50 border-green-200'}`}>
          <p className="font-bold text-gray-900 flex items-center gap-2">
            {updateAvailable ? <RefreshCw className="w-5 h-5 text-amber-600" /> : <CheckCircle2 className="w-5 h-5 text-green-600" />}
            {updateAvailable ? `Update available: version ${latest.versionName}` : `You have the latest version (${installed.versionName})`}
          </p>
          {updateAvailable && (
            <>
              <p className="text-sm text-gray-700 mt-1">{latest.notes}</p>
              {reinstall && (
                <div className="mt-3 text-sm text-gray-800">
                  <p className="font-bold">This time the old app must be uninstalled first (only once):</p>
                  <ol className="mt-1 list-decimal pl-5 space-y-1">
                    {REINSTALL_STEPS.map((step) => <li key={step}>{step}</li>)}
                  </ol>
                </div>
              )}
              <button type="button" onClick={() => downloadApk(latest)}
                className="mt-3 inline-flex items-center gap-2 px-5 py-2.5 bg-amber-600 text-white rounded-xl font-bold">
                <Download className="w-4 h-4" /> Download update
              </button>
              <p className="text-xs text-gray-500 mt-2">
                {reinstall ? 'It downloads in your browser.' : 'It opens in your browser. Install it over this app; you stay signed in.'}
              </p>
            </>
          )}
        </div>
      )}

      {!installed && (
        <section className="bg-white border border-gray-200 rounded-2xl shadow-sm p-6 sm:p-8 flex flex-col md:flex-row gap-8 items-start">
          <div className="flex-1 space-y-4">
            {error && <p className="text-red-600 font-medium">The app download isn't available right now. Please try again later.</p>}
            {!latest && !error && <Loader size="md" />}
            {latest && (
              <>
                <button type="button" onClick={() => downloadApk(latest)}
                  className="inline-flex items-center gap-3 px-6 py-4 bg-blue-900 hover:bg-blue-800 text-white rounded-2xl font-bold text-lg shadow-lg transition-colors">
                  <Download className="w-6 h-6" /> Download for Android
                </button>
                <p className="text-sm text-gray-600">
                  Version {latest.versionName} · {formatSize(latest.sizeBytes)} · Android {latest.minAndroid} or newer · Updated {latest.releasedAt}
                </p>
                <p className="text-sm text-gray-700">{latest.notes}</p>
              </>
            )}
            {isIPhone && (
              <div className="flex gap-3 p-4 bg-gray-50 rounded-xl text-sm text-gray-700">
                <Apple className="w-5 h-5 shrink-0" />
                <p>
                  There is no iPhone app yet. iPhone drivers use the website: sign in on Safari and keep the
                  TTMS page open with the screen on during the trip. Your location is shared while the page is open.
                </p>
              </div>
            )}
          </div>
          {!isAndroid && !isIPhone && (
            <div className="text-center shrink-0">
              <div className="p-3 bg-white border border-gray-200 rounded-2xl inline-block">
                <QRCodeSVG value={pageUrl} size={152} level="M" />
              </div>
              <p className="text-xs text-gray-500 mt-2 max-w-[170px]">Scan with the driver's phone camera to open this page there</p>
            </div>
          )}
        </section>
      )}

      {!installed && (
        <section>
          <h2 className="text-xl font-semibold text-gray-900 mb-4 flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-blue-600" /> How to install
          </h2>
          <ol className="bg-white border border-gray-200 rounded-2xl shadow-sm divide-y divide-gray-100">
            {INSTALL_STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-4 px-6 py-4">
                <span className="w-7 h-7 shrink-0 rounded-full bg-blue-100 text-blue-800 font-bold text-sm flex items-center justify-center">{i + 1}</span>
                <div>
                  <p className="font-medium text-gray-900">{step.title}</p>
                  <p className="text-gray-600 text-sm mt-0.5">{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-2 flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-blue-600" /> After installing: App Setup (once)
        </h2>
        <p className="text-gray-600 text-sm mb-4">
          Open <strong>App Setup</strong> in the TTMS menu and finish every step. Without these, the phone may stop
          sharing your location when it is locked.
        </p>
        <ul className="grid sm:grid-cols-3 gap-3">
          {SETUP.map(({ icon: Icon, text }) => (
            <li key={text} className="bg-white border border-gray-200 rounded-2xl p-4 text-sm text-gray-700 flex gap-3">
              <Icon className="w-5 h-5 text-blue-600 shrink-0" /> {text}
            </li>
          ))}
        </ul>
      </section>

      <section className="text-sm text-gray-600 space-y-2">
        <h2 className="text-xl font-semibold text-gray-900 mb-2">Good to know</h2>
        <p>• Location is shared only from 30 minutes before an assigned trip until you finish it. A notification shows whenever it is on.</p>
        <p>• You can take calls and use Google Maps during the trip. Keep a car charger connected on long trips.</p>
        <p>• When a new version is out, the app shows "Update available". Install it over the old one; you stay signed in.</p>
      </section>
    </div>
  );
};

// Open to everyone, so drivers can install before signing in
const DriverApp = () => {
  const { user, loading } = useAuth();

  useEffect(() => { window.scrollTo(0, 0); }, []);

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <Loader size="lg" />
      </div>
    );
  }

  if (user) {
    return (
      <DashboardLayout>
        <DriverAppContent />
      </DashboardLayout>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <nav className="bg-white border-b border-gray-200">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/">
            <img src="/images/ttms-logo.png" alt="TTMS home" className="h-10" />
          </Link>
          <Link to="/" className="inline-flex items-center gap-2 font-medium text-gray-700 hover:text-blue-600 transition-colors">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            Back to home
          </Link>
        </div>
      </nav>
      <main className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <DriverAppContent />
      </main>
      <Footer />
    </div>
  );
};

export default DriverApp;
