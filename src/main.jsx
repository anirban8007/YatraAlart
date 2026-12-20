import React from 'react';
import { createRoot } from 'react-dom/client';
import { ClerkProvider } from '@clerk/clerk-react';
import { BrowserRouter } from 'react-router-dom';
import { AlertProvider } from './context/AlertContext';
import { AuthProvider } from './context/AuthContext';
import App from './App';
import './styles/app.css';

const publishableKey =
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ||
  'pk_test_Zml0dGluZy1oYWRkb2NrLTU3ODkuY2xlcmsuYWNjb3VudHMuZGV2JA';

if (import.meta.env.PROD && publishableKey.startsWith('pk_test_')) {
  console.warn(
    '[YatraAlert] Running production build with a Clerk development key (pk_test_). Set VITE_CLERK_PUBLISHABLE_KEY to a production key or allowlist this domain in Clerk Dashboard.'
  );
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ClerkProvider publishableKey={publishableKey} afterSignOutUrl="/login">
      <BrowserRouter>
        <AlertProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </AlertProvider>
      </BrowserRouter>
    </ClerkProvider>
  </React.StrictMode>
);
