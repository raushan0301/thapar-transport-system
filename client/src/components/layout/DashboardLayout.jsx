import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import Credits from './Credits';
import Navbar from './Navbar';
import Sidebar from './Sidebar';

const DashboardLayout = ({ children }) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { pathname } = useLocation();

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar onMenuClick={() => setSidebarOpen(!sidebarOpen)} />
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      {/* Main Content */}
      <main className="lg:ml-72 pt-16 min-h-screen flex flex-col">
        <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {children}
        </div>
        {pathname === '/dashboard' && <Credits className="mt-auto border-t border-gray-200 px-4 py-6" />}
      </main>
    </div>
  );
};

export default DashboardLayout;
