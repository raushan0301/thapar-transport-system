import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const Pagination = ({ page, pageSize, total, onPageChange, label = 'results' }) => {
  if (total === 0) return null;

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = page * pageSize + 1;
  const last = Math.min(total, (page + 1) * pageSize);
  const button =
    'inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed';

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 text-sm text-gray-600">
      <p>
        Showing <span className="font-medium text-gray-900">{first}–{last}</span> of{' '}
        <span className="font-medium text-gray-900">{total}</span> {label}
      </p>
      {pages > 1 && (
        <div className="flex items-center gap-2">
          <button type="button" className={button} disabled={page === 0} onClick={() => onPageChange(page - 1)}>
            <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            Previous
          </button>
          <span className="px-2">
            Page {page + 1} of {pages}
          </span>
          <button type="button" className={button} disabled={page >= pages - 1} onClick={() => onPageChange(page + 1)}>
            Next
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
};

export default Pagination;
