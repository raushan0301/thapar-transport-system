import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import Button from '../common/Button';
import ResolveTripModal from './ResolveTripModal';

/** For the Admin: the problem the requester reported, with the button that settles it. */
const TripProblemCard = ({ request, role, onDone }) => {
  const [open, setOpen] = useState(false);
  if (role !== 'admin' || request?.current_status !== 'trip_disputed') return null;

  return (
    <>
      <div className="mb-6 bg-red-50 border border-red-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" /> The requester reported a problem
          </h2>
          {request.completion_issue && <p className="text-sm text-red-900 mt-1 break-words">"{request.completion_issue}"</p>}
          <p className="text-sm text-gray-700 mt-1">Check the driver's trip log below, then correct and complete the trip. The vehicle and driver stay booked until you do.</p>
        </div>
        <Button variant="danger" icon={CheckCircle2} onClick={() => setOpen(true)} className="shrink-0">Resolve &amp; Complete</Button>
      </div>
      {open && (
        <ResolveTripModal request={request} onClose={() => setOpen(false)}
          onDone={() => { setOpen(false); onDone?.(); }} />
      )}
    </>
  );
};

export default TripProblemCard;
