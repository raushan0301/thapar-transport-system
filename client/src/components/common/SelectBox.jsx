import React from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * A dropdown that is the same comfortable size in every browser. Safari on a Mac draws its
 * own thin dropdown and ignores height and padding unless `appearance-none` is set.
 */
const SelectBox = ({ children, ...props }) => (
  <div className="relative">
    <select {...props}
      className="appearance-none w-full min-h-[3rem] pl-4 pr-11 py-2.5 text-base text-gray-900 bg-white border-2 border-gray-300 rounded-lg truncate hover:border-gray-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200">
      {children}
    </select>
    <ChevronDown aria-hidden="true" className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500 pointer-events-none" />
  </div>
);

export default SelectBox;
