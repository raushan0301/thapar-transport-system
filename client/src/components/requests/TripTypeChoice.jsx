import React, { useId } from 'react';
import { Check } from 'lucide-react';

const TYPES = [['official', 'Official'], ['private', 'Private']];

/**
 * Official or private: chosen by the transport office when it assigns the vehicle. Both are
 * always in view, so the one chosen is not missed. `label` names the choice for screen readers.
 */
const TripTypeChoice = ({ value, onChange, label = 'Trip type', small = false }) => {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={`grid grid-cols-2 gap-2 ${small ? '' : 'w-full'}`}>
      {TYPES.map(([type, text]) => {
        const chosen = value === type;
        return (
          <label key={type} className={`relative flex items-center justify-center gap-1.5 rounded-lg border-2 font-semibold cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-offset-1 focus-within:ring-blue-500
            ${small ? 'px-3 py-1.5 text-sm' : 'min-h-[3rem] px-4 text-base'}
            ${chosen ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-300 text-gray-700 hover:border-blue-400'}`}>
            <input type="radio" name={name} value={type} checked={chosen} onChange={() => onChange(type)} className="sr-only" />
            {chosen && <Check className="w-4 h-4 shrink-0" strokeWidth={3} />}{text}
          </label>
        );
      })}
    </div>
  );
};

export default TripTypeChoice;
