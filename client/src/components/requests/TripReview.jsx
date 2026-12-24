import React, { useState } from 'react';
import { CheckCircle2, AlertTriangle, X } from 'lucide-react';
import toast from 'react-hot-toast';
import Button from '../common/Button';
import api from '../../services/api';
import { tripChanged } from '../../utils/tripEvents';

/**
 * Shown to the person who requested a trip once the driver has finished it.
 * Confirming closes the trip and frees the driver and vehicle; reporting a
 * problem sends it to the Transport Office.
 */
const TripReview = ({ request, userId, onDone }) => {
  const [busy, setBusy] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [note, setNote] = useState('');

  if (request?.current_status !== 'travel_completed' || request.user_id !== userId) return null;

  const distance = request.total_distance
    ?? (request.closing_meter != null && request.opening_meter != null
      ? request.closing_meter - request.opening_meter
      : null);

  const send = async (path, body, success) => {
    setBusy(true);
    try {
      await api.post(`/requests/${request.id}/${path}`, body);
      toast.success(success);
      setShowReport(false);
      tripChanged();
      onDone?.();
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => send('confirm-trip', {}, 'Trip confirmed. Thank you!');
  const report = () => {
    if (!note.trim()) {
      toast.error('Please describe the problem');
      return;
    }
    send('report-trip-problem', { note: note.trim() }, 'Problem reported to the Transport Office');
  };

  return (
    <>
      <div className="mb-6 bg-amber-50 border border-amber-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Please confirm your trip</h2>
          <p className="text-sm text-gray-700 mt-1">
            The driver has finished this trip{distance != null ? ` (${distance} km)` : ''}. Check the driver's trip log below,
            then confirm it. The vehicle and driver stay booked until you do.
          </p>
        </div>
        <div className="flex gap-3 shrink-0">
          <Button variant="ghost" icon={AlertTriangle} onClick={() => { setNote(''); setShowReport(true); }} disabled={busy}
            className="text-red-600 hover:bg-red-50">
            Report a Problem
          </Button>
          <Button variant="success" icon={CheckCircle2} onClick={confirm} loading={busy && !showReport} disabled={busy}>
            Confirm Trip Completed
          </Button>
        </div>
      </div>

      {showReport && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full">
            <div className="p-6 border-b border-gray-200 flex items-center justify-between">
              <h2 className="text-2xl font-bold text-gray-900">Report a Problem</h2>
              <button onClick={() => setShowReport(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-6 h-6" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-gray-600">
                Tell the Transport Office what's wrong, for example the distance or the trip details. They will sort it out and complete the trip.
              </p>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={4}
                maxLength={1000}
                placeholder="e.g. The distance looks too high; the trip was about 40 km"
                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
              />
              <div className="flex justify-end gap-3">
                <Button variant="ghost" onClick={() => setShowReport(false)} disabled={busy}>Cancel</Button>
                <Button variant="danger" onClick={report} loading={busy} disabled={busy}>Send to Transport Office</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default TripReview;
