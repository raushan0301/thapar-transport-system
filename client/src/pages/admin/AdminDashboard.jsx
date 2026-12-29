import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle, AlertTriangle, ArrowRight, Building2, Calendar, Car, Clock, Fuel, Gauge, IdCard, Inbox, IndianRupee,
  Navigation, Truck, UserCheck, XCircle,
} from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import { StatusBadge } from '../../components/common/Badge';
import { Skeleton } from '../../components/common/Skeleton';
import TripsToSettle from '../../components/requests/TripsToSettle';
import { PERIODS, loadNow, loadPeriod } from '../../utils/dashboard';
import { formatDate, formatTime } from '../../utils/helpers';
import useAutoRefresh from '../../utils/useAutoRefresh';

const number = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const card = 'bg-white rounded-2xl shadow-sm border border-gray-100';
const lift = 'transition hover:shadow-md hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';
const LIST = 8; // trips shown before "Show all"

/** Loads at once, and again with refresh(). If a refresh fails, what is shown stays. */
const useLoaded = (load) => {
  const [state, setState] = useState({ data: null, failed: false });
  const asked = useRef(0);
  const shown = useRef(0);
  const refresh = useCallback(async () => {
    asked.current += 1;
    const mine = asked.current;
    let next;
    try {
      const data = await load();
      next = () => ({ data, failed: false });
    } catch (err) {
      console.error('Dashboard:', err);
      next = (now) => ({ ...now, failed: true });
    }
    if (mine < shown.current) return; // a newer answer is already on the page
    shown.current = mine;
    setState(next);
  }, [load]);
  useEffect(() => { refresh(); }, [refresh]);
  return { ...state, refresh };
};

const TONES = {
  red: { on: 'bg-red-50 border-red-200', icon: 'text-red-600', text: 'text-red-800' },
  amber: { on: 'bg-amber-50 border-amber-200', icon: 'text-amber-600', text: 'text-amber-900' },
  blue: { on: 'bg-blue-50 border-blue-200', icon: 'text-blue-600', text: 'text-blue-900' },
};

/** Coloured only when something waits. `to` is a page, or '#id' for a part of this one. */
const ActionCard = ({ label, count, note, icon: Icon, tone, to }) => {
  const t = count ? TONES[tone] : null;
  const className = `flex flex-col items-start justify-start w-full text-left rounded-2xl border p-4 ${lift} ${t ? t.on : 'bg-white border-gray-100 shadow-sm'}`;
  const inside = (
    <>
      <span className={`flex items-center gap-2 text-sm font-medium ${t ? t.text : 'text-gray-600'}`}>
        <Icon className={`w-5 h-5 shrink-0 ${t ? t.icon : 'text-gray-400'}`} strokeWidth={1.75} />{label}
      </span>
      <span className={`block mt-2 text-3xl font-bold ${t ? t.text : 'text-gray-400'}`}>{count === undefined ? <Skeleton className="h-9 w-12" /> : number(count)}</span>
      {!!count && note && <span className={`mt-1 text-xs line-clamp-2 ${t.text}`} title={note}>{note}</span>}
    </>
  );
  if (!to.startsWith('#')) return <Link to={to} className={className}>{inside}</Link>;
  return (
    <button type="button" className={className} disabled={!count}
      onClick={() => document.getElementById(to.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
      {inside}
    </button>
  );
};

const NumberCard = ({ label, value, note, icon: Icon, to }) => {
  const inside = (
    <>
      <span className="flex items-center gap-2 text-sm text-gray-600"><Icon className="w-5 h-5 shrink-0 text-blue-600" strokeWidth={1.75} />{label}</span>
      <span className="block mt-2 text-2xl font-bold text-gray-900">{value === undefined ? <Skeleton className="h-8 w-20" /> : value}</span>
      {note && <span className="block mt-1 text-xs text-gray-500">{note}</span>}
    </>
  );
  return to ? <Link to={to} className={`${card} ${lift} block p-4`}>{inside}</Link> : <div className={`${card} p-4`}>{inside}</div>;
};

const Bars = ({ title, rows, unit = '', empty }) => (
  <section className={`${card} p-6`}>
    <h2 className="text-lg font-bold text-gray-900 mb-4">{title}</h2>
    {!rows && <div className="space-y-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-6 w-full" />)}</div>}
    {rows?.length === 0 && <p className="text-sm text-gray-500">{empty}</p>}
    {!!rows?.length && (
      <ul className="space-y-3">
        {rows.map(([name, n]) => (
          <li key={name} className="text-sm">
            <span className="flex justify-between gap-3"><span className="font-medium text-gray-800 truncate">{name}</span><span className="text-gray-600 whitespace-nowrap">{number(n)}{unit}</span></span>
            <span className="block mt-1.5 h-2 rounded-full bg-gray-100"><span className="block h-2 rounded-full bg-blue-600" style={{ width: `${Math.max(2, (n / rows[0][1]) * 100)}%` }} /></span>
          </li>
        ))}
      </ul>
    )}
  </section>
);

const Schedule = ({ trips, today }) => {
  const [all, setAll] = useState(false);
  return (
    <section className={`${card} p-6 lg:col-span-2`}>
      <h2 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2"><Calendar className="w-5 h-5 text-blue-600" />Today's trips{trips ? ` (${trips.length})` : ''}</h2>
      {!trips && <div className="space-y-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>}
      {trips?.length === 0 && <p className="text-sm text-gray-500">No trips today.</p>}
      <ul className="divide-y divide-gray-100">
        {trips?.slice(0, all ? undefined : LIST).map((t) => (
          <li key={t.id} className="py-3 flex items-start gap-4 text-sm">
            <span className="w-20 shrink-0 font-semibold text-gray-900">
              {t.time ? formatTime(t.time) : 'No time'}
              {t.date !== today && <span className="block text-xs font-normal text-amber-800">{formatDate(t.date)}</span>}
            </span>
            <span className="flex-1 min-w-0">
              <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <span className="font-medium text-gray-900 break-words min-w-0">{t.places.join(', ')}</span>
                <StatusBadge status={t.status} />
              </span>
              <span className="block text-gray-600">
                {t.number && <Link to={`/admin/find?number=${t.number}`} className="text-blue-600 hover:underline">Trip {t.number}</Link>}
                {t.number && (t.car || t.driver) ? ' · ' : ''}{[t.car, t.driver].filter(Boolean).join(' · ') || (t.number ? '' : 'No vehicle yet')}
              </span>
              <span className="flex flex-wrap gap-x-3">
                {t.requests.map((r) => (
                  <Link key={r.id} to={`/request/${r.id}`} className="text-blue-600 hover:underline">{r.request_number}{r.user?.full_name ? ` ${r.user.full_name}` : ''}</Link>
                ))}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {trips?.length > LIST && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 text-sm font-semibold text-blue-600 hover:underline">{all ? 'Show fewer' : `Show all ${trips.length}`}</button>
      )}
    </section>
  );
};

const AdminDashboard = () => {
  // In the address, so that coming back from a request keeps the choice
  const [params, setParams] = useSearchParams();
  const period = params.get('period') === 'month' ? 'month' : 'today';

  const now = useLoaded(loadNow);
  const past = useLoaded(useCallback(() => loadPeriod(period), [period]));
  useAutoRefresh(now.refresh);
  useAutoRefresh(past.refresh, true, period === 'today' ? 30000 : 300000);

  const n = now.data;
  const p = past.data?.period === period ? past.data : null; // never the other period's numbers
  const refreshAll = () => { now.refresh(); past.refresh(); };
  const rupees = (value) => `₹${number(value)}`;

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 pb-12">
      <DashboardLayout>
        <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-4xl font-bold text-gray-900 mb-1">Admin Dashboard</h1>
            <p className="text-gray-600">What needs you now, and how the transport is running</p>
          </div>
          <div role="group" aria-label="Period" className="flex bg-white rounded-xl border border-gray-200 shadow-sm p-1 gap-1">
            {Object.entries(PERIODS).map(([id, { label }]) => (
              <button type="button" key={id} aria-pressed={period === id} onClick={() => setParams(id === 'today' ? {} : { period: id }, { replace: true })}
                className={`px-5 py-2 rounded-lg text-sm font-semibold ${period === id ? 'bg-blue-600 text-white shadow' : 'text-gray-600 hover:bg-gray-100'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {(now.failed || past.failed) && (
          <div className="mb-6 bg-red-50 border border-red-200 rounded-2xl p-4 text-sm text-red-800 flex flex-wrap items-center gap-3">
            <AlertCircle className="w-5 h-5 shrink-0" />Some numbers could not be loaded.{(n || p) && ' What you see may be from before.'}
            <button type="button" onClick={refreshAll} className="px-3 py-1.5 bg-white border border-red-300 rounded-lg font-semibold">Try again</button>
          </div>
        )}

        <section className="mb-8">
          <h2 className="text-lg font-bold text-gray-900 mb-3">Needs your action</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
            <ActionCard label="Vehicle to assign" count={n?.toAssign} note={n?.toAssignToday ? `${n.toAssignToday} for today` : ''} icon={Car} tone="blue" to="/admin/vehicle-assignment" />
            <ActionCard label="Problems reported" count={n?.problems} icon={AlertTriangle} tone="red" to="#problems" />
            <ActionCard label="Waiting for confirmation" count={n?.waiting} note="By the requester" icon={Clock} tone="amber" to="#waiting" />
            <ActionCard label="Driving licences expired" count={n?.expired.length} note={n?.expired.join(', ')} icon={IdCard} tone="red" to="/admin/users" />
            <ActionCard label="Departments with no head" count={n?.noHead} note="Their requests can't be approved" icon={Building2} tone="amber" to="/admin/departments" />
          </div>
        </section>

        <TripsToSettle onSettled={refreshAll} />

        <section className="mb-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
            <h2 className="text-lg font-bold text-gray-900">
              {PERIODS[period].title}
              {p && <span className="ml-2 text-sm font-normal text-gray-600">{p.start === p.end ? formatDate(p.end) : `${formatDate(p.start)} to ${formatDate(p.end)}`}</span>}
            </h2>
            <Link to="/admin/export" className="text-sm font-semibold text-blue-600 hover:underline inline-flex items-center gap-1">Full reports<ArrowRight className="w-4 h-4" /></Link>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            <NumberCard label="Requests received" value={p ? number(p.requestsReceived) : undefined} icon={Inbox} />
            <NumberCard label="Trips finished" value={p ? number(p.tripsFinished) : undefined} note="By date of travel" icon={Truck} />
            <NumberCard label="Km driven" value={p ? `${number(p.km)} km` : undefined} icon={Gauge} />
            <NumberCard label="Total bill" value={p ? rupees(p.bill) : undefined} note="Confirmed trips" icon={IndianRupee} />
            <NumberCard label="Fuel and tolls" value={p ? rupees(p.spent) : undefined} icon={Fuel} />
            <NumberCard label="Rejected or cancelled" value={p ? number(p.refused) : undefined} icon={XCircle} />
          </div>
        </section>

        <section className="mb-8">
          <h2 className="text-lg font-bold text-gray-900 mb-3">Right now</h2>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
            <NumberCard label="Cars free" value={n ? `${n.cars.free} of ${n.cars.all}` : undefined} icon={Car} to="/admin/vehicles" />
            <NumberCard label="Drivers free" value={n ? `${n.drivers.free} of ${n.drivers.all}` : undefined} icon={UserCheck} to="/admin/users" />
            <NumberCard label="Trips on the road" value={n ? number(n.onRoad) : undefined} icon={Navigation} to="/admin/live-fleet" />
            <NumberCard label="With Head or Registrar" value={n ? number(n.withApprovers) : undefined} icon={Clock} />
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <Schedule trips={n?.schedule} today={n?.today} />
          <div className="space-y-6">
            <Bars title="Most used cars" rows={p?.cars} unit=" km" empty="No trips in this period." />
            <Bars title="Departments, by finished requests" rows={p?.departments} empty="No finished requests in this period." />
          </div>
        </div>
      </DashboardLayout>
    </div>
  );
};

export default AdminDashboard;
