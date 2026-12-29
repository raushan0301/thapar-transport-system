import React from 'react';

/** A bar that stays at the bottom of the screen, with room under the page, so that it never hides the page's end. */
const BottomBar = ({ layer = 'z-40', children }) => (
  <>
    <div className="h-32 sm:h-24 bg-gray-50" aria-hidden="true" />
    <div className={`fixed bottom-0 inset-x-0 ${layer} px-3 pb-3 pointer-events-none`}>{children}</div>
  </>
);

export default BottomBar;
