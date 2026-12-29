import React, { useState, useEffect, useRef } from 'react';
import { NavLink } from 'react-router-dom';
import {
  Radar,
  Search,
  Home,
  FileText,
  Clock,
  CheckCircle,
  XCircle,
  Car,
  Users,
  Settings,
  FileSpreadsheet,
  Shield,
  UserCheck,
  Truck,
  Info,
  Smartphone,
  Building
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ROLES } from '../../utils/constants';
import { supabase } from '../../services/supabase';
import useAutoRefresh from '../../utils/useAutoRefresh';

const Sidebar = ({ isOpen, onClose }) => {
  const { user, profile, loading } = useAuth();
  const [counts, setCounts] = useState({
    headPending: 0,
    adminPending: 0,
    vehicleAssignment: 0,
    tripProblems: 0,
    registrarPending: 0
  });

  // Badge numbers for the current role. Kept in a ref so the auto refresh below
  // always calls the latest version.
  const fetchCountsRef = useRef(() => {});

  useEffect(() => {
    if (!profile || !user) return;

    const fetchCounts = async () => {
      try {
        if (profile.role === ROLES.HEAD) {
          const { count } = await supabase
            .from('transport_requests')
            .select('*', { count: 'exact', head: true })
            .eq('current_status', 'pending_head')
            .or(`head_id.eq.${user.id},custom_head_email.eq.${user.email}`);
            
          setCounts(prev => ({ ...prev, headPending: count || 0 }));
        }

        if (profile.role === ROLES.ADMIN) {
          const { count: vehicleCount } = await supabase.from('transport_requests').select('*', { count: 'exact', head: true }).eq('current_status', 'approved_awaiting_vehicle');
          const { count: problemCount } = await supabase.from('transport_requests').select('*', { count: 'exact', head: true }).eq('current_status', 'trip_disputed');
          
          setCounts(prev => ({
            ...prev,
            vehicleAssignment: vehicleCount || 0,
            tripProblems: problemCount || 0
          }));
        }

        if (profile.role === ROLES.REGISTRAR) {
          const { count } = await supabase.from('transport_requests').select('*', { count: 'exact', head: true }).eq('current_status', 'pending_registrar');
          setCounts(prev => ({ ...prev, registrarPending: count || 0 }));
        }
      } catch (err) {
        console.error('Failed to fetch counts:', err);
      }
    };

    fetchCountsRef.current = fetchCounts;
    fetchCounts();

    const channel = supabase.channel('sidebar_counts')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transport_requests' }, () => {
        fetchCounts();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [profile, user]);

  // Where the database doesn't send live changes, check every 30 seconds
  useAutoRefresh(() => fetchCountsRef.current(), Boolean(profile && user));

  // Wait for profile to load
  if (loading || !profile) {
    return null; // Don't show sidebar until profile is loaded
  }

  // Navigation items based on role
  const getNavItems = () => {
    const role = profile?.role;

    const commonItems = [
      { name: 'Dashboard', path: '/dashboard', icon: Home },
    ];

    if (role === ROLES.USER) {
      return [
        ...commonItems,
        { name: 'New Request', path: '/new-request', icon: FileText },
        { name: 'My Requests', path: '/my-requests', icon: Clock },
      ];
    }

    if (role === ROLES.HEAD) {
      return [
        ...commonItems,
        { name: 'New Request', path: '/new-request', icon: FileText },
        { name: 'My Requests', path: '/my-requests', icon: Clock },
        { name: 'Pending Approvals', path: '/head/pending', icon: CheckCircle, badge: counts.headPending },
        { name: 'Approval History', path: '/head/history', icon: XCircle },
      ];
    }

    if (role === ROLES.ADMIN) {
      return [
        // Trips with a reported problem are settled on the dashboard
        { name: 'Dashboard', path: '/dashboard', icon: Home, badge: counts.tripProblems },
        { name: 'New Request', path: '/new-request', icon: FileText },
        { name: 'My Requests', path: '/my-requests', icon: Clock },
        { name: 'Vehicle Assignment', path: '/admin/vehicle-assignment', icon: Car, badge: counts.vehicleAssignment },
        { name: 'Live Fleet', path: '/admin/live-fleet', icon: Radar },
        { name: 'Find TR / TP', path: '/admin/find', icon: Search },
        { name: 'Vehicle Management', path: '/admin/vehicles', icon: Car },
        { name: 'User Management', path: '/admin/users', icon: Users },
        { name: 'Departments', path: '/admin/departments', icon: Building },
        { name: 'Rate Settings', path: '/admin/rates', icon: Settings },
        { name: 'Export Data', path: '/admin/export', icon: FileSpreadsheet },
        { name: 'Audit Logs', path: '/admin/audit', icon: Shield },
      ];
    }

    if (role === ROLES.REGISTRAR) {
      return [
        ...commonItems,
        { name: 'New Request', path: '/new-request', icon: FileText },
        { name: 'My Requests', path: '/my-requests', icon: Clock },
        { name: 'Pending Approvals', path: '/registrar/pending', icon: CheckCircle, badge: counts.registrarPending },
        { name: 'Approval History', path: '/registrar/history', icon: XCircle },
      ];
    }

    if (role === ROLES.DRIVER) {
      return [
        { name: 'Dashboard', path: '/dashboard', icon: Home },
        { name: 'My Assignments', path: '/driver/assignments', icon: Truck },
        { name: 'My Profile', path: '/profile', icon: UserCheck },
        ...(window.Capacitor?.isNativePlatform?.()
          ? [{ name: 'App Setup', path: '/driver/app-setup', icon: Settings }, { name: 'App Updates', path: '/driver-app', icon: Smartphone }]
          : [{ name: 'Get the Driver App', path: '/driver-app', icon: Smartphone }]),
      ];
    }

    return commonItems;
  };

  const navItems = [...getNavItems(), { name: 'Developer', path: '/developer', icon: Info }];

  return (
    <>
      {/* Mobile Overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-40 lg:hidden"
          onClick={onClose}
        ></div>
      )}

      {/* Sidebar */}
      <aside
        className={`fixed top-16 left-0 h-[calc(100vh-4rem)] bg-white border-r border-gray-200 transition-transform duration-300 z-40 ${isOpen ? 'translate-x-0' : '-translate-x-full'
          } lg:translate-x-0 w-72`}
      >
        <div className="h-full overflow-y-auto py-4">
          <nav className="px-3 space-y-1">
            {navItems.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                onClick={onClose}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${isActive
                    ? 'bg-blue-50 text-blue-600'
                    : 'text-gray-700 hover:bg-gray-100'
                  }`
                }
              >
                <item.icon className="w-5 h-5 shrink-0" />
                <span className="font-medium flex-1 truncate text-[15px]">{item.name}</span>
                {item.badge > 0 && (
                  <span className="shrink-0 bg-red-500 text-white text-xs font-bold px-2 py-0.5 rounded-full min-w-[1.5rem] inline-flex items-center justify-center shadow-sm">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;