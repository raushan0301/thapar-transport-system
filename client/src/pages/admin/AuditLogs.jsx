import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Clock, Download, Filter, GitCommitHorizontal,
  Info, LayoutList, List, MapPin, Printer, RefreshCcw, Search, Settings, Timer, Truck, XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Loader from '../../components/common/Loader';
import { StatusBadge } from '../../components/common/Badge';
import { EVENT_TYPES, loadAudit } from '../../utils/auditEvents';
import { printTable, saveExcel } from '../../utils/exportFile';

const IST = { timeZone: 'Asia/Kolkata' };
const clock = (at) => new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, ...IST });
const dateTime = (at) => `${new Date(at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', ...IST })}, ${clock(at)}`;

const COLOURS = {
  blue: 'bg-blue-100 text-blue-800', green: 'bg-green-100 text-green-800', red: 'bg-red-100 text-red-800', teal: 'bg-teal-100 text-teal-800',
  amber: 'bg-amber-100 text-amber-900', indigo: 'bg-indigo-100 text-indigo-800', purple: 'bg-purple-100 text-purple-800', gray: 'bg-gray-200 text-gray-800',
};
const nameOf = (type) => EVENT_TYPES[type]?.[0] || type.replace(/_/g, ' ');
const EventBadge = ({ type }) => (
  <span className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${COLOURS[EVENT_TYPES[type]?.[1]] || COLOURS.gray}`}>{nameOf(type)}</span>
);
const Took = ({ event }) => (event.took ? (
  <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap" title="Time since the step before">
    <Timer className="w-3 h-3" />{event.took}
  </span>
) : null);
const By = ({ event }) => <><strong>{event.actor || '—'}</strong><span className="capitalize text-gray-500 text-xs"> ({event.role})</span></>;

const VIEWS = {
  grouped: { label: 'Grouped', icon: LayoutList, about: 'One card for each request, with where it stands now. Open it to follow the request step by step, from the first submission to the end.' },
  timeline: { label: 'Timeline', icon: GitCommitHorizontal, about: 'Everything that happened, the newest first.' },
  table: { label: 'Table', icon: List, about: 'The same events as a table, to compare many of them. Excel and Print give this table.' },
};
const PERIODS = [['all', 'All time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 365 days']];
const STEP = 50; // cards or rows added to the page at a time; Excel and Print always have all of them

const COLUMNS = [
  { label: 'Date', value: (e) => e.at, type: 'date', print: 8 },
  { label: 'Time (IST)', value: (e) => clock(e.at), width: 13, print: 8 },
  { label: 'Event', value: (e) => nameOf(e.type), width: 22, print: 11 },
  { label: 'Request #', value: (e) => e.request?.request_number, width: 15, print: 9 },
  { label: 'Trip #', value: (e) => e.tripNumber, width: 15 },
  { label: 'Requester', value: (e) => e.request?.user?.full_name, width: 20, print: 10 },
  { label: 'Department', value: (e) => e.request?.user?.department, width: 13 },
  { label: 'Destination', value: (e) => e.request?.place_of_visit, width: 30, print: 13 },
  { label: 'Done By', value: (e) => e.actor, width: 20, print: 11 },
  { label: 'Role', value: (e) => e.role, width: 11 },
  { label: 'Detail', value: (e) => e.detail, width: 70, print: 30 },
  { label: 'Time Taken', value: (e) => e.took, width: 12 },
];

const field = 'w-full pl-9 pr-4 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-blue-400 focus:outline-none';

const AuditLogs = () => {
  const [audit, setAudit] = useState(null); // { requests, events }
  const [progress, setProgress] = useState(null);
  const [failed, setFailed] = useState(null);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const [period, setPeriod] = useState('all');
  const [view, setView] = useState('grouped');
  const [about, setAbout] = useState(false);
  const [open, setOpen] = useState(new Set());
  const [shown, setShown] = useState(STEP);
  const [saving, setSaving] = useState(false);
  const turn = useRef(0);

  const load = useCallback(async () => {
    turn.current += 1;
    const mine = turn.current;
    setFailed(null);
    setProgress({ done: 0, total: 0 });
    try {
      const fresh = await loadAudit((done, total) => { if (mine === turn.current) setProgress({ done, total }); });
      if (mine === turn.current) setAudit(fresh);
    } catch (err) {
      if (mine === turn.current) setFailed(err.message || 'Please try again');
    } finally {
      if (mine === turn.current) setProgress(null);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setShown(STEP); }, [search, type, period, view]);

  const events = useMemo(() => audit?.events || [], [audit]);
  const found = useMemo(() => {
    const words = search.trim().toLowerCase();
    const since = period === 'all' ? 0 : Date.now() - Number(period) * 86400000;
    return events.filter((e) => (type === 'all' || e.type === type) && (!since || new Date(e.at) >= since) && (!words || e.text.includes(words)));
  }, [events, search, type, period]);
  // Newest request first; inside a request, the steps in the order they happened
  const groups = useMemo(() => {
    const byRequest = new Map();
    found.forEach((e) => {
      const key = e.requestId || 'settings';
      if (!byRequest.has(key)) byRequest.set(key, { key, request: e.request, events: [] });
      byRequest.get(key).events.push(e);
    });
    byRequest.forEach((g) => g.events.reverse());
    return [...byRequest.values()];
  }, [found]);
  const stats = useMemo(() => ({
    approvals: events.filter((e) => e.type.endsWith('_approved')).length,
    rejections: events.filter((e) => e.type.endsWith('_rejected')).length,
    completed: (audit?.requests || []).filter((r) => r.current_status === 'completed').length,
  }), [events, audit]);

  const number = (n) => n.toLocaleString('en-IN');
  const note = [type !== 'all' && nameOf(type), period !== 'all' && PERIODS.find(([id]) => id === period)[1], search.trim() && `"${search.trim()}"`].filter(Boolean).join(', ');

  const excel = async () => {
    setSaving(true);
    try {
      const file = await saveExcel('Audit_Log', COLUMNS, found);
      toast.success(`Saved ${number(found.length)} events in ${file}`);
    } catch (err) {
      toast.error(`The Excel file could not be made: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };
  const print = () => printTable({
    title: 'Audit Log', note, columns: COLUMNS, rows: found,
    summary: [[number(found.length), 'Events'], [number(found.filter((e) => e.type.endsWith('_approved')).length), 'Approvals'],
      [number(found.filter((e) => e.type.endsWith('_rejected')).length), 'Rejections'], [number(new Set(found.map((e) => e.requestId).filter(Boolean)).size), 'Requests']],
  });
  const toggle = (key) => setOpen((now) => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; });

  const items = view === 'grouped' ? groups : found;
  const cards = [
    ['Total Events', events.length, Activity, 'text-blue-600', 'Everything recorded on this page.'],
    ['Approvals', stats.approvals, CheckCircle2, 'text-green-600', 'A request can have more than one: from the Head and from the Registrar.'],
    ['Rejections', stats.rejections, XCircle, 'text-red-600', 'A rejected request can be corrected and sent again.'],
    ['Trips Completed', stats.completed, Truck, 'text-teal-600', 'Requests whose trip is finished and confirmed.'],
  ];

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100">
      <DashboardLayout>
        <div className="flex flex-wrap items-start justify-between gap-4 mb-8">
          <div>
            <h1 className="text-4xl font-bold text-gray-900 mb-1">Audit Logs</h1>
            <p className="text-gray-600">Who did what, and when. All times are Indian time (IST).</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={load} disabled={!!progress} title="Refresh" aria-label="Refresh" className="p-2 bg-white text-gray-600 rounded-lg border border-gray-200 shadow-sm hover:bg-gray-50 disabled:opacity-50">
              <RefreshCcw className={`w-4 h-4 ${progress ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={excel} disabled={!found.length || saving} className="flex items-center gap-1.5 px-3 py-2 bg-white border border-green-300 text-green-700 text-sm font-medium rounded-lg shadow-sm hover:bg-green-50 disabled:opacity-40">
              <Download className="w-3.5 h-3.5" />{saving ? 'Saving…' : 'Excel'}
            </button>
            <button type="button" onClick={print} disabled={!found.length} className="flex items-center gap-1.5 px-3 py-2 bg-white border border-blue-300 text-blue-700 text-sm font-medium rounded-lg shadow-sm hover:bg-blue-50 disabled:opacity-40">
              <Printer className="w-3.5 h-3.5" />Print
            </button>
          </div>
        </div>

        {failed && (
          <div className="mb-6 bg-red-50 border border-red-200 rounded-2xl p-5 text-sm text-red-800 flex flex-wrap items-center gap-3">
            <AlertCircle className="w-5 h-5 shrink-0" />The audit log could not be loaded: {failed}
            {audit && ' What you see is from before.'}
            <button type="button" onClick={load} className="px-3 py-1.5 bg-white border border-red-300 rounded-lg font-semibold">Try again</button>
          </div>
        )}
        {!audit && progress && (
          <div className="flex flex-col items-center gap-3 py-24">
            <Loader size="lg" />
            <p className="text-sm text-gray-600">Loading{progress.total ? ` ${number(progress.done)} of ${number(progress.total)} records` : ''}…</p>
          </div>
        )}

        {audit && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
              {cards.map(([label, value, Icon, colour, tip]) => (
                <div key={label} title={tip} className="bg-white rounded-2xl shadow-lg border border-gray-100 p-4 flex items-center gap-3">
                  <Icon className={`w-8 h-8 shrink-0 ${colour}`} strokeWidth={1.5} />
                  <div className="min-w-0"><p className={`text-2xl font-bold ${colour}`}>{number(value)}</p><p className="text-xs text-gray-600">{label}</p></div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex bg-white rounded-xl border border-gray-200 shadow-sm p-1 gap-1">
                {Object.entries(VIEWS).map(([id, { label, icon: Icon }]) => (
                  <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)}
                    className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium ${view === id ? 'bg-blue-600 text-white shadow-md' : 'text-gray-600 hover:bg-gray-100'}`}>
                    <Icon className="w-4 h-4" />{label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setAbout((v) => !v)} aria-expanded={about} className="flex items-center gap-1.5 text-sm text-gray-600 hover:text-blue-600">
                <Info className="w-4 h-4" />{about ? 'Hide' : 'What is this view?'}
              </button>
            </div>
            {about && <p className="mb-4 bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-900">{VIEWS[view].about}</p>}

            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-5 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input type="text" aria-label="Search" placeholder="Request, trip number, name, place…" value={search} onChange={(e) => setSearch(e.target.value)} className={field} />
              </div>
              <div className="relative">
                <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <select aria-label="Event" value={type} onChange={(e) => setType(e.target.value)} className={field}>
                  <option value="all">All events</option>
                  {Object.entries(EVENT_TYPES).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </div>
              <div className="relative">
                <Clock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)} className={field}>
                  {PERIODS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </div>
            </div>

            <p className="text-sm text-gray-600 mb-4">
              <strong className="text-gray-900">{number(found.length)}</strong> of {number(events.length)} events
              {view === 'grouped' && `, in ${number(groups.length)} ${groups.length === 1 ? 'card' : 'cards'}`}
            </p>

            {!items.length && <div className="bg-white rounded-xl border border-gray-200 p-12 text-center text-gray-500">No events found.</div>}

            {view === 'grouped' && (
              <div className="space-y-3">
                {groups.slice(0, shown).map((g) => (
                  <div key={g.key} className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                    <button type="button" onClick={() => toggle(g.key)} aria-expanded={open.has(g.key)} className="w-full p-4 flex items-center justify-between gap-3 hover:bg-gray-50 text-left">
                      <span className="flex items-center gap-3 flex-wrap min-w-0">
                        {open.has(g.key) ? <ChevronDown className="w-4 h-4 text-gray-500 shrink-0" /> : <ChevronRight className="w-4 h-4 text-gray-500 shrink-0" />}
                        {g.key === 'settings'
                          ? <span className="font-bold text-purple-700 flex items-center gap-2"><Settings className="w-4 h-4" />Rates, users, departments, vehicles and drivers</span>
                          : <span className="font-bold text-blue-600">{g.request?.request_number || 'Deleted request'}</span>}
                        {g.request?.user?.full_name && <span className="text-sm text-gray-800 font-medium">{g.request.user.full_name}</span>}
                        {g.request?.place_of_visit && <span className="text-sm text-gray-600 flex items-center gap-1"><MapPin className="w-3 h-3" />{g.request.place_of_visit}</span>}
                        <span className="bg-gray-100 text-gray-700 text-xs px-2 py-0.5 rounded-full">{g.events.length} event{g.events.length === 1 ? '' : 's'}</span>
                      </span>
                      {g.request && <span className="shrink-0"><StatusBadge status={g.request.current_status} /></span>}
                    </button>
                    {open.has(g.key) && (
                      <ol className="border-t border-gray-100 bg-gray-50 p-4 space-y-2">
                        {g.events.map((e) => (
                          <li key={e.id} className="bg-white rounded-lg border border-gray-200 p-3 flex flex-wrap items-start gap-3">
                            <EventBadge type={e.type} />
                            <div className="flex-1 min-w-[12rem] text-sm text-gray-800">
                              <By event={e} /> <Took event={e} />
                              {e.detail && <p className="text-xs text-gray-600 mt-0.5 break-words">{e.detail}</p>}
                            </div>
                            <span className="text-xs text-gray-600 whitespace-nowrap">{dateTime(e.at)}</span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                ))}
              </div>
            )}

            {view === 'timeline' && (
              <ol className="ml-2 border-l-2 border-gray-200 pl-6 space-y-3">
                {found.slice(0, shown).map((e) => (
                  <li key={e.id} className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 text-sm text-gray-800">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-2">
                        <EventBadge type={e.type} />
                        {e.request && <strong className="text-blue-600">{e.request.request_number}</strong>}
                        {e.request?.place_of_visit && <span className="text-gray-600 flex items-center gap-1"><MapPin className="w-3 h-3" />{e.request.place_of_visit}</span>}
                      </span>
                      <span className="text-xs text-gray-600 whitespace-nowrap">{dateTime(e.at)}</span>
                    </div>
                    <p className="mt-2"><By event={e} /> <Took event={e} /></p>
                    {e.detail && <p className="mt-1 text-xs text-gray-600 break-words">{e.detail}</p>}
                  </li>
                ))}
              </ol>
            )}

            {view === 'table' && !!found.length && (
              <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b border-gray-200 text-left text-gray-900">
                    <tr>{['Date and time', 'Event', 'Request #', 'Requester', 'Destination', 'Done by', 'Detail', 'Time taken'].map((h) => <th key={h} className="px-4 py-3 font-semibold whitespace-nowrap">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {found.slice(0, shown).map((e) => (
                      <tr key={e.id} className="border-b border-gray-100 align-top text-gray-800">
                        <td className="px-4 py-3 text-xs whitespace-nowrap">{dateTime(e.at)}</td>
                        <td className="px-4 py-3"><EventBadge type={e.type} /></td>
                        <td className="px-4 py-3 font-bold text-blue-600 whitespace-nowrap">{e.request?.request_number || '—'}</td>
                        <td className="px-4 py-3">{e.request?.user?.full_name || '—'}</td>
                        <td className="px-4 py-3">{e.request?.place_of_visit || '—'}</td>
                        <td className="px-4 py-3 whitespace-nowrap"><By event={e} /></td>
                        <td className="px-4 py-3 text-xs min-w-[16rem]">{e.detail || '—'}</td>
                        <td className="px-4 py-3">{e.took ? <Took event={e} /> : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {items.length > shown && (
              <p className="mt-5 text-center text-sm text-gray-600">
                Showing {number(shown)} of {number(items.length)}. Excel and Print have all of them.
                <button type="button" onClick={() => setShown((n) => n + STEP)} className="ml-3 font-semibold text-blue-600 hover:underline">Show {STEP} more</button>
              </p>
            )}
          </>
        )}
      </DashboardLayout>
    </div>
  );
};

export default AuditLogs;
