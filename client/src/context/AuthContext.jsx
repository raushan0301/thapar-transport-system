import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { linkProblem, mustSetPassword, passwordDone, supabase } from '../services/supabase';
import toast from 'react-hot-toast';
import { accessToken, savedUser } from '../services/session';
import { getCachedProfile, setCachedProfile } from '../utils/profileCache';
import loadPart from '../utils/loadPart';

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
  const [settingPassword, setSettingPassword] = useState(mustSetPassword); // came by the reset link
  const profileRequest = useRef(null); // { userId, promise }
  const personId = useRef(null);       // who is signed in now, for answers that arrive late
  const signingIn = useRef(null);
  const signingOut = useRef(null);
  const renewalDue = useRef(false);    // opened with a saved sign-in that couldn't be renewed yet
  const leaving = useRef(false);       // true while this page itself signs the person out
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let mounted = true;
    let timeoutId;

    // Keep the same object while it's the same person. Supabase re-sends SIGNED_IN every
    // time the tab regains focus, and a new object would make every page reload its data.
    const keepUser = (next) => {
      // Another tab signed in as someone else: this browser holds one sign-in at a time
      if (personId.current && personId.current !== next.id) setProfile(getCachedProfile(next.id));
      personId.current = next.id;
      setUser((prev) => (prev?.id === next.id ? prev : next));
    };

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setSettingPassword(true);
      if (['SIGNED_IN', 'PASSWORD_RECOVERY'].includes(event) && session?.user) {
        keepUser(session.user);
        // Deferred because Supabase holds its auth lock while this callback runs, so
        // a query made directly in here would block every other request.
        setTimeout(() => {
          if (mounted) loadProfile(session.user.id);
        }, 0);
      }

      // Back after slow or no internet: load again what could not be loaded
      if (event === 'TOKEN_REFRESHED' && session?.user && (renewalDue.current || !personId.current)) {
        renewalDue.current = false;
        keepUser(session.user);
        setTimeout(() => {
          if (!mounted) return;
          // New objects make the open page reload its data
          setUser(session.user);
          setProfile((prev) => prev && { ...prev });
          loadProfile(session.user.id);
        }, 0);
      }

      if (event === 'SIGNED_OUT') {
        personId.current = null;
        renewalDue.current = false;
        if (!leaving.current) toast.error('Your sign-in has ended. Please sign in again.', { id: 'auth', duration: 8000 });
        setCachedProfile(null);
        setSettingPassword(false);
        setUser(null);
        setProfile(null);
      }
    });

    if (linkProblem) {
      toast.error('This link has expired or was used before. Please ask for a new one with "Forgot password?".', { id: 'link', duration: 10000 });
    }

    async function init() {
      try {
        // Add timeout to prevent hanging
        const sessionPromise = supabase.auth.getSession();
        const timeoutPromise = new Promise((resolve) => {
          timeoutId = setTimeout(() => resolve({ data: { session: null } }), 3000);
        });

        const { data: { session } } = await Promise.race([sessionPromise, timeoutPromise]);
        clearTimeout(timeoutId);

        // No answer yet is not the same as signed out: keep the person in while their sign-in is saved
        const person = session?.user || savedUser();
        if (person && mounted) {
          renewalDue.current = !session?.user;
          setSettingPassword(mustSetPassword()); // the link may have been read before this page listened
          keepUser(person);
          const request = loadProfile(person.id);

          const cached = getCachedProfile(person.id);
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
    if (profileRequest.current?.userId !== userId) {
      const request = { userId };
      request.promise = fetchProfile(userId).finally(() => {
        if (profileRequest.current === request) profileRequest.current = null;
      });
      profileRequest.current = request;
    }
    return profileRequest.current.promise;
  };

  // Ends the sign-in on this device only: the same account stays signed in elsewhere,
  // such as a driver's phone when they log out on a computer.
  const endSignIn = async () => {
    leaving.current = true;
    try {
      return await supabase.auth.signOut({ scope: 'local' });
    } finally {
      leaving.current = false;
    }
  };

  const fetchProfile = async (userId) => {
    const read = () => supabase.from('users').select('*').eq('id', userId).single();
    try {
      let { data, error } = await read();

      // Without a working sign-in the database shows no rows, which looks just like a deleted
      // account. Only believe it when a request that surely carried the sign-in says the same.
      if (error?.code === 'PGRST116') {
        if (!await accessToken()) return;
        ({ data, error } = await read());
      }

      if (personId.current !== userId) return; // someone else signed in, or they left

      if (error) {
        if (error.code === 'PGRST116') {
          // No profile found — this user was deleted by an admin.
          // Sign them out immediately to revoke access.
          toast.error('Your account has been deleted. Please contact an administrator.');
          await endSignIn();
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

  // Extra taps while one is running share it, so nothing happens (or is announced) twice
  const signIn = (email, password) => {
    if (!signingIn.current) {
      signingIn.current = startSignIn(email, password).finally(() => { signingIn.current = null; });
    }
    return signingIn.current;
  };

  const signOut = () => {
    if (!signingOut.current) {
      setLoggingOut(true);
      signingOut.current = startSignOut().finally(() => {
        signingOut.current = null;
        setLoggingOut(false);
      });
    }
    return signingOut.current;
  };

  const startSignIn = async (email, password) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) throw error;

      // Verify profile exists before saying welcome.
      // This catches accounts that were deleted from the users table but still exist in Auth.
      const { error: profileError } = await supabase
        .from('users')
        .select('id')
        .eq('id', data.user.id)
        .single();

      // Only "no such row" means deleted; a lost connection doesn't
      if (profileError?.code === 'PGRST116') {
        await endSignIn();
        throw new Error('Your account has been deleted. Please contact an administrator.');
      }

      toast.success('Welcome back!', { id: 'auth', duration: 3000 });
      return { data, error: null };
    } catch (error) {
      toast.error(error.message, { id: 'auth', duration: 4000 });
      return { data: null, error };
    }
  };

  const startSignOut = async () => {
    // In the driver app the phone shares the location by itself: it must stop too
    if (window.Capacitor?.isNativePlatform?.()) {
      loadPart(() => import('../services/driverDevice')).then((d) => d.forgetPhoneSharing()).catch(() => {});
    }
    try {
      const { error } = await endSignIn();
      if (error) throw error;

      setUser(null);
      setProfile(null);
      setCachedProfile(null);
      toast.success('Logged out successfully!', { id: 'auth', duration: 3000 });
      return true;
    } catch (error) {
      toast.error(error.message, { id: 'auth', duration: 4000 });
      return false;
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

  const passwordIsSet = () => { passwordDone(); setSettingPassword(false); };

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
    loggingOut,
    resetPassword,
    settingPassword,
    passwordIsSet,
    refreshProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
