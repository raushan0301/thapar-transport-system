import React from 'react';
import { Timer } from 'lucide-react';
import { EVENT_TYPES } from '../../utils/auditEvents';

// How one event of utils/auditEvents.js looks, on the Audit Logs and Find pages.

const IST = { timeZone: 'Asia/Kolkata' };
export const clock = (at) => new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, ...IST });
export const dateTime = (at) => `${new Date(at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', ...IST })}, ${clock(at)}`;

const COLOURS = {
  blue: 'bg-blue-100 text-blue-800', green: 'bg-green-100 text-green-800', red: 'bg-red-100 text-red-800', teal: 'bg-teal-100 text-teal-800',
  amber: 'bg-amber-100 text-amber-900', indigo: 'bg-indigo-100 text-indigo-800', purple: 'bg-purple-100 text-purple-800', gray: 'bg-gray-200 text-gray-800',
};
export const nameOf = (type) => EVENT_TYPES[type]?.[0] || type.replace(/_/g, ' ');
export const EventBadge = ({ type }) => (
  <span className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${COLOURS[EVENT_TYPES[type]?.[1]] || COLOURS.gray}`}>{nameOf(type)}</span>
);
export const Took = ({ event }) => (event.took ? (
  <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap" title="Time since the step before">
    <Timer className="w-3 h-3" />{event.took}
  </span>
) : null);
export const By = ({ event }) => <><strong>{event.actor || '—'}</strong><span className="capitalize text-gray-500 text-xs"> ({event.role})</span></>;

/** Events in the order they happened. showRequest: also say which request each one is about. */
export const EventRows = ({ events, showRequest = false }) => (
  <ol className="space-y-2">
    {events.map((e) => (
      <li key={e.id} className="bg-white rounded-lg border border-gray-200 p-3 flex flex-wrap items-start gap-3">
        <EventBadge type={e.type} />
        <div className="flex-1 min-w-[12rem] text-sm text-gray-800">
          <By event={e} /> <Took event={e} />
          {showRequest && e.request && <span className="ml-2 text-xs font-semibold text-blue-700">{e.request.request_number}</span>}
          {e.detail && <p className="text-xs text-gray-600 mt-0.5 break-words">{e.detail}</p>}
        </div>
        <span className="text-xs text-gray-600 whitespace-nowrap">{dateTime(e.at)}</span>
      </li>
    ))}
  </ol>
);
