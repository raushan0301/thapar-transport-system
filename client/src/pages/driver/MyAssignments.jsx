import React, { useState } from 'react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Loader from '../../components/common/Loader';
import {
  Search, MapPin, Calendar, Clock, CheckCircle2,
  AlertCircle, RefreshCcw, Navigation,
  Users, BadgeCheck, ClipboardList, Route, XCircle, ChevronDown
} from 'lucide-react';
import useDriverTrips from '../../utils/useDriverTrips';
import { getDriverLog, guestOf } from '../../utils/driverLog';
import { orderDriverTrips } from '../../utils/driverTripOrder';
import DriverTripModal from '../../components/driver/DriverTripModal';
import CallLink from '../../components/driver/CallLink';
import SharedTripCard from '../../components/driver/SharedTripCard';
import TripsNotLoaded from '../../components/driver/TripsNotLoaded';

const fmtDate = (d) => {
  if (!d) return '—';
  try { return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); }
  catch { return String(d); }
};

const StatusBadge = ({ status }) => {
  const cfg = {
    in_progress:      { label: 'Trip Started', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200', dot: 'animate-pulse bg-indigo-500' },
    vehicle_assigned: { label: 'Active Trip', cls: 'bg-blue-50 text-blue-700 border-blue-200', dot: 'animate-pulse bg-blue-500' },
    travel_completed: { label: 'Awaiting Requester', cls: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' },
    trip_disputed:    { label: 'Under Office Review', cls: 'bg-red-50 text-red-700 border-red-200', dot: 'bg-red-500' },
    completed:        { label: 'Completed', cls: 'bg-green-50 text-green-700 border-green-200', dot: 'bg-green-500' },
    cancelled:        { label: 'Cancelled', cls: 'bg-red-50 text-red-700 border-red-200', dot: 'bg-red-500' },
    rejected:         { label: 'Rejected', cls: 'bg-red-50 text-red-700 border-red-200', dot: 'bg-red-500' },
    not_yours:        { label: 'No Longer Yours', cls: 'bg-gray-100 text-gray-600 border-gray-200', dot: 'bg-gray-400' },
  };
  const c = cfg[status] || { label: status?.replace(/_/g, ' ') || 'Unknown', cls: 'bg-gray-100 text-gray-600 border-gray-200', dot: 'bg-gray-400' };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${c.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${c.dot}`} />
      {c.label}
    </span>
  );
};

// group: see orderDriverTrips. cars: the finished planned trips this request rode on
const TripCard = ({ trip, group, cars, setShowCompletionForm }) => {
  const isActive = group === 'active';
  const isReview = group === 'review';
  const isDone   = group === 'done';
  const isOff    = group === 'off';
  const [showCars, setShowCars] = useState(false);
  const requester = trip.user || {};
  const guest = guestOf(trip.purpose);

  return (
    <div className="space-y-3">
      <div className={`bg-white rounded-2xl border overflow-hidden transition-shadow hover:shadow-md ${isActive ? 'border-blue-200 shadow-sm' : 'border-gray-200 shadow-sm'}`}>
        {/* Status stripe */}
        <div className={`h-0.5 ${isActive ? 'bg-blue-500' : isReview ? 'bg-amber-400' : isOff ? 'bg-gray-300' : 'bg-green-400'}`} />

        <div className="p-5">
          {/* Row 1: request # + status */}
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5">
              <Navigation className={`w-4 h-4 flex-shrink-0 ${isActive ? 'text-blue-600' : isReview ? 'text-amber-500' : isOff ? 'text-gray-400' : 'text-green-600'}`} strokeWidth={1.8} />
              <div>
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                  {trip.is_reconstructed ? 'Ref ID' : 'Request #'}
                </p>
                <p className="font-mono font-black text-gray-900 text-sm leading-tight">
                  {trip.is_reconstructed ? `REF-${trip.id?.substring(0, 6).toUpperCase()}` : (trip.request_number || '—')}
                </p>
                {cars.length > 0 && <p className="text-xs text-gray-500 mt-0.5">on trip {cars.map((c) => c.trip_number).join(' and ')}</p>}
              </div>
            </div>
            <StatusBadge status={isOff && !['cancelled', 'rejected'].includes(trip.current_status) ? 'not_yours' : trip.current_status} />
          </div>

          {/* Row 2: info grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 mb-4 pb-4 border-b border-gray-100">
            <div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Destination</p>
              <div className="flex items-center gap-1">
                <MapPin className="w-3 h-3 text-gray-400 flex-shrink-0" strokeWidth={1.8} />
                <p className="text-sm font-bold text-gray-900 truncate">{trip.place_of_visit || '—'}</p>
              </div>
            </div>
            <div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Date</p>
              <div className="flex items-center gap-1">
                <Calendar className="w-3 h-3 text-gray-400 flex-shrink-0" strokeWidth={1.8} />
                <p className="text-sm font-bold text-gray-900">{fmtDate(trip.date_of_visit)}</p>
              </div>
            </div>
            <div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Time</p>
              <div className="flex items-center gap-1">
                <Clock className="w-3 h-3 text-gray-400 flex-shrink-0" strokeWidth={1.8} />
                <p className="text-sm font-bold text-gray-900">{trip.time_of_visit || '—'}</p>
              </div>
            </div>
            <div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Passengers</p>
              <div className="flex items-center gap-1">
                <Users className="w-3 h-3 text-gray-400 flex-shrink-0" strokeWidth={1.8} />
                <p className="text-sm font-bold text-gray-900">
                  {trip.number_of_persons ? `${trip.number_of_persons} person${trip.number_of_persons > 1 ? 's' : ''}` : '—'}
                </p>
              </div>
            </div>
          </div>

          {/* Row 3: Requester */}
          <div className="flex items-center gap-3 mb-4">
            <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center flex-shrink-0">
              <span className="text-xs font-black text-gray-600">
                {requester.full_name?.charAt(0)?.toUpperCase() || '?'}
              </span>
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-gray-900 truncate">{requester.full_name || 'Unknown requester'}</p>
              <p className="text-xs text-gray-500">
                {requester.department || trip.department || '—'}
              </p>
              {guest && <p className="text-sm font-semibold text-indigo-700 mt-0.5">Guest: {guest.name}</p>}
              <div className="flex flex-wrap gap-x-4 mt-0.5">
                <CallLink label={requester.full_name || 'requester'} phone={requester.phone} />
                {guest && <CallLink label="guest" phone={guest.phone} />}
              </div>
            </div>
          </div>

          {/* Row 4: Action */}
          {isActive && (
            <button
              onClick={() => setShowCompletionForm(trip)}
              className="w-full flex items-center justify-center gap-2 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold transition-colors shadow-sm"
            >
              <BadgeCheck className="w-4 h-4" />
              {trip.current_status === 'in_progress' ? 'Fuel, Charges & Finish Trip' : 'Start Trip (OTP)'}
            </button>
          )}
          {isReview && (
            <div className="flex items-center gap-2 px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl">
              <Clock className="w-4 h-4 text-amber-500 flex-shrink-0" />
              <span className="text-xs font-bold text-amber-700">
                {trip.current_status === 'trip_disputed' ? 'The Transport Office is checking this trip' : 'Your work is done. Waiting for the requester to confirm'}
              </span>
            </div>
          )}
          {isDone && (
            <div className="flex items-center gap-2 px-4 py-2.5 bg-green-50 border border-green-200 rounded-xl">
              <CheckCircle2 className="w-4 h-4 text-green-500 flex-shrink-0" />
              <span className="text-xs font-bold text-green-700">Trip Finalized & Completed</span>
            </div>
          )}
          {isOff && (
            <div className="flex items-center gap-2 px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-xl">
              <XCircle className="w-4 h-4 text-gray-400 flex-shrink-0" />
              <span className="text-xs font-bold text-gray-600">{(trip.current_status === 'cancelled' && getDriverLog(trip)?.remarks) || 'You do not have to drive this trip'}</span>
            </div>
          )}
          {cars.length > 0 && (
            <button onClick={() => setShowCars(!showCars)} aria-expanded={showCars}
              className="mt-3 w-full flex items-center justify-center gap-1.5 py-2 text-sm font-bold text-blue-600 hover:text-blue-800">
              <Route className="w-4 h-4 shrink-0" />
              {showCars ? 'Hide' : 'Show'} stops, meter and bills
              <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${showCars ? 'rotate-180' : ''}`} />
            </button>
          )}
        </div>
      </div>
      {showCars && cars.map((c) => <SharedTripCard key={c.id} trip={c} />)}
    </div>
  );
};

/** A planned trip the Transport Office cancelled before it started. */
const CancelledTripCard = ({ trip }) => (
  <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
    <div className="flex items-center justify-between gap-3">
      <p className="font-mono font-black text-gray-900 text-sm">Trip {trip.trip_number}</p>
      <StatusBadge status="cancelled" />
    </div>
    <p className="text-sm text-gray-600 mt-2">
      {fmtDate(trip.trip_date)} · {trip.start_time?.slice(0, 5)}{trip.vehicle ? ` · ${trip.vehicle.vehicle_number}` : ''}. The Transport Office cancelled this trip.
    </p>
  </div>
);

const MyAssignments = () => {
  const { data, loading, refresh, reload } = useDriverTrips();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedTripForCompletion, setSelectedTripForCompletion] = useState(null);

  const driverRecord = data?.driver;
  const { current, earlier } = orderDriverTrips(data || {});
  const all = [...current, ...earlier];
  // Trips with a stop list that could not be loaded, so they are missing from this page
  const carTripMissing = data && !data.carTrips && data.trips.some((t) => t.in_shared_trip && ['vehicle_assigned', 'in_progress'].includes(t.current_status));

  const words = searchTerm.trim().toLowerCase();
  const pick = (items) => items.filter((i) => (statusFilter === 'all' || i.group === statusFilter) && (!words || i.text.includes(words)));
  const count = (group) => all.filter((i) => i.group === group).length;
  const sections = [
    { id: 'current', title: 'Current and upcoming', items: pick(current) },
    { id: 'earlier', title: 'Earlier trips', items: pick(earlier) },
  ];
  const found = sections.some((x) => x.items.length);

  if (loading) return (
    <DashboardLayout>
      <div className="flex flex-col items-center justify-center h-64 gap-3">
        <Loader size="lg" />
        <p className="text-sm text-gray-400 animate-pulse">Fetching your assignments...</p>
      </div>
    </DashboardLayout>
  );

  if (!data) return (
    <DashboardLayout>
      <TripsNotLoaded onRetry={reload} />
    </DashboardLayout>
  );

  return (
    <div className="min-h-screen bg-gray-50">
      <DashboardLayout>

        {/* ── Header ── */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">My Assignments</h1>
            <p className="text-sm text-gray-500 mt-0.5">What to drive now and next is on top. Earlier trips are below.</p>
          </div>
          <button
            onClick={reload}
            className="flex items-center gap-2 px-3 py-2 text-sm font-semibold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all shadow-sm"
          >
            <RefreshCcw className="w-4 h-4" />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>

        {/* Unlinked warning */}
        {!driverRecord && (
          <div className="mb-5 bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-amber-800 text-sm">Account Not Linked</p>
              <p className="text-xs text-amber-700 mt-0.5">Your profile isn't linked to a driver entry. Contact Admin.</p>
            </div>
          </div>
        )}

        {/* ── Search & Filters ── */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 mb-5 flex flex-col sm:flex-row gap-3 items-center">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" strokeWidth={1.8} />
            <input
              type="text"
              placeholder="Search by destination, request ID or name..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-gray-50"
            />
          </div>
          <div className="flex gap-2 flex-wrap">
            {[
              { id: 'all',    label: 'All',       count: all.length },
              { id: 'active', label: 'Active',    count: count('active') },
              { id: 'review', label: 'Waiting',   count: count('review') },
              { id: 'done',   label: 'Completed', count: count('done') },
              { id: 'off',    label: 'Cancelled', count: count('off') },
            ].filter((f) => f.id !== 'off' || f.count || statusFilter === 'off').map(f => (
              <button
                key={f.id}
                onClick={() => setStatusFilter(f.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  statusFilter === f.id
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {f.label}
                <span className={`text-[10px] font-black px-1.5 py-0.5 rounded-full ${
                  statusFilter === f.id ? 'bg-white/20 text-white' : 'bg-gray-200 text-gray-500'
                }`}>{f.count}</span>
              </button>
            ))}
          </div>
        </div>

        {carTripMissing && (
          <div className="mb-5 bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />A trip with a stop list could not be loaded. Tap Refresh.
          </div>
        )}

        {/* ── Trips: to drive on top, the rest below ── */}
        {!found && (words || statusFilter !== 'all' || !all.length) ? (
          <div className="bg-white rounded-2xl py-16 text-center border border-gray-200 shadow-sm">
            <ClipboardList className="w-10 h-10 mx-auto mb-3 text-gray-200" strokeWidth={1} />
            <p className="text-sm text-gray-400 font-semibold">No assignments found</p>
            {searchTerm && (
              <button onClick={() => setSearchTerm('')} className="mt-2 text-xs text-blue-600 hover:underline">
                Clear search
              </button>
            )}
          </div>
        ) : sections.map(({ id, title, items }) => {
          // With nothing to drive, say so: the first card below is an old trip
          const nothingNow = id === 'current' && !current.length && !words && statusFilter === 'all' && !carTripMissing;
          if (!items.length && !nothingNow) return null;
          return (
            <section key={id} className="mb-8">
              <h2 className="text-base font-bold text-gray-900 mb-3">{title}{items.length > 0 && <span className="text-gray-500 font-semibold"> ({items.length})</span>}</h2>
              {nothingNow && (
                <p className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5 text-sm text-gray-600">No trip to drive now. A new one shows here as soon as it is assigned to you.</p>
              )}
              <div className="space-y-3">
                {items.map((i) => {
                  if (i.kind === 'car') return <SharedTripCard key={i.key} trip={i.trip} onChanged={refresh} />;
                  if (i.kind === 'cancelled') return <CancelledTripCard key={i.key} trip={i.trip} />;
                  return <TripCard key={i.key} trip={i.trip} group={i.group} cars={i.cars} setShowCompletionForm={setSelectedTripForCompletion} />;
                })}
              </div>
            </section>
          );
        })}

        {/* Completion Modal */}
        {selectedTripForCompletion && (
          <DriverTripModal
            trip={selectedTripForCompletion}
            onClose={() => setSelectedTripForCompletion(null)}
            onChanged={refresh}
          />
        )}
      </DashboardLayout>

    </div>
  );
};

export default MyAssignments;
