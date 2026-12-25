import React from 'react';
import { Phone } from 'lucide-react';

/** A number the driver can tap to call. Shows nothing if no usable number was given. */
const CallLink = ({ label, phone }) => {
  const number = String(phone || '').replace(/[^\d+]/g, '');
  if (number.replace(/\D/g, '').length < 7) return null;
  return (
    <a href={`tel:${number}`} className="inline-flex items-center gap-1.5 py-1 text-xs font-semibold text-blue-600 hover:underline">
      <Phone className="w-3.5 h-3.5 shrink-0" />Call {label} · {phone}
    </a>
  );
};

export default CallLink;
