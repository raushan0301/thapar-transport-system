import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';

// Chrome and Edge (Android, Windows, Mac) offer to install the site as an app.
// Shows an "Install app" button while that offer is available.
let savedPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  savedPrompt = e;
  window.dispatchEvent(new Event('ttms-install-ready'));
});

const InstallAppButton = ({ className = '' }) => {
  const [ready, setReady] = useState(!!savedPrompt);

  useEffect(() => {
    const onReady = () => setReady(true);
    const onInstalled = () => { savedPrompt = null; setReady(false); };
    window.addEventListener('ttms-install-ready', onReady);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('ttms-install-ready', onReady);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (!ready) return null;

  const install = async () => {
    if (!savedPrompt) return;
    savedPrompt.prompt();
    await savedPrompt.userChoice.catch(() => null);
    savedPrompt = null;
    setReady(false);
  };

  return (
    <button type="button" onClick={install} title="Install TTMS on this device"
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-sm font-semibold hover:bg-blue-100 ${className}`}>
      <Download className="w-4 h-4" /> <span className="hidden sm:inline">Install app</span>
    </button>
  );
};

export default InstallAppButton;
