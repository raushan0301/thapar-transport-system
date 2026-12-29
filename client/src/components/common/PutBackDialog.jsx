import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import Button from './Button';
import { send } from '../../services/tripService';
import { formatDateTime } from '../../utils/helpers';
import { STATUS_LABELS } from '../../utils/constants';

const many = (n) => Number(n).toLocaleString('en-IN');
const STATUS = { planned: 'Planned', ...STATUS_LABELS };

/** One kind of missing record, with a box to tick. */
const Kind = ({ kind, ticked, onTick, disabled }) => {
  const parts = Object.entries(kind.along).map(([label, n]) => `${label.toLowerCase()} ${many(n)}`).join(', ');
  const names = kind.names.map((n) => (n.status ? `${n.name} (${STATUS[n.status] || n.status})` : n.name));
  return (
    <label className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer ${ticked ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}>
      <input type="checkbox" checked={ticked} onChange={onTick} disabled={disabled} className="mt-1 w-4 h-4" />
      <span className="min-w-0 text-sm">
        <span className="font-semibold text-gray-900">{kind.label}: {many(kind.count)}</span>
        <span className="block text-gray-600 break-words">{names.join(', ')}{kind.count > names.length ? ` and ${many(kind.count - names.length)} more` : ''}</span>
        {parts && <span className="block text-gray-500">Comes back together with: {parts}</span>}
        {kind.key === 'users' && <span className="block text-amber-800">They have no password then, so they can't sign in until they get a new one.</span>}
      </span>
    </label>
  );
};

/** For the Admin: compares a backup with the database and puts back what is ticked. */
const PutBackDialog = ({ backups, onClose }) => {
  const [name, setName] = useState(backups[0].name);
  const [found, setFound] = useState(null); // { made_at, kinds, blocked }
  const [ticked, setTicked] = useState([]);
  const [busy, setBusy] = useState(null); // 'look' or 'put'
  const [result, setResult] = useState(null);

  const look = async (which = name) => {
    setBusy('look');
    setFound(null);
    setTicked([]);
    try {
      setFound(await send('GET', `/backups/${which}/missing`));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };
  const choose = (e) => { setName(e.target.value); setFound(null); setTicked([]); setResult(null); };
  const tick = (key) => setTicked((now) => (now.includes(key) ? now.filter((k) => k !== key) : [...now, key]));

  const putBack = async () => {
    setBusy('put');
    try {
      const seen = Object.fromEntries(found.kinds.filter((k) => ticked.includes(k.key)).map((k) => [k.key, k.count]));
      const { message } = await send('POST', `/backups/${name}/put-back`, { seen });
      setResult(message);
      await look();
    } catch (err) {
      toast.error(err.message, { duration: 10000 });
      setBusy(null);
    }
  };

  const main = found?.kinds.filter((k) => k.main) || [];
  const parts = found?.kinds.filter((k) => !k.main) || [];
  const list = (kinds) => kinds.map((k) => <Kind key={k.key} kind={k} ticked={ticked.includes(k.key)} onTick={() => tick(k.key)} disabled={!!busy} />);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="put-back-title" className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[92vh] flex flex-col">
        <div className="p-5 border-b border-gray-200 flex items-start justify-between gap-3">
          <div>
            <h2 id="put-back-title" className="text-2xl font-bold text-gray-900">Put back lost data</h2>
            <p className="text-sm text-gray-600 mt-1">Adds what is in a backup but not in the system any more. What is there now is never changed or deleted.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy === 'put'} aria-label="Close" className="text-gray-400 hover:text-gray-600"><X className="w-6 h-6" /></button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex-1 min-w-[200px] text-sm font-medium text-gray-700">
              Backup
              <select value={name} onChange={choose} disabled={!!busy} className="mt-1 w-full border border-gray-300 rounded-lg px-3 py-2 bg-white text-gray-900">
                {backups.map((b) => <option key={b.name} value={b.name}>{formatDateTime(b.made_at)}</option>)}
              </select>
            </label>
            <Button variant="secondary" onClick={() => { setResult(null); look(); }} loading={busy === 'look'} disabled={!!busy}>See what is missing</Button>
          </div>
          <p className="text-sm text-gray-600">Choose the last backup from before the data was lost.</p>

          {result && <p className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900"><CheckCircle2 className="w-5 h-5 shrink-0" />{result}. It is noted in the Audit Logs.</p>}

          {found && !found.kinds.length && <p className="rounded-lg bg-gray-50 border border-gray-200 p-3 text-sm text-gray-700">Nothing{result ? ' else' : ''} is missing: everything in this backup is still in the system.</p>}

          {main.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-semibold text-gray-900">Missing records</h3>
              {list(main)}
            </div>
          )}
          {parts.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-semibold text-gray-900">Missing from records that are still there</h3>
              <p className="text-sm text-gray-600">Someone may have removed these on purpose, for example a wrong receipt.</p>
              {list(parts)}
            </div>
          )}
          {found?.blocked.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-semibold flex items-center gap-2"><AlertTriangle className="w-4 h-4" />These can't come back</p>
              <ul className="mt-1 space-y-0.5">{found.blocked.map((b, i) => <li key={i}>{b.name}: {b.why}</li>)}</ul>
            </div>
          )}
          {found?.kinds.length > 0 && <p className="text-sm text-gray-600">Everything you tick comes back exactly as it was on {formatDateTime(found.made_at)}. Either all of it is saved, or nothing.</p>}
        </div>

        <div className="p-5 border-t border-gray-200 flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose} disabled={busy === 'put'}>Close</Button>
          {found?.kinds.length > 0 && <Button variant="primary" onClick={putBack} loading={busy === 'put'} disabled={!ticked.length || !!busy}>{busy === 'put' ? 'Putting back…' : 'Put back what is ticked'}</Button>}
        </div>
      </div>
    </div>
  );
};

export default PutBackDialog;
