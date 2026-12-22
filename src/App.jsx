import React, { useEffect, useState } from 'react';
import { Routes, Route, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AuthenticateWithRedirectCallback } from '@clerk/clerk-react';
import { AppProvider, useApp } from './context/AppContext';
import { RoleProvider } from './context/RoleContext';
import { useAuth } from './context/AuthContext';
import { getJSON, setJSON } from './utils/storage';

import SplashAnimation from './components/SplashAnimation';
import GenderPicker from './components/GenderPicker';
import DpdpConsentModal from './components/DpdpConsentModal';
import BottomTabs from './components/BottomTabs';
import { getDpdpConsent, saveDpdpConsent } from './utils/dpdpCompliance';

import LoginScreen from './screens/LoginScreen';
import HomeScreen from './screens/HomeScreen';
import StationsSavedScreen from './screens/StationsSavedScreen';
import GuardianDashboard from './screens/GuardianDashboard';
import ProfileSettingsScreen from './screens/ProfileSettingsScreen';
import WorkSafeDashboard from './screens/WorkSafeDashboard';

function useProtectedRoute() {
  const { session, loading, hasSkipped } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (loading) return;
    const inAuthGroup =
      location.pathname === '/login' ||
      location.pathname === '/sso-callback' ||
      location.pathname === '/worksafe';
    if (!session && !hasSkipped && !inAuthGroup) {
      navigate('/login', { replace: true });
    }
  }, [session, loading, hasSkipped, location.pathname, navigate]);
}

function ProfileLoader({ children }) {
  const { session } = useAuth();
  const { setUserProfile } = useApp();
  const navigate = useNavigate();
  const [showPicker, setShowPicker] = useState(false);
  const [showConsent, setShowConsent] = useState(false);
  const [googleName, setGoogleName] = useState('');

  useEffect(() => {
    let isMounted = true;
    async function loadOrPromptProfile() {
      if (!session) return;
      const existingConsent = getDpdpConsent();
      if (!existingConsent) {
        if (isMounted) setShowConsent(true);
      }

      const saved = await getJSON('userProfile', undefined);
      if (!isMounted) return;

      if (saved && saved.name && saved.gender) {
        setUserProfile(saved);
      } else {
        const meta = session?.user?.user_metadata;
        const fullName = meta?.full_name || meta?.name || '';
        setGoogleName(fullName);
        if (existingConsent) setShowPicker(true);
      }
    }

    loadOrPromptProfile();
    return () => {
      isMounted = false;
    };
  }, [session, setUserProfile]);

  async function handleConsentAccepted() {
    setShowConsent(false);
    const saved = await getJSON('userProfile', undefined);
    if (!saved || !saved.name || !saved.gender) {
      setShowPicker(true);
    }
  }

  async function handleProfileSave(profile) {
    await setJSON('userProfile', profile);
    setUserProfile(profile);
    if (profile.isMinor) {
      const existing = getDpdpConsent() || {};
      await saveDpdpConsent(
        {
          ...existing,
          gps_active_trips: true,
          profile_name_gender: true,
          emergency_contacts: true,
          anonymized_corridor_agg: false, // Disabled strictly for minors (DPDP Sec. 9)
          is_minor: true,
          parent_guardian_name: profile.parentGuardianName,
          parent_guardian_contact: profile.parentGuardianContact,
          parent_consent_verified: Boolean(profile.parentConsentVerified),
        },
        session?.user?.id || 'guest'
      );
    }
    setShowPicker(false);
  }

  return (
    <>
      {children}
      <DpdpConsentModal
        visible={showConsent}
        userId={session?.user?.id || 'guest'}
        onAccept={handleConsentAccepted}
        onDecline={() => {
          setShowConsent(false);
          navigate('/login', { replace: true });
        }}
      />
      <GenderPicker visible={showPicker} defaultName={googleName} onSave={handleProfileSave} />
    </>
  );
}

function IndexRoute() {
  const { loading, session, hasSkipped } = useAuth();
  if (loading) {
    return <SplashAnimation />;
  }
  if (session || hasSkipped) {
    return <Navigate to="/tabs/client" replace />;
  }
  return <Navigate to="/login" replace />;
}

function TabsLayout() {
  const { isDarkMode } = useApp();
  useEffect(() => {
    document.documentElement.classList.toggle('ya-dark-root', isDarkMode);
  }, [isDarkMode]);

  return (
    <div className={`ya-tabs-shell ${isDarkMode ? 'ya-dark' : ''}`}>
      <div className="ya-tabs-content">
        <Outlet />
      </div>
      <BottomTabs />
    </div>
  );
}

export default function App() {
  useProtectedRoute();

  return (
    <AppProvider>
      <RoleProvider>
        <ProfileLoader>
          <Routes>
            <Route path="/" element={<IndexRoute />} />
            <Route path="/login" element={<LoginScreen />} />
            <Route
              path="/sso-callback"
              element={
                <div className="ya-sso-wrap">
                  <SplashAnimation />
                  <AuthenticateWithRedirectCallback
                    signInForceRedirectUrl="/tabs/client"
                    signUpForceRedirectUrl="/tabs/client"
                  />
                </div>
              }
            />
            <Route path="/worksafe" element={<WorkSafeDashboard />} />
            <Route path="/tabs" element={<TabsLayout />}>
              <Route index element={<Navigate to="/tabs/client" replace />} />
              <Route path="client" element={<HomeScreen />} />
              <Route path="stations" element={<StationsSavedScreen />} />
              <Route path="admin" element={<GuardianDashboard />} />
              <Route path="profile" element={<ProfileSettingsScreen />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ProfileLoader>
      </RoleProvider>
    </AppProvider>
  );
}
