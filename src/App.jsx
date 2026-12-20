import React, { useEffect, useState } from 'react';
import { Routes, Route, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AuthenticateWithRedirectCallback } from '@clerk/clerk-react';
import { AppProvider, useApp } from './context/AppContext';
import { RoleProvider } from './context/RoleContext';
import { useAuth } from './context/AuthContext';
import { getJSON, setJSON } from './utils/storage';

import SplashAnimation from './components/SplashAnimation';
import GenderPicker from './components/GenderPicker';
import BottomTabs from './components/BottomTabs';

import LoginScreen from './screens/LoginScreen';
import HomeScreen from './screens/HomeScreen';
import StationsSavedScreen from './screens/StationsSavedScreen';
import GuardianDashboard from './screens/GuardianDashboard';
import ProfileSettingsScreen from './screens/ProfileSettingsScreen';

function useProtectedRoute() {
  const { session, loading, hasSkipped } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (loading) return;
    const inAuthGroup =
      location.pathname === '/login' || location.pathname === '/sso-callback';
    if (!session && !hasSkipped && !inAuthGroup) {
      navigate('/login', { replace: true });
    }
  }, [session, loading, hasSkipped, location.pathname, navigate]);
}

function ProfileLoader({ children }) {
  const { session } = useAuth();
  const { setUserProfile } = useApp();
  const [showPicker, setShowPicker] = useState(false);
  const [googleName, setGoogleName] = useState('');

  useEffect(() => {
    let isMounted = true;
    async function loadOrPromptProfile() {
      if (!session) return;
      const saved = await getJSON('userProfile', undefined);
      if (!isMounted) return;

      if (saved && saved.name && saved.gender) {
        setUserProfile(saved);
      } else {
        const meta = session?.user?.user_metadata;
        const fullName = meta?.full_name || meta?.name || '';
        setGoogleName(fullName);
        setShowPicker(true);
      }
    }

    loadOrPromptProfile();
    return () => {
      isMounted = false;
    };
  }, [session, setUserProfile]);

  async function handleProfileSave(profile) {
    await setJSON('userProfile', profile);
    setUserProfile(profile);
    setShowPicker(false);
  }

  return (
    <>
      {children}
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
