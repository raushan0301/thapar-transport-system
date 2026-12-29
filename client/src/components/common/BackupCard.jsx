import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { DatabaseBackup, Download, FileSpreadsheet, History } from 'lucide-react';
import Button from './Button';
import PutBackDialog from './PutBackDialog';
import { send } from '../../services/tripService';
import { formatDateTime } from '../../utils/helpers';
import loadPart from '../../utils/loadPart';

const size = (bytes) => (bytes == null ? '' : bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
const DAY = 86400000;

/** The copies of the database our server makes every day (Admin only). */
const BackupCard = () => {
  const [state, setState] = useState({}); // { list, failed }
  const [busy, setBusy] = useState(null);
  const [puttingBack, setPuttingBack] = useState(false);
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
  const addressOf = async (name) => (await send('GET', `/backups/${name}/link`)).url;
  const download = (name) => run(name, async () => { window.location.assign(await addressOf(name)); });
  // As an Excel file, made here in the browser
  const read = async (file) => {
    const { saveReadable } = await loadPart(() => import('../../utils/readBackup'));
    toast.success(`Saved as ${await saveReadable(file)}`);
  };
  const readStored = (name) => run(`read ${name}`, async () => {
    const response = await fetch(await addressOf(name)).catch(() => null);
    if (!response?.ok) throw new Error('The backup could not be loaded. Please try again.');
    await read(await response.blob());
  });
  const readFile = (e) => {
    const [file] = e.target.files;
    e.target.value = ''; // so that the same file can be chosen again
    if (file) run('file', () => read(file));
  };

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
              <span className="font-medium text-gray-900">{formatDateTime(b.made_at)}</span>
              <span className="text-gray-500">{size(b.size)}</span>
              <button type="button" onClick={() => readStored(b.name)} disabled={!!busy} className="ml-auto inline-flex items-center gap-1.5 font-semibold text-green-700 hover:underline disabled:opacity-50">
                <FileSpreadsheet className="w-4 h-4" />{busy === `read ${b.name}` ? 'Reading…' : 'Excel'}
              </button>
              <button type="button" onClick={() => download(b.name)} disabled={!!busy} className="inline-flex items-center gap-1.5 font-semibold text-blue-600 hover:underline disabled:opacity-50">
                <Download className="w-4 h-4" />{busy === b.name ? 'Starting…' : 'Download'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 pt-4 border-t border-gray-100 flex flex-wrap items-center gap-3">
        <label className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border-2 border-gray-300 bg-white text-sm font-medium text-gray-700 ${busy ? 'opacity-50' : 'hover:bg-gray-50 cursor-pointer'}`}>
          <FileSpreadsheet className="w-4 h-4" />{busy === 'file' ? 'Reading…' : 'Read a downloaded file'}
          <input type="file" accept=".gz,.ndjson" onChange={readFile} disabled={!!busy} className="sr-only" />
        </label>
        <Button variant="secondary" size="sm" icon={History} onClick={() => setPuttingBack(true)} disabled={!list?.length || !!busy}>Put back lost data</Button>
      </div>
      <p className="mt-2 text-sm text-gray-600">Excel turns a backup into a file you can read, on this computer only.</p>
      {puttingBack && <PutBackDialog backups={list} onClose={() => { setPuttingBack(false); load(); }} />}
    </section>
  );
};

export default BackupCard;
