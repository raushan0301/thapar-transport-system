import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { DatabaseBackup, Download } from 'lucide-react';
import Button from './Button';
import { send } from '../../services/tripService';
import { formatDate, formatDateTime } from '../../utils/helpers';

const size = (bytes) => (bytes == null ? '' : bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
const DAY = 86400000;

/** The copies of the database our server makes every day (Admin only). */
const BackupCard = () => {
  const [state, setState] = useState({}); // { list, failed }
  const [busy, setBusy] = useState(null);
  const load = useCallback(() => send('GET', '/backups')
    .then((d) => setState({ list: d.backups, keep: d.keep_days }))
    .catch(() => setState((s) => ({ ...s, failed: true }))), []);
  useEffect(() => { load(); }, [load]);

  const run = async (name, work) => {
    setBusy(name);
    try { await work(); } catch (err) { toast.error(err.message); } finally { setBusy(null); }
  };
  const make = () => run('make', async () => {
    const d = await send('POST', '/backups');
    toast.success(d.message);
    setState((s) => ({ ...s, list: d.backups, failed: false }));
  });
  const download = (name) => run(name, async () => { window.location.assign((await send('GET', `/backups/${name}/link`)).url); });

  const { list, failed, keep } = state;
  const last = list?.[0];
  const late = list && (!last || Date.now() - new Date(last.made_at) > 2 * DAY);
  return (
    <section className="mt-8 bg-white rounded-2xl shadow-lg border border-gray-100 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="font-bold text-gray-900 flex items-center gap-2"><DatabaseBackup className="w-5 h-5 text-blue-600" />Daily backup</h2>
          <p className="text-sm text-gray-600 mt-1">
            A copy of all records is made by itself once a day and kept for {keep || 30} days. Download one now and then and keep it somewhere else, for example in Google Drive.
            It holds everybody's names and phone numbers, so share it with nobody.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={make} loading={busy === 'make'} disabled={!!busy}>Back up now</Button>
      </div>
      {failed && !list && <p className="mt-4 text-sm text-red-800">The backups could not be loaded. <button type="button" onClick={load} className="font-semibold underline">Try again</button></p>}
      {late && <p className="mt-4 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">{last ? `The last backup is from ${formatDateTime(last.made_at)}.` : 'There is no backup yet.'} Tap "Back up now".</p>}
      {list?.length > 0 && (
        <ul className="mt-4 divide-y divide-gray-100 max-h-64 overflow-y-auto">
          {list.map((b) => (
            <li key={b.name} className="py-2.5 flex items-center gap-4 text-sm">
              <span className="font-medium text-gray-900">{formatDate(b.day)}</span>
              <span className="text-gray-500">{size(b.size)}</span>
              <button type="button" onClick={() => download(b.name)} disabled={!!busy} className="ml-auto inline-flex items-center gap-1.5 font-semibold text-blue-600 hover:underline disabled:opacity-50">
                <Download className="w-4 h-4" />{busy === b.name ? 'Starting…' : 'Download'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default BackupCard;
