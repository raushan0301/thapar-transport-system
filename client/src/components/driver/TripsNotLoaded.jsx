import React from 'react';
import { WifiOff, RefreshCcw } from 'lucide-react';

/** Shown when the driver's trips could not be loaded, which is not the same as an account that isn't linked. */
const TripsNotLoaded = ({ onRetry }) => (
  <div role="alert" className="bg-white border border-gray-200 rounded-2xl p-8 text-center">
    <WifiOff className="w-10 h-10 text-gray-400 mx-auto mb-3" />
    <p className="font-bold text-gray-900">Your trips could not be loaded</p>
    <p className="text-sm text-gray-600 mt-1">Check your internet and try again. Your account and trips are safe.</p>
    <button type="button" onClick={onRetry}
      className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 text-white rounded-xl font-semibold">
      <RefreshCcw className="w-4 h-4" /> Try again
    </button>
  </div>
);

export default TripsNotLoaded;
