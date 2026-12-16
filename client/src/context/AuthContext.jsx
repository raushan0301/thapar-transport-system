import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { supabase } from '../services/supabase';
import toast from 'react-hot-toast';
import { getCachedProfile, setCachedProfile } from '../utils/profileCache';

const AuthContext = createContext({});

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const profileRequest = useRef(null);

  useEffect(() => {
    let mounted = true;
    let timeoutId;

    // Keep the same object while it's the same person. Supabase re-sends SIGNED_IN every
    // time the tab regains focus, and a new object would make every page reload its data.
    const keepUser = (next) => setUser((prev) => (prev?.id === next.id ? prev : next));

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session?.user) {
        keepUser(session.user);
        // Deferred because Supabase holds its auth lock while this callback runs, so
        // a query made directly in here would block every other request.
        setTimeout(() => {
          if (mounted) loadProfile(session.user.id);
        }, 0);
      }

      if (event === 'SIGNED_OUT') {
        setCachedProfile(null);
        setUser(null);
        setProfile(null);
      }
    });

    async function init() {
      try {
        // Add timeout to prevent hanging
        const sessionPromise = supabase.auth.getSession();
        const timeoutPromise = new Promise((resolve) => {
          timeoutId = setTimeout(() => resolve({ data: { session: null } }), 3000);
        });

        const { data: { session } } = await Promise.race([sessionPromise, timeoutPromise]);
        clearTimeout(timeoutId);

        if (session?.user && mounted) {
          keepUser(session.user);
          const request = loadProfile(session.user.id);

          const cached = getCachedProfile(session.user.id);
          if (cached) {
            // Show the app now; the fresh profile replaces this when it arrives.
            setProfile((prev) => prev || cached);
          } else {
            await Promise.race([
              request,
              new Promise(resolve => setTimeout(resolve, 2000))
            ]);
          }
        }
      } catch (error) {
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    }

    init();

    return () => {
      mounted = false;
      clearTimeout(timeoutId);
      listener.subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadProfile = (userId) => {
    // Share one request if several callers ask at once
    if (!profileRequest.current) {
      profileRequest.current = fetchProfile(userId).finally(() => {
        profileRequest.current = null;
      });
    }
    return profileRequest.current;
  };

  const fetchProfile = async (userId) => {
    try {
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', userId)
        .single();

      if (error) {
        if (error.code === 'PGRST116') {
          // No profile found — this user was deleted by an admin.
          // Sign them out immediately to revoke access.
          toast.error('Your account has been deleted. Please contact an administrator.');
          await supabase.auth.signOut();
          setCachedProfile(null);
          setUser(null);
          setProfile(null);
        }
        return;
      }

      setCachedProfile(data);
      // Keep the same object when nothing changed, so pages don't reload their data
      setProfile((prev) => (JSON.stringify(prev) === JSON.stringify(data) ? prev : data));
    } catch (error) {
    }
  };

  const signUp = async (email, password, profile = {}) => {
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
      });

      if (error) throw error;

      if (data.user) {
        const { error: profileError } = await supabase
          .from('users')
          .insert([
            {
              id: data.user.id,
              email,
              full_name: profile.full_name || profile || '',
              department: profile.department || '',
              designation: profile.designation || '',
              phone: profile.phone || '',
              role: 'user',
            },
          ]);

        if (profileError) {
        }
      }

      toast.success('Account created successfully!');
      return { data, error: null };
    } catch (error) {
      toast.error(error.message);
      return { data: null, error };
    }
  };

  const signIn = async (email, password) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) throw error;

      // Verify profile exists before saying welcome.
      // This catches accounts that were deleted from the users table but still exist in Auth.
      const { data: profileRecord, error: profileError } = await supabase
        .from('users')
        .select('id')
        .eq('id', data.user.id)
        .single();

      if (profileError || !profileRecord) {
        await supabase.auth.signOut();
        throw new Error('Your account has been deleted. Please contact an administrator.');
      }

      toast.success('Welcome back!');
      return { data, error: null };
    } catch (error) {
      toast.error(error.message);
      return { data: null, error };
    }
  };

  const signOut = async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;

      setUser(null);
      setProfile(null);
      setCachedProfile(null);
      toast.success('Logged out successfully!');

      window.location.href = '/login';
    } catch (error) {
      toast.error(error.message);
    }
  };

  const resetPassword = async (email) => {
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/login`,
      });

      if (error) throw error;

      return { error: null };
    } catch (error) {
      toast.error(error.message);
      return { error };
    }
  };

  const refreshProfile = async () => {
    if (!user?.id) return;
    await loadProfile(user.id);
  };

  const value = {
    user,
    profile,
    loading,
    signUp,
    signIn,
    signOut,
    resetPassword,
    refreshProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
