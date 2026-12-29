import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { X, ArrowUp, ArrowDown, MapPin, Flag, Plus, Trash2, Loader2, AlertTriangle, Check, Route } from 'lucide-react';
import toast from 'react-hot-toast';
import Button from '../common/Button';
import SelectBox from '../common/SelectBox';
import TripTypeChoice from '../requests/TripTypeChoice';
import DriverSelect from './DriverSelect';
import SameRouteAlert from './SameRouteAlert';
import { planSharedTrip, createSharedTrip, IST_DATE_TIME, LEG_LABEL } from '../../services/sharedTripsApi';

// Within the limits for sharing: extra km, pickup time and length of the ride
const fine = (info) => info.within_limit && info.late_minutes <= 30 && !(info.held_minutes > 30);

// "45 min", or "18 h" for long waits
const rideDelay = (min) => (min >= 120 ? `${Math.round(min / 60)} h` : `${min} min`);

/**
 * "Assign Vehicle": plans one trip. Which journeys ride together, the stop order (best order suggested,
 * the Admin can move stops), the vehicle and the driver. Shows each person's extra km
 * against their limit, how late their pickup is and how much longer their ride takes.
 */
const TripPlanModal = ({ initialKeys, initialTypes = {}, open, sameRoute = {}, vehicles, drivers, onClose, onCreated, onReplan }) => {
  const [keys, setKeys] = useState(initialKeys);
  const [order, setOrder] = useState(null); // null = let the planner choose
  const [plan, setPlan] = useState(null);
  const [seatsNote, setSeatsNote] = useState(null);
  const [taken, setTaken] = useState({ vehicles: {}, drivers: {} }); // not free at the time of this trip
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [vehicleId, setVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [adding, setAdding] = useState('');
  const [tripTypes, setTripTypes] = useState(initialTypes); // by request id; official unless changed

  const byKey = useMemo(() => Object.fromEntries(open.map((l) => [l.key, l])), [open]);

  const refresh = useCallback(async (nextKeys, nextOrder, nextVehicle) => {
    if (!nextKeys.length) { setPlan(null); return; }
    setBusy(true);
    setError(null);
    try {
      const res = await planSharedTrip(nextKeys, { order: nextOrder || undefined, vehicleId: nextVehicle || undefined });
      setPlan(res.plan);
      setSeatsNote(res.seats_note);
      setTaken(res.taken);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { refresh(keys, order, vehicleId); }, [keys, order, vehicleId, refresh]);

  const move = (index, dir) => {
    const stops = plan.stops.map((s) => ({ key: s.key, kind: s.kind }));
    const j = index + dir;
    if (j < 0 || j >= stops.length) return;
    [stops[index], stops[j]] = [stops[j], stops[index]];
    setOrder(stops);
  };

  const addLeg = () => {
    if (!adding) return;
    setKeys((k) => [...k, adding]);
    setOrder(null);
    setAdding('');
  };
  const removeKey = (key) => {
    setKeys((k) => k.filter((x) => x !== key));
    setOrder(null);
  };

  const create = async () => {
    if (!vehicleId) return toast.error('Choose a vehicle');
    if (!driverId) return toast.error('Choose a driver');
    setSaving(true);
    try {
      const res = await createSharedTrip({
        legs: keys, order: order || undefined, vehicleId, driverId,
        tripTypes: Object.fromEntries(outwards.map((l) => [l.request_id, tripTypes[l.request_id] || 'official'])),
      });
      toast.success(`Vehicle assigned on trip ${res.trip.trip_number}`);
      (res.notes || []).forEach((n) => toast(n, { icon: '⚠️' }));
      onCreated();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const addable = open.filter((l) => !keys.includes(l.key)
    // A return can join only with (or after) its outward journey
    && (l.leg === 'out' || keys.includes(`${l.request_id}:out`) || l.current_status === 'vehicle_assigned' || l.current_status === 'in_progress'));
  const seats = vehicles.find((v) => v.id === vehicleId);
  const legInfo = Object.fromEntries((plan?.legs || []).map((l) => [l.key, l]));
  // Shared means different requests in one car, not one person's outward and return
  const people = new Set(keys.map((k) => byKey[k]?.request_id || k)).size;
  const shared = people > 1;
  const outwards = keys.map((k) => byKey[k]).filter((l) => l?.leg === 'out');
  // Planned cars going the same way as the one request being given a car
  const alone = outwards.length === 1 && !shared ? outwards[0] : null;
  const alreadyGoing = (alone && sameRoute[alone.key]) || [];
  // The driver's licence has to last until the final stop
  const lastStop = plan?.stops?.[plan.stops.length - 1]?.planned_at;
  const lastDay = lastStop && new Date(lastStop).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto">
        <div className="p-5 border-b border-gray-200 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-gray-900">{shared ? 'Assign Vehicle (shared trip)' : 'Assign Vehicle'}</h2>
            <p className="text-sm text-gray-600 mt-1">One run of the car, campus to campus. {shared ? 'Each passenger gives the driver their own OTP.' : 'The passenger gives the driver their OTP.'}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-6 h-6" /></button>
        </div>

        <div className="p-5 space-y-5">
          {alreadyGoing.length > 0 && (
            <SameRouteAlert trips={alreadyGoing} request={alone} tripType={tripTypes[alone.request_id] || 'official'}
              hasReturn={open.some((l) => l.key === `${alone.request_id}:return`)}
              onAdded={onCreated} onReplan={(trip) => onReplan([...trip.keys, ...keys])} />
          )}

          {/* Journeys on this trip */}
          <div>
            <h3 className="font-semibold text-gray-900 mb-2">{shared ? `Passengers (${people})` : `Journeys (${keys.length})`}</h3>
            <div className="space-y-2">
              {keys.map((k) => {
                const l = byKey[k];
                const info = legInfo[k];
                return (
                  <div key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-gray-200 px-3 py-2 text-sm">
                    <span className="font-semibold text-blue-700">{l?.request_number || k}</span>
                    <span className="px-2 py-0.5 rounded-full bg-gray-100 text-xs font-medium">{LEG_LABEL[l?.leg] || ''}</span>
                    <span className="text-gray-800">{l?.requester}</span>
                    <span className="text-gray-500">{l?.persons} person{l?.persons === 1 ? '' : 's'}</span>
                    {l && !l.share_ok && shared && <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-medium">Did not agree to share</span>}
                    {info && (shared || !fine(info)) && (
                      <span className={`text-xs ${fine(info) ? 'text-gray-600' : 'text-red-600 font-semibold'}`}>
                        alone {info.solo_km} km · rides {info.ride_km} km · extra {info.extra_km}/{info.allowed_extra_km} km
                        {info.late_minutes > 0 ? ` · pickup ${info.late_minutes} min late` : ''}
                        {info.held_minutes > 30 ? ` · ride ${rideDelay(info.held_minutes)} longer than alone` : ''}
                      </span>
                    )}
                    {keys.length > 1 && (
                      <button onClick={() => removeKey(k)} className="ml-auto text-gray-400 hover:text-red-600" title="Take off this trip"><Trash2 className="w-4 h-4" /></button>
                    )}
                  </div>
                );
              })}
            </div>
            {addable.length > 0 && (
              <div className="flex gap-2 mt-3">
                <select value={adding} onChange={(e) => setAdding(e.target.value)} className="flex-1 min-w-0 px-3 py-2 border border-gray-300 rounded-lg text-sm">
                  <option value="">Add another journey to this car…</option>
                  {addable.map((l) => (
                    <option key={l.key} value={l.key}>
                      {l.request_number} · {LEG_LABEL[l.leg]} · {l.requester} · {IST_DATE_TIME(l.at)} · {l.to?.address?.split(',')[0] || ''}{l.share_ok ? '' : ' (no sharing)'}
                    </option>
                  ))}
                </select>
                <Button variant="outline" size="sm" onClick={addLeg} disabled={!adding}><Plus className="w-4 h-4 mr-1" />Add</Button>
              </div>
            )}
          </div>

          {/* Stops */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-semibold text-gray-900 flex items-center gap-2"><Route className="w-4 h-4" /> Stops in order</h3>
              <div className="flex items-center gap-3 text-sm">
                {busy && <Loader2 className="w-4 h-4 animate-spin text-gray-400" />}
                {plan && <span className="text-gray-700">Total {plan.total_km} km</span>}
                {order && <button onClick={() => setOrder(null)} className="text-blue-600 hover:underline text-xs font-semibold">Use best order</button>}
              </div>
            </div>
            {error && <p className="text-sm text-red-600 mb-2 flex items-center gap-1"><AlertTriangle className="w-4 h-4" />{error}</p>}
            {plan?.estimated && <p className="text-xs text-amber-700 mb-2">The road-route service did not answer, so distances are estimates.</p>}
            {plan && !plan.ok && (
              <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-2">
                Someone travels more than their limit, is picked up over 30 minutes late, or rides over 30 minutes longer than alone. You can still plan it.
              </p>
            )}
            <ol className="space-y-1.5">
              {(plan?.stops || []).map((s, i) => {
                const l = byKey[s.key];
                const Icon = s.kind === 'pickup' ? MapPin : Flag;
                return (
                  <li key={`${s.key}-${s.kind}`} className="flex items-center gap-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
                    <span className="w-6 h-6 shrink-0 rounded-full bg-gray-800 text-white text-xs flex items-center justify-center">{i + 1}</span>
                    <Icon className={`w-4 h-4 shrink-0 ${s.kind === 'pickup' ? 'text-green-600' : 'text-red-600'}`} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-gray-900">
                        {s.kind === 'pickup' ? 'Pick up' : 'Drop'} {l?.requester || ''} <span className="text-gray-500 font-normal">({l?.request_number} {LEG_LABEL[s.leg]?.toLowerCase()})</span>
                      </p>
                      <p className="text-xs text-gray-500 truncate">{s.address || `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}`}</p>
                    </div>
                    <span className="text-xs text-gray-700 whitespace-nowrap">{IST_DATE_TIME(s.planned_at)}</span>
                    {/* One journey has only one order: pickup, then drop */}
                    {keys.length > 1 && (
                      <div className="flex flex-col">
                        <button onClick={() => move(i, -1)} disabled={i === 0} className="text-gray-400 hover:text-gray-800 disabled:opacity-30"><ArrowUp className="w-3.5 h-3.5" /></button>
                        <button onClick={() => move(i, 1)} disabled={i === plan.stops.length - 1} className="text-gray-400 hover:text-gray-800 disabled:opacity-30"><ArrowDown className="w-3.5 h-3.5" /></button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Trip type, for each request whose outward journey is on this trip */}
          {outwards.length > 0 && (
            <div className="rounded-lg border-2 border-blue-200 bg-blue-50 p-4">
              <h3 className="font-semibold text-gray-900">Trip type <span className="text-red-500">*</span></h3>
              <p className="text-sm text-gray-600 mt-0.5 mb-3">
                {outwards.some((l) => initialTypes[l.request_id]) ? 'Chosen before for this request. You can change it.' : 'Official is chosen unless you change it.'}
              </p>
              <div className="space-y-3">
                {outwards.map((l) => (
                  <div key={l.key} className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2 items-center">
                    <p className="text-sm text-gray-800"><span className="font-semibold text-blue-700">{l.request_number}</span> · {l.requester}</p>
                    <TripTypeChoice value={tripTypes[l.request_id] || 'official'} label={`Trip type for ${l.request_number}`}
                      onChange={(type) => setTripTypes((t) => ({ ...t, [l.request_id]: type }))} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Vehicle and driver */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-base font-semibold text-gray-900 mb-1.5">Vehicle <span className="text-red-500">*</span></label>
              <SelectBox aria-label="Vehicle" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
                <option value="">-- Select a vehicle --</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id} disabled={!!taken.vehicles[v.id] || (plan && (v.capacity - 1) < plan.peak_seats)}>
                    {v.vehicle_number} · {v.vehicle_type} · {v.capacity - 1} seat{v.capacity - 1 === 1 ? '' : 's'}
                    {plan && (v.capacity - 1) < plan.peak_seats ? ' (too small)' : taken.vehicles[v.id] ? ` (${taken.vehicles[v.id]})` : ''}
                  </option>
                ))}
              </SelectBox>
              {plan && <p className="text-xs text-gray-500 mt-1">Needs {plan.peak_seats} seat{plan.peak_seats === 1 ? '' : 's'} at most{seats ? `; this vehicle has ${seats.capacity - 1}` : ''}.</p>}
              {vehicleId && taken.vehicles[vehicleId] && <p role="alert" className="text-sm font-medium text-red-700 mt-1">This vehicle is {taken.vehicles[vehicleId]}. Choose another one.</p>}
              {vehicles.every((v) => taken.vehicles[v.id]) && <p className="text-xs text-red-600 mt-1">No vehicle is free at this time.</p>}
              {seatsNote && <p className="text-xs text-red-600 mt-1">{seatsNote}</p>}
            </div>
            <div>
              <label className="block text-base font-semibold text-gray-900 mb-1.5">Driver <span className="text-red-500">*</span></label>
              <DriverSelect drivers={drivers} value={driverId} onChange={setDriverId} tripDate={lastDay} taken={taken.drivers} />
              {drivers.every((d) => taken.drivers[d.id]) && <p className="text-xs text-red-600 mt-1">No driver with an app account is free at this time.</p>}
            </div>
          </div>
        </div>

        <div className="p-5 border-t border-gray-200 flex justify-end gap-3">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={create} disabled={saving || busy || !plan || !!error || !!taken.vehicles[vehicleId] || !!taken.drivers[driverId]}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Check className="w-4 h-4 mr-2" />}
            Assign Vehicle
          </Button>
        </div>
      </div>
    </div>
  );
};

export default TripPlanModal;
