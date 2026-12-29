import React from 'react';
import { AlertTriangle } from 'lucide-react';
import SelectBox from '../common/SelectBox';
import { formatDate } from '../../utils/helpers';

const istDate = (when) => new Date(when).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD

/**
 * What the Admin should know about a driver's licence, or null when it is fine.
 * A licence is valid through its expiry date. `tripDate` (YYYY-MM-DD) is the last day of the trip.
 */
export const licenceRemark = (driver, tripDate) => {
  if (!driver) return null;
  const expiry = driver.license_expiry;
  if (!expiry) return { short: 'DL expiry date missing', text: 'No driving licence expiry date is saved for this driver.', serious: false };
  const on = formatDate(expiry);
  if (expiry < istDate(Date.now())) return { short: `DL EXPIRED ${on}`, text: `Driving licence expired on ${on}.`, serious: true };
  if (tripDate && expiry < tripDate) return { short: `DL expires ${on}, before the trip ends`, text: `Driving licence expires on ${on}, before this trip ends.`, serious: true };
  return null;
};

/**
 * Driver list for assigning a trip. Licence problems are shown as remarks only. taken: drivers
 * who are not free at that time, { id: why }; they can't be chosen.
 */
const DriverSelect = ({ drivers, value, onChange, tripDate, taken = {} }) => {
  const remark = licenceRemark(drivers.find((d) => d.id === value), tripDate);
  return (
    <>
      <SelectBox aria-label="Driver" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">-- Select a driver --</option>
        {drivers.map((d) => {
          const r = licenceRemark(d, tripDate);
          // The red circle shows red even where the browser ignores colours inside a list
          return (
            <option key={d.id} value={d.id} disabled={!!taken[d.id]} style={r?.serious ? { color: '#dc2626' } : undefined}>
              {d.full_name} ({d.phone}){r ? ` ${r.serious ? '🔴' : '⚠️'} ${r.short}` : ''}{taken[d.id] ? ` (${taken[d.id]})` : ''}
            </option>
          );
        })}
      </SelectBox>
      {value && taken[value] && <p role="alert" className="mt-2 text-sm font-medium text-red-700">This driver is {taken[value]}. Choose another one.</p>}
      {remark && (
        <p role="alert" className={`mt-2 flex items-start gap-2 text-sm font-medium rounded-lg border p-2.5 ${remark.serious ? 'text-red-700 bg-red-50 border-red-200' : 'text-amber-700 bg-amber-50 border-amber-200'}`}>
          <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{remark.text}</span>
        </p>
      )}
    </>
  );
};

export default DriverSelect;
