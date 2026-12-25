import React, { useState } from 'react';
import { Users, ArrowLeftRight, Route, MapPin, Flag, Trash2, XCircle, Clock, Leaf, CarFront } from 'lucide-react';
import toast from 'react-hot-toast';
import Button from '../common/Button';
import TripTypeSelect from '../requests/TripTypeSelect';
import {
  removeTripLeg, cancelSharedTrip, addRequestToTrip, IST_DATE_TIME, IST_TIME, LEG_LABEL, TRIP_STATUS, LEG_STATUS,
} from '../../services/sharedTripsApi';

/**
 * Vehicle Assignment, shared trips part:
 *   - "Wants to join a car": approved requests whose requester picked a planned car
 *   - "Can share": groups of journeys the planner thinks fit one car
 *   - "Returns to arrange": return journeys with no car yet, with wait / come back advice
 *   - "Planned trips": trips not finished yet, with their stops; split or cancel
 */
const Section = ({ icon: Icon, title, hint, children }) => (
  <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
    <div className="flex items-center gap-2 mb-1">
      <Icon className="w-5 h-5 text-blue-600" />
      <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
    </div>
    {hint && <p className="text-sm text-gray-500 mb-3">{hint}</p>}
    {children}
  </div>
);

const SharedTripsPanel = ({ data, onPlan, onChanged }) => {
  const [busy, setBusy] = useState(null);
  const [joinTypes, setJoinTypes] = useState({}); // trip type by request id; official unless changed
  if (!data) return null;
  const byKey = Object.fromEntries(data.open.map((l) => [l.key, l]));
  const returns = data.open.filter((l) => l.leg === 'return');
  const joiners = data.open.filter((l) => l.join);

  const takeOff = async (trip, leg) => {
    const reason = window.prompt(`Take ${leg.request?.request_number} off ${trip.trip_number}? Reason (optional):`, '');
    if (reason === null) return;
    setBusy(leg.id);
    try {
      await removeTripLeg(trip.id, leg.id, reason);
      toast.success('Taken off the trip. Arrange it again below.');
      onChanged();
    } catch (err) { toast.error(err.message); } finally { setBusy(null); }
  };
  const cancel = async (trip) => {
    const reason = window.prompt(`Cancel ${trip.trip_number}? Every passenger goes back to waiting for a vehicle. Reason:`, '');
    if (reason === null) return;
    setBusy(trip.id);
    try {
      await cancelSharedTrip(trip.id, reason);
      toast.success(`${trip.trip_number} cancelled`);
      onChanged();
    } catch (err) { toast.error(err.message); } finally { setBusy(null); }
  };

  const addToTrip = async (l) => {
    setBusy(l.key);
    try {
      const res = await addRequestToTrip(l.join.trip_id, l.request_id, joinTypes[l.request_id] || 'official');
      toast.success(res.moved ? `${res.message}. ${res.moved} other passenger(s) told their new pickup time.` : res.message);
    } catch (err) { toast.error(err.message); } finally { setBusy(null); onChanged(); }
  };

  return (
    <div className="space-y-6 mb-6">
      {joiners.length > 0 && (
        <Section icon={CarFront} title="Wants to join a car" hint="The requester chose a planned car going their way. Adding re-plans that car's stops; others are told if their pickup time moves.">
          <div className="divide-y divide-gray-100">
            {joiners.map((l) => (
              <div key={l.key} className="py-3 flex flex-wrap items-center gap-3 text-sm">
                <span className="font-semibold text-blue-700">{l.request_number}</span>
                <span className="text-gray-800">{l.requester}</span>
                <span className="text-gray-600 flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{IST_DATE_TIME(l.at)}</span>
                <span className="text-gray-500 truncate max-w-xs">→ {l.to?.address?.split(',')[0]}</span>
                <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">wants to join {l.join.trip_number}</span>
                <div className="ml-auto flex items-center gap-2">
                  <TripTypeSelect value={joinTypes[l.request_id] || 'official'} className="px-2 py-1.5 border border-gray-300 rounded-lg text-sm"
                    onChange={(type) => setJoinTypes((t) => ({ ...t, [l.request_id]: type }))} />
                  <Button variant="primary" size="sm" loading={busy === l.key} disabled={!!busy} onClick={() => addToTrip(l)}>{busy === l.key ? 'Adding… re-planning the stops' : `Add to ${l.join.trip_number}`}</Button>
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {data.suggestions.length > 0 && (
        <Section icon={Users} title="Can share" hint="Journeys starting within 30 minutes of each other, each person travelling at most 20% (never over 5 km) more than alone.">
          <div className="grid gap-3 md:grid-cols-2">
            {data.suggestions.map((g) => (
              <div key={g.keys.join()} className="rounded-lg border border-blue-200 bg-blue-50/50 p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-gray-900">{g.keys.length} journeys · {g.seats} seat{g.seats === 1 ? '' : 's'}</span>
                  <span className="text-xs font-semibold text-green-700 flex items-center gap-1"><Leaf className="w-3.5 h-3.5" />saves {g.saved_km} km</span>
                </div>
                <ul className="text-sm space-y-1 mb-3">
                  {g.keys.map((k) => {
                    const l = byKey[k];
                    const info = g.plan.legs.find((x) => x.key === k);
                    return (
                      <li key={k} className="flex flex-wrap gap-x-2">
                        <span className="font-medium text-blue-700">{l?.request_number}</span>
                        <span className="text-gray-700">{l?.requester}</span>
                        <span className="text-gray-500">{LEG_LABEL[l?.leg]?.toLowerCase()} {IST_TIME(l?.at)}</span>
                        <span className="text-gray-500 truncate">→ {l?.to?.address?.split(',')[0]}</span>
                        {info && <span className="text-xs text-gray-500">+{info.extra_km} km</span>}
                      </li>
                    );
                  })}
                </ul>
                <Button variant="primary" size="sm" onClick={() => onPlan(g.keys)}>Plan this shared trip</Button>
              </div>
            ))}
          </div>
        </Section>
      )}

      {returns.length > 0 && (
        <Section icon={ArrowLeftRight} title="Returns to arrange" hint="Return journeys with no car yet. Plan the outward journey first; a return can share with others too.">
          <div className="divide-y divide-gray-100">
            {returns.map((l) => {
              const advice = data.wait_advice[l.request_id];
              const outOpen = !!byKey[`${l.request_id}:out`];
              return (
                <div key={l.key} className="py-3 flex flex-wrap items-center gap-3 text-sm">
                  <span className="font-semibold text-blue-700">{l.request_number}</span>
                  <span className="text-gray-800">{l.requester}</span>
                  <span className="text-gray-600 flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{IST_DATE_TIME(l.at)}</span>
                  <span className="text-gray-500 truncate max-w-xs">from {l.from?.address?.split(',')[0]}</span>
                  {advice && (
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${advice.overnight ? 'bg-purple-100 text-purple-800' : advice.wait ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-700'}`}>
                      {advice.overnight ? `Overnight return (${advice.reason})` : `Suggest: ${advice.wait ? 'car waits' : 'come back later'} (${advice.reason})`}
                    </span>
                  )}
                  <div className="ml-auto flex gap-2">
                    {outOpen ? (
                      <>
                        <Button variant="primary" size="sm" onClick={() => onPlan([`${l.request_id}:out`, l.key])}>Outward + wait</Button>
                        <Button variant="outline" size="sm" onClick={() => onPlan([`${l.request_id}:out`])}>Outward only</Button>
                      </>
                    ) : (
                      <Button variant="primary" size="sm" onClick={() => onPlan([l.key])}>Plan return</Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Section>
      )}

      {data.trips.length > 0 && (
        <Section icon={Route} title="Planned trips" hint="Trips planned here and not finished yet.">
          <div className="space-y-3">
            {data.trips.map((t) => {
              const st = TRIP_STATUS[t.status] || TRIP_STATUS.planned;
              const legById = Object.fromEntries(t.legs.map((l) => [l.id, l]));
              return (
                <div key={t.id} className="rounded-lg border border-gray-200 p-4">
                  <div className="flex flex-wrap items-center gap-3 mb-2">
                    <span className="font-bold text-gray-900">{t.trip_number}</span>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${st.cls}`}>{st.label}</span>
                    <span className="text-sm text-gray-700">{t.vehicle?.vehicle_number} · {t.driver?.full_name}</span>
                    <span className="text-sm text-gray-500">{t.trip_date?.split('-').reverse().join('/')} {t.start_time?.slice(0, 5)}</span>
                    {t.waits && <span className="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-800">car waits for return</span>}
                    {t.status === 'planned' && (
                      <button onClick={() => cancel(t)} disabled={busy === t.id} className="ml-auto text-sm text-red-600 hover:underline flex items-center gap-1">
                        <XCircle className="w-4 h-4" />Cancel trip
                      </button>
                    )}
                  </div>
                  <ol className="text-sm space-y-1">
                    {t.stops.map((s, i) => {
                      const leg = legById[s.leg_id];
                      const ls = LEG_STATUS[leg?.status] || LEG_STATUS.planned;
                      const Icon = s.kind === 'pickup' ? MapPin : Flag;
                      return (
                        <li key={s.id} className={`flex flex-wrap items-center gap-2 ${s.done_at ? 'text-gray-400' : ''}`}>
                          <span className="w-5 text-right text-xs text-gray-500">{i + 1}.</span>
                          <Icon className={`w-3.5 h-3.5 ${s.kind === 'pickup' ? 'text-green-600' : 'text-red-600'}`} />
                          <span>{s.kind === 'pickup' ? 'Pick up' : 'Drop'} {leg?.request?.user?.full_name}</span>
                          <span className="text-gray-500">({leg?.request?.request_number} {LEG_LABEL[leg?.leg]?.toLowerCase()})</span>
                          <span className="text-gray-500 truncate max-w-xs">{s.address?.split(',')[0]}</span>
                          <span className="text-xs text-gray-500">{IST_TIME(s.done_at || s.planned_at)}{s.done_at ? ' done' : ''}</span>
                          {s.kind === 'pickup' && <span className={`px-1.5 py-0.5 rounded text-[11px] ${ls.cls}`}>{ls.label}</span>}
                          {s.kind === 'pickup' && leg?.status === 'planned' && (
                            <button onClick={() => takeOff(t, leg)} disabled={busy === leg.id} className="text-gray-400 hover:text-red-600" title="Take off this trip (split)">
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })}
          </div>
        </Section>
      )}
    </div>
  );
};

export default SharedTripsPanel;
