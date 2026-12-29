import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

/** The logo above a sign-in form, with the way back to the home page. */
const HomeLink = () => (
  <div className="mb-6 text-center">
    <Link to="/" className="inline-block"><img src="/images/ttms-logo.png" alt="TTMS home" className="h-[60px] object-contain" /></Link>
    <div>
      <Link to="/" className="mt-1 inline-flex items-center gap-1.5 font-medium text-gray-700 hover:text-blue-700">
        <ArrowLeft className="w-4 h-4" aria-hidden="true" />Back to home page
      </Link>
    </div>
  </div>
);

export default HomeLink;
