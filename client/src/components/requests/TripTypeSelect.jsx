import React from 'react';

/** Official or private: chosen by the transport office when it assigns the vehicle. */
const TripTypeSelect = ({ value, onChange, className = 'w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500' }) => (
  <select aria-label="Trip type" value={value} onChange={(e) => onChange(e.target.value)} className={className}>
    <option value="official">Official</option>
    <option value="private">Private</option>
  </select>
);

export default TripTypeSelect;
