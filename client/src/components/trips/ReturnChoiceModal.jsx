import React from 'react';
import { X, ArrowRight, ArrowLeftRight, Lightbulb } from 'lucide-react';
import { IST_DATE_TIME } from '../../services/sharedTripsApi';

/**
 * Asked after "Assign Vehicle" on a request with a return journey: does the car wait and bring
 * them back, or only take them there? Shows what each means and which one is suggested.
 */
const ReturnChoiceModal = ({ outward, back, advice, onChoose, onClose }) => {
  const options = [
    {
      title: 'Outward + wait', icon: ArrowLeftRight, keys: [outward.key, back.key], suggested: advice?.wait === true,
      remark: 'The same car waits there and brings them back.',
    },
    {
      title: 'Outward only', icon: ArrowRight, keys: [outward.key], suggested: advice?.wait === false,
      remark: 'The car only drops them. Plan the return later on this page.',
    },
  ];
  const suggestion = advice && (advice.overnight
    ? "The return is on a later day, so it's your call. The night charge applies if the car stays."
    : `Suggested: ${advice.wait ? 'Outward + wait' : 'Outward only'}, because ${advice.reason}.`);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="return-choice-title" className="bg-white rounded-xl shadow-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto">
        <div className="p-5 border-b border-gray-200 flex items-start justify-between gap-3">
          <div>
            <h2 id="return-choice-title" className="text-2xl font-bold text-gray-900">Should the car wait for the return?</h2>
            <p className="text-sm text-gray-600 mt-1">{outward.request_number} · {outward.requester}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-600"><X className="w-6 h-6" /></button>
        </div>

        <div className="p-5 space-y-4">
          <div className="text-sm text-gray-700 space-y-1">
            <p><span className="text-gray-500">Outward:</span> {IST_DATE_TIME(outward.at)}, to {outward.to?.address?.split(',')[0]}</p>
            <p><span className="text-gray-500">Return:</span> {IST_DATE_TIME(back.at)}, from {back.from?.address?.split(',')[0]}</p>
          </div>

          {suggestion && (
            <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <Lightbulb className="w-4 h-4 mt-0.5 shrink-0" />{suggestion}
            </p>
          )}

          {options.map(({ title, icon: Icon, keys, suggested, remark }) => (
            <button key={title} onClick={() => onChoose(keys)}
              className={`w-full text-left rounded-lg border-2 p-4 flex items-start gap-3 transition-colors hover:border-blue-500 hover:bg-blue-50 focus:outline-none focus:ring-2 focus:ring-blue-500 ${suggested ? 'border-blue-500' : 'border-gray-200'}`}>
              <Icon className="w-5 h-5 mt-0.5 shrink-0 text-blue-600" />
              <span>
                <span className="flex flex-wrap items-center gap-2 font-semibold text-gray-900">
                  {title}
                  {suggested && <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">Suggested</span>}
                </span>
                <span className="block text-sm text-gray-600 mt-0.5">{remark}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ReturnChoiceModal;
