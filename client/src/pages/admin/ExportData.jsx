import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Calendar, Car, CheckCircle2, Clock, Download, FileText, Printer, RefreshCcw, Truck } from 'lucide-react';
import toast from 'react-hot-toast';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Loader from '../../components/common/Loader';
import BackupCard from '../../components/common/BackupCard';
import { StatusBadge } from '../../components/common/Badge';
import { supabase } from '../../services/supabase';
import { saveExcel, printTable, showValue } from '../../utils/exportFile';
import { REQUEST_COLUMNS, TRIP_COLUMNS, loadCarTrips, loadRequests, requestSummary, tripSummary } from '../../utils/reports';

const REPORTS = [
  {
    id: 'completed', title: 'Completed Trips', icon: CheckCircle2, grad: 'from-green-500 to-emerald-600',
    desc: 'Finished trips with meter readings, distance, rate and amount. Best for billing and accounts.',
    statuses: ['completed', 'travel_completed', 'closed'],
  },
  {
    id: 'all', title: 'All Requests', icon: FileText, grad: 'from-blue-500 to-blue-600',
    desc: 'Every request with its status, also rejected and cancelled ones.',
  },
  {
    id: 'approved', title: 'Approved Requests', icon: Truck, grad: 'from-indigo-500 to-indigo-600',
    desc: 'Everything approved: waiting for a vehicle, on the road or finished.',
    statuses: ['approved_awaiting_vehicle', 'pending_vehicle', 'vehicle_assigned', 'in_progress', 'travel_completed', 'trip_disputed', 'completed', 'closed'],
  },
  {
    id: 'pending', title: 'Pending Requests', icon: Clock, grad: 'from-amber-500 to-orange-500',
    desc: 'Requests still waiting for the Head or the Registrar.',
    statuses: ['pending_head', 'pending_admin', 'pending_registrar'],
  },
  {
    id: 'trips', title: 'Car Trips', icon: Car, grad: 'from-purple-500 to-fuchsia-600',
    desc: 'One row for each trip number (TP): the car meter, the bill, and the requests that rode in the car.',
    trips: true,
  },
];

const STEP = 100; // rows added to the page at a time; Excel and Print always have all of them

const countOf = async (report) => {
  let q = report.trips
    ? supabase.from('trips').select('id', { count: 'exact', head: true }).eq('status', 'completed')
    : supabase.from('transport_requests').select('id', { count: 'exact', head: true });
  if (report.statuses) q = q.in('current_status', report.statuses);
  const { count, error } = await q;
  return error ? null : count;
};

const dateInput = 'w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

const Cell = ({ column, row, index }) => {
  if (column.label === 'Status') return <StatusBadge status={row.current_status} />;
  const text = showValue(column.value(row, index), column.type);
  const wide = (column.width || 0) > 30;
  return <span className={wide ? 'block max-w-xs truncate' : ''} title={wide ? text : undefined}>{text}</span>;
};

const ExportData = () => {
  const [range, setRange] = useState({ start: '', end: '' });
  const [report, setReport] = useState(null);
  // What is on the page: always the report and dates it was loaded for
  const [loaded, setLoaded] = useState(null); // { report, range, rows }
  const [progress, setProgress] = useState(null); // while loading: { done, total }
  const [failed, setFailed] = useState(null);
  const [shown, setShown] = useState(STEP);
  const [saving, setSaving] = useState(false);
  const [counts, setCounts] = useState({});
  const turn = useRef(0);

  useEffect(() => {
    Promise.all(REPORTS.map(async (r) => [r.id, await countOf(r).catch(() => null)])).then((list) => setCounts(Object.fromEntries(list)));
  }, []);

  const wrongDates = !!range.start && !!range.end && range.start > range.end;

  const load = useCallback(async (wanted, dates) => {
    turn.current += 1;
    const mine = turn.current; // only the last choice may fill the page
    setLoaded(null);
    setFailed(null);
    setProgress({ done: 0, total: null });
    const onProgress = (done, total) => { if (mine === turn.current) setProgress({ done, total }); };
    try {
      const rows = await (wanted.trips ? loadCarTrips(dates, onProgress) : loadRequests({ ...dates, statuses: wanted.statuses }, onProgress));
      if (mine !== turn.current) return;
      setLoaded({ report: wanted, range: dates, rows });
      setShown(STEP);
    } catch (err) {
      if (mine === turn.current) setFailed(err.message || 'Please try again');
    } finally {
      if (mine === turn.current) setProgress(null);
    }
  }, []);

  // A new report at once; new dates after a moment, while they are still being typed
  const lastReport = useRef(null);
  useEffect(() => {
    if (!report || wrongDates) return undefined;
    const wait = lastReport.current === report ? 500 : 0;
    lastReport.current = report;
    const timer = setTimeout(() => load(report, range), wait);
    return () => clearTimeout(timer);
  }, [report, range, wrongDates, load]);

  const columns = loaded?.report.trips ? TRIP_COLUMNS : REQUEST_COLUMNS;
  const summary = loaded && (loaded.report.trips ? tripSummary : requestSummary)(loaded.rows);
  const dates = loaded && [
    loaded.range.start && `from ${showValue(loaded.range.start, 'date')}`,
    loaded.range.end && `to ${showValue(loaded.range.end, 'date')}`,
  ].filter(Boolean).join(' ');
  // The page still shows the old report for a moment after the dates were changed
  const outdated = loaded && (wrongDates || loaded.range.start !== range.start || loaded.range.end !== range.end);

  const excel = async () => {
    setSaving(true);
    try {
      const file = await saveExcel(`Thapar_Transport_${loaded.report.title.replace(/\s+/g, '_')}`, columns, loaded.rows);
      toast.success(`Saved ${loaded.rows.length} rows in ${file}`);
    } catch (err) {
      toast.error(`The Excel file could not be made: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };
  const print = () => printTable({ title: loaded.report.title, note: dates && `travel date ${dates}`, summary, columns, rows: loaded.rows });

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100">
      <DashboardLayout>
        <div className="max-w-6xl mx-auto">
          <div className="mb-8">
            <h1 className="text-4xl font-bold text-gray-900 flex items-center gap-3 mb-1">
              <Download className="w-8 h-8 text-blue-600" strokeWidth={1.5} />Export Data
            </h1>
            <p className="text-gray-600">Choose a report and, if you like, the dates of travel. Then save it as an Excel file or print it.</p>
          </div>

          <div className="bg-white rounded-2xl shadow-lg border border-gray-100 p-6 mb-6">
            <h2 className="font-semibold text-gray-900 flex items-center gap-2 mb-4">
              <Calendar className="w-5 h-5 text-blue-600" />Date of travel <span className="text-gray-500 font-normal text-sm">(optional)</span>
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <label className="block text-sm text-gray-600">From
                <input type="date" value={range.start} onChange={(e) => setRange((r) => ({ ...r, start: e.target.value }))} className={`${dateInput} mt-1`} />
              </label>
              <label className="block text-sm text-gray-600">To
                <input type="date" value={range.end} onChange={(e) => setRange((r) => ({ ...r, end: e.target.value }))} className={`${dateInput} mt-1`} />
              </label>
              <button type="button" onClick={() => setRange({ start: '', end: '' })} disabled={!range.start && !range.end}
                className="flex items-center justify-center gap-1.5 px-4 py-2 text-sm text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-50">
                <RefreshCcw className="w-3.5 h-3.5" />Clear dates
              </button>
            </div>
            {wrongDates && <p className="mt-3 text-sm text-red-700">The "From" date is after the "To" date.</p>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4 mb-6">
            {REPORTS.map((r) => (
              <button type="button" key={r.id} aria-pressed={report?.id === r.id} onClick={() => (report?.id === r.id ? load(r, range) : setReport(r))} disabled={wrongDates}
                className={`flex flex-col items-start text-left bg-white rounded-2xl border p-5 shadow-lg transition-all hover:-translate-y-1 hover:shadow-xl disabled:opacity-60 ${report?.id === r.id ? 'ring-2 ring-blue-500 border-transparent' : 'border-gray-100'}`}>
                <span className={`w-11 h-11 rounded-xl bg-gradient-to-br ${r.grad} flex items-center justify-center mb-3 shadow-md`}>
                  <r.icon className="w-5 h-5 text-white" strokeWidth={1.5} />
                </span>
                <span className="block font-bold text-gray-900 text-sm mb-1">{r.title}</span>
                <span className="block text-xs text-gray-600 leading-relaxed mb-3">{r.desc}</span>
                <span className="mt-auto text-xs text-gray-500"><span className="text-2xl font-bold text-gray-800">{counts[r.id]?.toLocaleString('en-IN') ?? '—'}</span> in all</span>
              </button>
            ))}
          </div>

          {!report && (
            <div className="bg-white rounded-2xl shadow border border-gray-100 p-12 text-center">
              <Download className="w-12 h-12 mx-auto mb-3 text-gray-300" />
              <p className="font-medium text-gray-600">Choose a report above to see it</p>
            </div>
          )}

          {progress && (
            <div className="bg-white rounded-2xl shadow-lg border border-gray-100 p-12 flex flex-col items-center gap-3">
              <Loader size="lg" />
              <p className="text-gray-600 text-sm">
                Loading {report?.title}{progress.total ? `: ${progress.done.toLocaleString('en-IN')} of ${progress.total.toLocaleString('en-IN')}` : ''}…
              </p>
            </div>
          )}

          {failed && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-sm text-red-800 flex flex-wrap items-center gap-3">
              <AlertCircle className="w-5 h-5 shrink-0" />The report could not be loaded: {failed}
              <button type="button" onClick={() => load(report, range)} className="px-3 py-1.5 bg-white border border-red-300 rounded-lg font-semibold">Try again</button>
            </div>
          )}

          {loaded && (
            <div className={`bg-white rounded-2xl shadow-lg border border-gray-100 overflow-hidden ${outdated ? 'opacity-50 pointer-events-none' : ''}`}>
              <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold text-gray-900">{loaded.report.title}</h2>
                  <p className="text-xs text-gray-600 mt-0.5">{dates ? `Travel date ${dates}` : 'All dates'}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => load(report, range)} className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg" title="Refresh" aria-label="Refresh">
                    <RefreshCcw className="w-4 h-4" />
                  </button>
                  <button type="button" onClick={excel} disabled={!loaded.rows.length || saving}
                    className="flex items-center gap-1.5 px-4 py-2 border border-green-300 text-green-700 font-medium text-sm rounded-lg hover:bg-green-50 disabled:opacity-40">
                    <Download className="w-4 h-4" />{saving ? 'Saving…' : 'Excel'}
                  </button>
                  <button type="button" onClick={print} disabled={!loaded.rows.length}
                    className="flex items-center gap-1.5 px-4 py-2 border border-blue-300 text-blue-700 font-medium text-sm rounded-lg hover:bg-blue-50 disabled:opacity-40">
                    <Printer className="w-4 h-4" />Print
                  </button>
                </div>
              </div>

              {loaded.rows.length === 0 ? (
                <div className="p-12 text-center text-gray-500">
                  <AlertCircle className="w-10 h-10 mx-auto mb-3 text-gray-300" />
                  <p className="font-medium">Nothing found{dates ? ` for travel dates ${dates}` : ''}</p>
                </div>
              ) : (
                <>
                  <dl className="px-6 py-3 bg-blue-50/60 border-b border-gray-100 flex flex-wrap gap-x-8 gap-y-2">
                    {summary.map(([value, label]) => (
                      <div key={label}><dd className="font-bold text-gray-900">{value}</dd><dt className="text-xs text-gray-600">{label}</dt></div>
                    ))}
                  </dl>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-blue-700 text-white">
                        <tr>{columns.map((c) => <th key={c.label} className="px-3 py-3 text-left font-semibold whitespace-nowrap">{c.label}</th>)}</tr>
                      </thead>
                      <tbody>
                        {loaded.rows.slice(0, shown).map((row, i) => (
                          <tr key={row.id} className={i % 2 ? 'bg-blue-50/30' : 'bg-white'}>
                            {columns.map((c) => (
                              <td key={c.label} className={`px-3 py-2.5 whitespace-nowrap text-gray-700 ${['number', 'money'].includes(c.type) ? 'text-right' : ''}`}>
                                <Cell column={c} row={row} index={i} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {loaded.rows.length > shown && (
                    <div className="px-6 py-4 border-t border-gray-100 text-center text-sm text-gray-600">
                      Showing {shown.toLocaleString('en-IN')} of {loaded.rows.length.toLocaleString('en-IN')}. Excel and Print have all of them.
                      <button type="button" onClick={() => setShown((n) => n + STEP)} className="ml-3 font-semibold text-blue-600 hover:underline">Show {STEP} more</button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <BackupCard />
        </div>
      </DashboardLayout>
    </div>
  );
};

export default ExportData;
