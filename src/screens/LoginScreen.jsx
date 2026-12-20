import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSignIn, useSignUp } from '@clerk/clerk-react';
import { useAuth } from '../context/AuthContext';
import { alertDialog } from '../context/AlertContext';

export default function LoginScreen() {
  const navigate = useNavigate();
  const { session, skipLogin } = useAuth();
  const { isLoaded: isSignInLoaded, signIn, setActive: setSignInActive } = useSignIn();
  const { isLoaded: isSignUpLoaded, signUp, setActive: setSignUpActive } = useSignUp();

  const [isSignUpMode, setIsSignUpMode] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const [pendingVerification, setPendingVerification] = useState(false);
  const [verificationCode, setVerificationCode] = useState('');

  async function handleGoogleSignIn() {
    if (!isSignInLoaded) return;
    setLoading(true);
    try {
      await signIn.authenticateWithRedirect({
        strategy: 'oauth_google',
        redirectUrl: `${window.location.origin}/sso-callback`,
        redirectUrlComplete: `${window.location.origin}/tabs/client`,
      });
    } catch (err) {
      const msg = err.errors?.[0]?.message || err.message || 'Google sign in failed';
      alertDialog('Google Sign In', msg);
      setLoading(false);
    }
  }

  async function handleLogin(e) {
    e?.preventDefault();
    if (!isSignInLoaded) return;
    if (!email.trim() || !password.trim()) {
      alertDialog('Missing Fields', 'Please enter your email and password.');
      return;
    }

    setLoading(true);
    try {
      const result = await signIn.create({
        identifier: email.trim(),
        password,
      });

      if (result.status === 'complete') {
        await setSignInActive({ session: result.createdSessionId });
        navigate('/tabs/client', { replace: true });
      } else {
        console.warn('Sign in status:', result.status);
        alertDialog('Sign In', 'Additional verification needed on your account.');
      }
    } catch (err) {
      const msg = err.errors?.[0]?.message || err.message || 'Failed to sign in';
      alertDialog('Sign In Failed', msg);
    } finally {
      setLoading(false);
    }
  }

  async function handleSignUp(e) {
    e?.preventDefault();
    if (!isSignUpLoaded) return;
    if (!email.trim() || !password.trim()) {
      alertDialog('Missing Fields', 'Please enter your email and password.');
      return;
    }

    setLoading(true);
    try {
      await signUp.create({
        emailAddress: email.trim(),
        password,
      });

      await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
      setPendingVerification(true);
    } catch (err) {
      const msg = err.errors?.[0]?.message || err.message || 'Failed to sign up';
      alertDialog('Sign Up Failed', msg);
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e) {
    e?.preventDefault();
    if (!isSignUpLoaded) return;
    if (!verificationCode.trim()) {
      alertDialog('Code Required', 'Please enter the 6-digit code sent to your email.');
      return;
    }

    setLoading(true);
    try {
      const result = await signUp.attemptEmailAddressVerification({
        code: verificationCode.trim(),
      });

      if (result.status === 'complete') {
        await setSignUpActive({ session: result.createdSessionId });
        navigate('/tabs/client', { replace: true });
      } else {
        alertDialog('Verification Incomplete', 'Please check the code and try again.');
      }
    } catch (err) {
      const msg = err.errors?.[0]?.message || err.message || 'Invalid code';
      alertDialog('Verification Error', msg);
    } finally {
      setLoading(false);
    }
  }

  function handleSkip() {
    skipLogin();
    navigate('/tabs/client', { replace: true });
  }

  return (
    <div className="ya-login-bg">
      <div className="ya-login-container">
        <div className="ya-login-card">
          <h1 className="ya-login-title">YatraAlert</h1>
          <p className="ya-login-subtitle">
            {pendingVerification
              ? 'Verify your email'
              : isSignUpMode
                ? 'Create your traveler account'
                : 'Sign in to access journey radar'}
          </p>

          {session ? (
            <button
              type="button"
              className="ya-login-btn"
              onClick={() => navigate('/tabs/client', { replace: true })}
            >
              Continue to Journey →
            </button>
          ) : pendingVerification ? (
            <form onSubmit={handleVerifyOtp}>
              <p className="ya-login-otp-prompt">
                Enter the 6-digit code sent to:
                <br />
                <strong>{email}</strong>
              </p>
              <input
                type="text"
                inputMode="numeric"
                className="ya-login-input ya-login-otp-input"
                placeholder="123456"
                value={verificationCode}
                onChange={(e) => setVerificationCode(e.target.value)}
                maxLength={6}
              />
              <button type="submit" className="ya-login-btn" disabled={loading}>
                {loading ? <div className="ya-spinner" /> : 'Verify & Continue →'}
              </button>
              <button
                type="button"
                className="ya-login-mode-switch"
                onClick={() => setPendingVerification(false)}
              >
                ← Back to Sign Up
              </button>
            </form>
          ) : (
            <form onSubmit={isSignUpMode ? handleSignUp : handleLogin}>
              <button
                type="button"
                className="ya-login-btn ya-login-google-btn"
                onClick={handleGoogleSignIn}
                disabled={loading}
              >
                {loading ? (
                  <div className="ya-spinner ya-spinner-dark" />
                ) : (
                  <span className="ya-login-google-content">
                    <img src="/images/google-logo.png" alt="Google" className="ya-login-google-icon" />
                    <span>Continue with Google</span>
                  </span>
                )}
              </button>

              <div className="ya-login-divider">
                <span className="ya-login-divider-line" />
                <span className="ya-login-divider-text">or with email</span>
                <span className="ya-login-divider-line" />
              </div>

              <input
                type="email"
                className="ya-login-input"
                placeholder="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoCapitalize="none"
              />
              <input
                type="password"
                className="ya-login-input"
                placeholder="Password (8+ chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />

              <button type="submit" className="ya-login-btn" disabled={loading}>
                {loading ? (
                  <div className="ya-spinner" />
                ) : isSignUpMode ? (
                  'Sign Up (Email Code)'
                ) : (
                  'Sign In'
                )}
              </button>

              <button
                type="button"
                className="ya-login-mode-switch"
                onClick={() => setIsSignUpMode(!isSignUpMode)}
              >
                {isSignUpMode
                  ? 'Already have an account? Sign In'
                  : "Don't have an account? Create one"}
              </button>

              <button type="button" className="ya-login-skip-btn" onClick={handleSkip}>
                Skip for now →
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
