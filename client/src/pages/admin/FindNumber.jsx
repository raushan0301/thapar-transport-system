import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, Car, FileText, Gauge, History, Search, Users } from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Loader from '../../components/common/Loader';
import Button from '../../components/common/Button';
import { StatusBadge } from '../../components/common/Badge';
import { Skeleton } from '../../components/common/Skeleton';
import { EventRows } from '../../components/common/AuditEvent';
import TripBills, { CarLog, hasTripBills } from '../../components/common/TripBills';
import TripMapSection from '../../components/maps/TripMapSection';
import { LEG_LABEL, LEG_STATUS } from '../../services/sharedTripsApi';
import { findNumber, loadTrace, readNumber } from '../../utils/trace';
import { guestOf, getDriverLog, mainPurpose } from '../../utils/driverLog';
import { formatDate, formatTime, namedNumber } from '../../utils/helpers';
import { money } from '../../utils/tripBill';
import useAutoRefresh from '../../utils/useAutoRefresh';

const Panel = ({ icon: Icon, title, children }) => (
  <section className="bg-white rounded-2xl shadow-sm border border-gray-200 p-5 sm:p-6">
    <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2 mb-4"><Icon className="w-5 h-5 text-blue-600 shrink-0" />{title}</h2>
    {children}
  </section>
);
const Fact = ({ label, children }) => (
  <div className="min-w-0"><dt className="text-xs text-gray-500">{label}</dt><dd className="text-sm font-medium text-gray-900 break-words">{children || '—'}</dd></div>
);
const Facts = ({ children }) => <dl className="grid grid-cols-2 md:grid-cols-4 gap-4">{children}</dl>;
const find = (number) => `/admin/find?number=${number}`;
const NumberLink = ({ number }) => <Link to={find(number)} className="font-bold text-blue-600 hover:underline whitespace-nowrap">{number}</Link>;
const tripStatus = (status) => (status === 'planned' ? 'vehicle_assigned' : status);
const km = (value) => (value == null ? null : `${Number(value).toLocaleString('en-IN')} km`);
const person = (p) => [p?.full_name, p?.department, p?.phone].filter(Boolean).join(' · ');

const RequestFacts = ({ request: r, trips, car }) => {
  const guest = guestOf(r.purpose);
  return (
    <Panel icon={FileText} title="What was asked for">
      <Facts>
        <Fact label="Asked by">{person(r.user)}</Fact>
        {guest && <Fact label="For the guest">{[guest.name, guest.phone].filter(Boolean).join(' · ')}</Fact>}
        <Fact label="To">{r.place_of_visit}</Fact>
        <Fact label="Pickup">{r.pickup_address}</Fact>
        <Fact label="Travel date">{`${formatDate(r.date_of_visit)}${r.time_of_visit ? `, ${formatTime(r.time_of_visit)}` : ''}`}</Fact>
        {r.journey === 'return' && <Fact label="Return">{`${formatDate(r.return_date)}${r.return_time ? `, ${formatTime(r.return_time)}` : ''}`}</Fact>}
        <Fact label="Persons">{r.number_of_persons}</Fact>
        <Fact label="Trip type">{r.trip_type && (r.trip_type === 'private' ? 'Private' : 'Official')}</Fact>
        <Fact label="Purpose">{mainPurpose(r.purpose)}</Fact>
        {/* Before trips had numbers of their own, the car was given to the request */}
        {!trips.length && (car || r.driver_name) && <Fact label="Car and driver">{[car, r.driver_name, r.driver_contact].filter(Boolean).join(' · ')}</Fact>}
        <Fact label="Bill">
          {r.total_distance != null && (r.total_amount != null ? `${km(r.total_distance)} × ₹${Number(r.rate_per_km)} = ${money(r.total_amount)}` : `${km(r.total_distance)}, not confirmed yet`)}
        </Fact>
        {r.completion_issue && <Fact label="Problem reported">{r.completion_issue}</Fact>}
        {r.current_status === 'cancelled' && <Fact label="Why it was cancelled">{getDriverLog(r)?.remarks}</Fact>}
      </Facts>
    </Panel>
  );
};

const TripFacts = ({ trip: t, numbered }) => (
  <div className={numbered ? 'rounded-xl border border-gray-200 p-4' : ''}>
    {numbered && <p className="mb-3 flex flex-wrap items-center gap-3 text-sm">Trip <NumberLink number={t.trip_number} /><StatusBadge status={tripStatus(t.status)} /></p>}
    <Facts>
      <Fact label="Car">{[t.vehicle?.vehicle_number, t.vehicle?.vehicle_type].filter(Boolean).join(' · ')}</Fact>
      <Fact label="Driver">{[t.driver?.full_name, t.driver?.phone].filter(Boolean).join(' · ')}</Fact>
      <Fact label="Start">{`${formatDate(t.trip_date)}${t.start_time ? `, ${formatTime(t.start_time)}` : ''}`}</Fact>
      <Fact label="Car meter">{t.opening_meter != null && `${t.opening_meter} → ${t.closing_meter ?? 'still out'}${t.meter_km != null ? ` (${km(t.meter_km)})` : ''}`}</Fact>
    </Facts>
    <ul className="mt-4 divide-y divide-gray-100 border-t border-gray-100">
      {t.legs.map((l) => (
        <li key={l.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-700">
          <NumberLink number={l.request?.request_number} />
          <span>{l.request?.user?.full_name}</span>
          <span className="text-gray-500">{LEG_LABEL[l.leg]} · {l.persons} person{l.persons === 1 ? '' : 's'} · {l.request?.place_of_visit}</span>
          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${LEG_STATUS[l.status].cls}`}>{LEG_STATUS[l.status].label}</span>
        </li>
      ))}
    </ul>
  </div>
);

// log: undefined while it loads, null if it could not be loaded
const MeterAndBills = ({ trace: { kind, request, mapRequest, driven }, log }) => {
  if (!log && !driven) return null;
  if (log && kind === 'TR' && !hasTripBills(request, log)) return null;
  return (
    <Panel icon={Gauge} title="Meter photos, fuel and charges">
      {log === undefined && <Skeleton className="h-24 w-full" />}
      {log === null && <p className="text-sm text-red-800">These could not be loaded. The page tries again by itself.</p>}
      {log && (kind === 'TR' ? <TripBills request={request} log={log} /> : <CarLog car={log} request={mapRequest || {}} />)}
    </Panel>
  );
};

const Trace = ({ trace, log }) => {
  const { kind, request, trip, trips, events, mapRequest } = trace;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-2xl font-bold text-gray-900">{namedNumber(request?.request_number || trip.trip_number)}</h2>
        <StatusBadge status={request?.current_status || tripStatus(trip.status)} />
        {request && <Link to={`/request/${request.id}`} className="ml-auto text-sm font-semibold text-blue-600 hover:underline inline-flex items-center gap-1">Open the request<ArrowRight className="w-4 h-4" /></Link>}
      </div>
      {request && <RequestFacts request={request} trips={trips} car={trace.car} />}
      {trip && <Panel icon={Car} title="The trip and who was on it"><TripFacts trip={trip} /></Panel>}
      {trips?.length > 0 && (
        <Panel icon={Car} title={trips.length === 1 ? 'Its trip' : `Its ${trips.length} trips`}>
          <div className="space-y-4">{trips.map((t) => <TripFacts key={t.id} trip={t} numbered />)}</div>
        </Panel>
      )}
      <MeterAndBills trace={trace} log={log} />
      {mapRequest && <TripMapSection request={mapRequest} />}
      <Panel icon={History} title="Everything that happened">
        {events.length ? <EventRows events={events} showRequest={kind === 'TP'} /> : <p className="text-sm text-gray-500">Nothing has happened yet.</p>}
      </Panel>
    </div>
  );
};

const FindNumber = () => {
  const [params, setParams] = useSearchParams();
  const wanted = params.get('number') || '';
  const [text, setText] = useState(wanted);
  const [state, setState] = useState({}); // { for, hits, trace, log, failed }
  const [again, setAgain] = useState(0);

  useEffect(() => { setText(wanted); }, [wanted]);
  useEffect(() => {
    if (!wanted) return undefined;
    let current = true;
    (async () => {
      try {
        const hits = await findNumber(wanted);
        const trace = hits.length === 1 ? await loadTrace(hits[0]) : null;
        if (!current) return;
        setState((s) => ({ for: wanted, hits, trace, log: s.for === wanted ? s.log : undefined }));
        if (!trace) return;
        const log = await trace.loadLog().catch(() => null);
        if (current) setState((s) => ({ ...s, log: log || s.log || null })); // a failed refresh keeps the photos
      } catch (err) {
        console.error('Find:', err);
        // A failed refresh keeps what is shown
        if (current) setState((s) => (s.for === wanted && s.hits ? s : { for: wanted, failed: true }));
      }
    })();
    return () => { current = false; };
  }, [wanted, again]);
  useAutoRefresh(() => setAgain((n) => n + 1), Boolean(state.trace));

  const search = (e) => {
    e.preventDefault();
    const value = text.trim();
    if (value === wanted) setAgain((n) => n + 1);
    else setParams(value ? { number: value } : {});
  };
  const ready = state.for === wanted;

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100">
      <DashboardLayout>
        <h1 className="text-4xl font-bold text-gray-900 mb-1">Find TR / TP</h1>
        <p className="text-gray-600 mb-6">Type a request number (TR) or a trip number (TP) to see everything about it.</p>
        <form onSubmit={search} className="flex gap-3 mb-8 max-w-xl">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
            <input autoFocus aria-label="Request or trip number" placeholder="TR-2026-0089, TP 9 or 0089" value={text} onChange={(e) => setText(e.target.value)}
              className="w-full pl-11 pr-4 py-3 border border-gray-300 rounded-xl bg-white focus:ring-2 focus:ring-blue-400 focus:outline-none" />
          </div>
          <Button type="submit" variant="primary">Find</Button>
        </form>

        {wanted && !ready && <div className="py-20 flex justify-center"><Loader size="lg" /></div>}
        {wanted && ready && state.failed && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-5 text-sm text-red-800 flex flex-wrap items-center gap-3">
            <AlertCircle className="w-5 h-5 shrink-0" />{wanted} could not be loaded.
            <button type="button" onClick={() => setAgain((n) => n + 1)} className="px-3 py-1.5 bg-white border border-red-300 rounded-lg font-semibold">Try again</button>
          </div>
        )}
        {wanted && ready && state.hits?.length === 0 && (
          <p className="bg-white border border-gray-200 rounded-2xl p-8 text-center text-gray-600">
            {readNumber(wanted) ? `There is no request or trip with the number ${wanted}.` : 'Please type a number such as TR-2026-0089, TP 9 or 0089.'}
          </p>
        )}
        {wanted && ready && state.hits?.length > 1 && (
          <Panel icon={Users} title="Which one do you mean?">
            <div className="flex flex-wrap gap-3">
              {state.hits.map((h) => <Link key={h.id} to={find(h.number)} className="px-4 py-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 font-semibold hover:bg-blue-100">{namedNumber(h.number)}</Link>)}
            </div>
          </Panel>
        )}
        {wanted && ready && state.trace && <Trace trace={state.trace} log={state.log} />}
      </DashboardLayout>
    </div>
  );
};

export default FindNumber;
