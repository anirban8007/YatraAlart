import React, { createContext, useState, useContext, useEffect } from 'react';
import { useAuth as useClerkAuth, useUser as useClerkUser } from '@clerk/clerk-react';
import { onAuthStateChange, getCurrentUser, getCurrentSession } from '../utils/auth';
import { storageService } from '../platform/platformAdapter';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const clerkAuth = useClerkAuth();
  const { user: clerkUser } = useClerkUser();

  const [supabaseUser, setSupabaseUser] = useState(null);
  const [supabaseSession, setSupabaseSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [hasSkipped, setHasSkipped] = useState(() => {
    try {
      return storageService.getSessionItem('yatra_guest_skipped') === 'true';
    } catch (_e) {
      return false;
    }
  });

  useEffect(() => {
    async function checkSession() {
      try {
        const currentUser = await getCurrentUser();
        const currentSession = await getCurrentSession();
        setSupabaseUser(currentUser);
        setSupabaseSession(currentSession);
      } catch (e) {
        console.error('Session check error:', e);
        setError(e.message);
      } finally {
        setLoading(false);
      }
    }

    checkSession();

    const subscription = onAuthStateChange((_event, newSession) => {
      setSupabaseSession(newSession);
      if (newSession?.user) {
        setSupabaseUser(newSession.user);
      } else {
        setSupabaseUser(null);
      }
    });

    return () => {
      subscription?.unsubscribe();
    };
  }, []);

  const skipLogin = () => {
    setHasSkipped(true);
    try {
      storageService.setSessionItem('yatra_guest_skipped', 'true');
    } catch (_e) {
      // ignore
    }
  };

  const activeUser = clerkUser
    ? {
        id: clerkUser.id,
        email: clerkUser.primaryEmailAddress?.emailAddress,
        name: clerkUser.fullName || clerkUser.firstName || 'Traveler',
        user_metadata: {
          full_name: clerkUser.fullName || clerkUser.firstName,
          name: clerkUser.fullName || clerkUser.firstName,
          email: clerkUser.primaryEmailAddress?.emailAddress,
        },
      }
    : supabaseUser;

  const activeSession = clerkAuth.isSignedIn
    ? { user: activeUser, token: clerkAuth.sessionId }
    : supabaseSession;

  const isAuth = clerkAuth.isSignedIn || !!supabaseUser;
  const isLoaded = clerkAuth.isLoaded && !loading;

  const value = {
    user: activeUser,
    session: activeSession,
    loading: !isLoaded,
    error,
    isAuthenticated: isAuth,
    hasSkipped,
    skipLogin,
    clerkAuth,
    clerkUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
};
