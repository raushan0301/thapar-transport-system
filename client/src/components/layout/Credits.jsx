import React from 'react';
import { Link } from 'react-router-dom';

/**
 * The last lines of a page, with the link to the Developer page: on the home page, on every page
 * to sign in or create an account (also new ones), and on the dashboard of every role.
 */
const Credits = ({ dark = false, className = '' }) => (
  <footer className={`text-center text-sm ${dark ? 'text-gray-400' : 'text-gray-600'} ${className}`}>
    <p>© {new Date().getFullYear()} Thapar Institute of Engineering & Technology. All rights reserved.</p>
    <p className="mt-1">
      Designed and developed by{' '}
      <Link to="/developer" className={`font-semibold hover:underline ${dark ? 'text-white' : 'text-blue-700'}`}>Raushan Raj</Link>
    </p>
  </footer>
);

export default Credits;
