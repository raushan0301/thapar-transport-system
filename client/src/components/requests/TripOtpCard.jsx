import React, { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { supabase } from '../../services/supabase';

/**
 * The trip's OTP, shown to the person who requested it once a vehicle is assigned.
 * The driver needs it to start the trip. Only the requester (and admins) can read it.
 */
const TripOtpCard = ({ request, userId }) => {
  const [otp, setOtp] = useState(null);
  const waiting = request?.current_status === 'vehicle_assigned' && request.user_id === userId;

  useEffect(() => {
    if (!waiting) return;
    let alive = true;
    supabase.from('trip_otps').select('otp').eq('request_id', request.id).maybeSingle()
      .then(({ data }) => { if (alive) setOtp(data?.otp || null); });
    return () => { alive = false; };
  }, [waiting, request?.id]);

  if (!waiting || !otp) return null;

  return (
    <div className="mb-6 bg-indigo-50 border border-indigo-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div className="flex items-start gap-3">
        <KeyRound className="w-6 h-6 text-indigo-600 mt-0.5" />
        <div>
          <h2 className="text-lg font-bold text-gray-900">Your trip OTP</h2>
          <p className="text-sm text-gray-700 mt-1">
            Give this to your driver when the trip starts. They can't start the trip without it. Don't share it before.
          </p>
        </div>
      </div>
      <p className="text-4xl font-black tracking-[0.4em] text-indigo-700 select-all shrink-0">{otp}</p>
    </div>
  );
};

export default TripOtpCard;
