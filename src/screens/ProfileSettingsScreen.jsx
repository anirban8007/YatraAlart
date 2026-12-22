import React, { useEffect, useState, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useUser, useAuth } from '@clerk/clerk-react';
import { ALARM_RINGTONES, DEFAULT_RINGTONE } from '../constants/ringtones.js';
import { useApp } from '../context/AppContext';
import { alertDialog } from '../context/AlertContext';
import { getItem, removeItem, setItem, getJSON, setJSON } from '../utils/storage.js';
import { supabase } from '../utils/api.js';
import { alarmAudioService, storageService } from '../platform/platformAdapter';
import {
  getDpdpConsent,
  withdrawConsentAndDeleteData,
  checkInactivityErasureNotice,
  isMinorProfile,
} from '../utils/dpdpCompliance';

export default function ProfileSettingsScreen() {
  const navigate = useNavigate();
  const { user: clerkUser } = useUser();
  const { signOut } = useAuth();

  const {
    userProfile,
    setUserProfile,
    alarmMinutes,
    setAlarmMinutes,
    isVoiceEnabled,
    setIsVoiceEnabled,
    isDarkMode,
    setIsDarkMode,
    offlineMode,
    setOfflineMode,
    selectedRingtone,
    setSelectedRingtone,
  } = useApp();

  const [name, setName] = useState(userProfile?.name || '');
  const [gender, setGender] = useState(userProfile?.gender || 'male');
  const [emergencyPhone, setEmergencyPhone] = useState('');
  const [vibrateOnAlarm, setVibrateOnAlarm] = useState(true);

  const [feedbackCategory, setFeedbackCategory] = useState('bug');
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);

  const [playingId, setPlayingId] = useState(null);
  const audioRef = useRef(null);

  useEffect(() => {
    const loadProfile = async () => {
      const storedPhone = await getItem('emergency_contact_phone', '');
      setEmergencyPhone(storedPhone);
      const storedVibrate = await getItem('pref_vibrate_alarm', 'true');
      setVibrateOnAlarm(storedVibrate === 'true');
    };
    loadProfile();
  }, []);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!name && clerkUser?.fullName) {
      setName(clerkUser.fullName);
    }
  }, [clerkUser, name]);

  const handleSaveProfile = async () => {
    const updated = { name: name.trim(), gender };
    setUserProfile(updated);
    await setJSON('userProfile', updated);
    await setItem('emergency_contact_phone', emergencyPhone.trim());
    alertDialog('Saved', 'Your traveler profile and emergency settings have been updated.');
  };

  const handleSignOut = () => {
    alertDialog('Log Out', 'Are you sure you want to sign out of your Clerk account?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Log Out',
        style: 'destructive',
        onPress: async () => {
          try {
            await signOut();
            try { storageService.removeSessionItem('yatra_guest_skipped'); } catch (_e) {}
            navigate('/login', { replace: true });
          } catch (e) {
            console.warn('Sign out error:', e);
          }
        },
      },
    ]);
  };

  const handleToggleDarkMode = async (val) => {
    setIsDarkMode(val);
    await setItem('pref_theme_mode', val ? 'dark' : 'light');
  };

  const handleSelectRingtone = async (tone) => {
    setSelectedRingtone(tone);
    await setItem('pref_alarm_ringtone', JSON.stringify({ id: tone.id, name: tone.name, icon: tone.icon }));
  };

  const handleTogglePreview = (tone) => {
    if (playingId === tone.id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
    }

    const audio = alarmAudioService.createPreviewAudio(tone.url);
    audio.onended = () => setPlayingId(null);
    audio.play().catch((err) => {
      console.warn('Audio preview error:', err);
      setPlayingId(null);
    });
    audioRef.current = audio;
    setPlayingId(tone.id);
  };

  const toggleVibrate = async (val) => {
    setVibrateOnAlarm(val);
    await setItem('pref_vibrate_alarm', String(val));
  };

  const handleClearAllCache = () => {
    alertDialog(
      'Clear Storage',
      'This will remove all cached offline routes and map temporary files.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          style: 'destructive',
          onPress: async () => {
            await removeItem('cached_route');
            alertDialog('Done', 'Offline storage cleared.');
          },
        },
      ]
    );
  };

  const dialEmergency = (num) => {
    window.location.href = `tel:${num}`;
  };

  const handleSubmitFeedback = async () => {
    if (!feedbackMessage.trim()) {
      alertDialog('Message Required', 'Please enter your problem details or suggestion.');
      return;
    }

    setIsSubmittingFeedback(true);
    try {
      const email = clerkUser?.primaryEmailAddress?.emailAddress || userProfile?.email || 'Anonymous Traveler';
      const userName = clerkUser?.fullName || userProfile?.name || 'Traveler';
      const userId = clerkUser?.id || userProfile?.id || null;

      const deviceInfo = {
        platform: 'web',
        userAgent: navigator.userAgent,
        timestamp: new Date().toISOString(),
      };

      const { error } = await supabase.from('app_feedback').insert([
        {
          user_id: userId,
          user_name: userName,
          user_email: email,
          category: feedbackCategory,
          message: feedbackMessage.trim(),
          device_info: deviceInfo,
          status: 'new',
        },
      ]);

      if (error) {
        console.warn('Supabase feedback insert notice:', error.message);
        const cached = await getJSON('cached_offline_feedback', []);
        cached.push({
          category: feedbackCategory,
          message: feedbackMessage.trim(),
          date: new Date().toISOString(),
        });
        await setJSON('cached_offline_feedback', cached);
        alertDialog(
          'Saved Locally',
          `Could not reach the server (${error.message}). Your feedback has been saved on this device.`
        );
        setFeedbackMessage('');
        return;
      }

      alertDialog(
        'Thank You! 🙌',
        feedbackCategory === 'bug'
          ? 'Your problem report has been submitted. Our team will review the issue and fix it!'
          : 'Thank you for your suggestion! We review all traveler feedback to improve YatraAlert.'
      );
      setFeedbackMessage('');
    } catch (err) {
      console.warn('Feedback submit fallback:', err);
      const cached = await getJSON('cached_offline_feedback', []);
      cached.push({
        category: feedbackCategory,
        message: feedbackMessage.trim(),
        date: new Date().toISOString(),
      });
      await setJSON('cached_offline_feedback', cached);
      alertDialog(
        'Saved Locally',
        `Could not reach the server (${err.message || 'network error'}). Your feedback has been saved on this device.`
      );
      setFeedbackMessage('');
    } finally {
      setIsSubmittingFeedback(false);
    }
  };

  return (
    <div className={`ya-screen-page ${isDarkMode ? 'ya-dark' : ''}`}>
      <div className="ya-screen-header">
        <h1 className="ya-screen-title">Profile & Settings</h1>
        <p className="ya-screen-subtitle">Safety preferences, ringtones & theme</p>
      </div>

      <div className="ya-settings-scroll">
        {/* 1. Appearance / Dark Mode */}
        <div className="ya-card">
          <div className="ya-switch-row no-border">
            <div style={{ flex: 1 }}>
              <div className="ya-card-title">{isDarkMode ? '🌙 Dark Mode' : '☀️ Light Mode'}</div>
              <div className="ya-card-subtitle">
                {isDarkMode ? 'Deep dark theme active for night travel' : 'Clean bright theme for daylight use'}
              </div>
            </div>
            <label className="ya-switch">
              <input
                type="checkbox"
                checked={isDarkMode}
                onChange={(e) => handleToggleDarkMode(e.target.checked)}
              />
              <span className="ya-switch-slider" />
            </label>
          </div>
        </div>

        {/* 2. Destination Alarm Ringtones Library */}
        <div className="ya-card">
          <div className="ya-card-title">🔔 Alarm Ringtones</div>
          <div className="ya-card-subtitle">Choose the sound that plays when approaching your stop</div>

          <div style={{ marginTop: 10 }}>
            {ALARM_RINGTONES.map((tone) => {
              const isSelected = (selectedRingtone?.id || DEFAULT_RINGTONE.id) === tone.id;
              const isPlaying = playingId === tone.id;

              return (
                <div
                  key={tone.id}
                  className={`ya-ringtone-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => handleSelectRingtone(tone)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && handleSelectRingtone(tone)}
                >
                  <span className="ya-ringtone-icon">{tone.icon}</span>
                  <div className="ya-ringtone-info">
                    <div className="ya-ringtone-name">{tone.name}</div>
                    <div className="ya-ringtone-desc">{tone.description}</div>
                  </div>
                  <button
                    type="button"
                    className={`ya-preview-btn ${isPlaying ? 'active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTogglePreview(tone);
                    }}
                  >
                    {isPlaying ? '⏹ Stop' : '▶ Play'}
                  </button>
                  <span className={`ya-radio ${isSelected ? 'selected' : ''}`}>
                    {isSelected && <span className="ya-radio-inner" />}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Traveler Identity */}
        <div className="ya-card">
          <div className="ya-card-header-row">
            <div className="ya-avatar">{name ? name.charAt(0).toUpperCase() : '👤'}</div>
            <div style={{ flex: 1, marginLeft: 12 }}>
              <div className="ya-card-title">Traveler Identity</div>
              <div className="ya-card-subtitle">Used to personalize emergency SOS alerts</div>
            </div>
          </div>

          <label className="ya-field-label" htmlFor="prof-name">Full Name</label>
          <input
            id="prof-name"
            type="text"
            className="ya-input"
            placeholder="e.g. Diya"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />

          <div className="ya-field-label">Gender</div>
          <div className="ya-gender-chip-row">
            {['male', 'female', 'other'].map((g) => (
              <button
                key={g}
                type="button"
                className={`ya-gender-chip ${gender === g ? 'active' : ''}`}
                onClick={() => setGender(g)}
              >
                {g === 'male' ? '👨 Male' : g === 'female' ? '👩 Female' : '🧑 Other'}
              </button>
            ))}
          </div>

          <label className="ya-field-label" htmlFor="prof-phone">Emergency SOS Phone Number</label>
          <input
            id="prof-phone"
            type="tel"
            className="ya-input"
            placeholder="+91 9876543210"
            value={emergencyPhone}
            onChange={(e) => setEmergencyPhone(e.target.value)}
          />

          <button type="button" className="ya-save-btn" onClick={handleSaveProfile}>
            Save Profile
          </button>

          {clerkUser && (
            <div className="ya-clerk-row">
              <div style={{ flex: 1 }}>
                <div className="ya-clerk-label">Account (Clerk)</div>
                <div className="ya-clerk-email">
                  {clerkUser.primaryEmailAddress?.emailAddress || clerkUser.username}
                </div>
              </div>
              <button type="button" className="ya-signout-btn" onClick={handleSignOut}>
                Log Out
              </button>
            </div>
          )}
        </div>

        {/* 4. Alarm Timing & Voice */}
        <div className="ya-card">
          <div className="ya-card-title">Alarm Timing & Voice</div>
          <div className="ya-card-subtitle">Wake-up minutes and voice alerts</div>

          <div className="ya-field-label">Default Alert Lead Time</div>
          <div className="ya-lead-row">
            {[5, 10, 15, 20, 30].map((m) => (
              <button
                key={m}
                type="button"
                className={`ya-lead-chip ${alarmMinutes === m ? 'active' : ''}`}
                onClick={() => setAlarmMinutes(m)}
              >
                {m}m
              </button>
            ))}
          </div>

          <div className="ya-switch-row">
            <div style={{ flex: 1 }}>
              <div className="ya-switch-title">🔊 Voice Announcements</div>
              <div className="ya-switch-subtitle">Read arrival alerts aloud as you approach</div>
            </div>
            <label className="ya-switch">
              <input
                type="checkbox"
                checked={isVoiceEnabled}
                onChange={(e) => setIsVoiceEnabled(e.target.checked)}
              />
              <span className="ya-switch-slider" />
            </label>
          </div>

          <div className="ya-switch-row">
            <div style={{ flex: 1 }}>
              <div className="ya-switch-title">📳 Strong Vibration on Arrival</div>
              <div className="ya-switch-subtitle">Continuous pulse to wake heavy sleepers</div>
            </div>
            <label className="ya-switch">
              <input
                type="checkbox"
                checked={vibrateOnAlarm}
                onChange={(e) => toggleVibrate(e.target.checked)}
              />
              <span className="ya-switch-slider" />
            </label>
          </div>
        </div>

        {/* 5. Offline & Data */}
        <div className="ya-card">
          <div className="ya-card-title">Offline & Data</div>

          <div className="ya-switch-row">
            <div style={{ flex: 1 }}>
              <div className="ya-switch-title">🔴 Force Offline Mode</div>
              <div className="ya-switch-subtitle">Simulate zero-network routing and local ETA</div>
            </div>
            <label className="ya-switch danger">
              <input
                type="checkbox"
                checked={offlineMode}
                onChange={(e) => setOfflineMode(e.target.checked)}
              />
              <span className="ya-switch-slider" />
            </label>
          </div>

          <button type="button" className="ya-clear-all-btn" onClick={handleClearAllCache}>
            🗑️ Clear Offline Route Cache
          </button>
        </div>

        {/* 6. Feedback & Problem Reporting */}
        <div className="ya-card">
          <div className="ya-card-title">Feedback & Problem Reporting</div>
          <div className="ya-card-subtitle">
            Encountered an issue or have an idea to make YatraAlert better? Tell us!
          </div>

          <div className="ya-feedback-type-row">
            <button
              type="button"
              className={`ya-feedback-type-btn ${feedbackCategory === 'bug' ? 'active-bug' : ''}`}
              onClick={() => setFeedbackCategory('bug')}
            >
              🐞 Report a Problem
            </button>
            <button
              type="button"
              className={`ya-feedback-type-btn ${feedbackCategory === 'improvement' ? 'active-idea' : ''}`}
              onClick={() => setFeedbackCategory('improvement')}
            >
              💡 Suggest Improvement
            </button>
          </div>

          <textarea
            className="ya-feedback-input"
            rows={4}
            placeholder={
              feedbackCategory === 'bug'
                ? "Describe what problem occurred (e.g. 'Station distance inaccurate', 'Alarm did not trigger on arrival')..."
                : 'What new feature or improvement would make your journey easier?...'
            }
            value={feedbackMessage}
            onChange={(e) => setFeedbackMessage(e.target.value)}
          />

          <button
            type="button"
            className={`ya-feedback-submit ${feedbackCategory === 'bug' ? 'bug' : 'idea'}`}
            disabled={!feedbackMessage.trim() || isSubmittingFeedback}
            onClick={handleSubmitFeedback}
          >
            {isSubmittingFeedback ? (
              <div className="ya-spinner" />
            ) : feedbackCategory === 'bug' ? (
              'Submit Problem Report →'
            ) : (
              'Send Suggestion →'
            )}
          </button>
        </div>

        {/* 7. Emergency Helplines */}
        <div className="ya-card">
          <div className="ya-card-title">Quick Helplines (India)</div>
          <div className="ya-card-subtitle">One-touch dial for national and transit services</div>

          <div className="ya-helpline-list">
            <button type="button" className="ya-helpline-item" onClick={() => dialEmergency('112')}>
              <span className="ya-helpline-num">🚨 112</span>
              <span className="ya-helpline-desc">National Emergency (Police, Fire, Ambulance)</span>
            </button>
            <button type="button" className="ya-helpline-item" onClick={() => dialEmergency('139')}>
              <span className="ya-helpline-num">🚆 139</span>
              <span className="ya-helpline-desc">RailMadad (Indian Railways Security & Assistance)</span>
            </button>
            <button type="button" className="ya-helpline-item last" onClick={() => dialEmergency('1090')}>
              <span className="ya-helpline-num">👩 1090</span>
              <span className="ya-helpline-desc">Women Safety Powerline</span>
            </button>
          </div>
        </div>

        {/* 8. Privacy, Consent & Data Rights (India DPDP Rules 2025) */}
        <div className="ya-card">
          <div className="ya-card-title">🔒 Privacy &amp; DPDP Rules 2025</div>
          <div className="ya-card-subtitle">
            {(() => {
              const c = getDpdpConsent();
              const minor = isMinorProfile(userProfile);
              const erasure = checkInactivityErasureNotice();
              return (
                <>
                  Consent: <strong>{c ? `Active (${String(c.language || 'en').toUpperCase()})` : 'Not set'}</strong>
                  {minor ? ' • Under-18 Minor Protection Active (no promos/analytics)' : ''}
                  {erasure.noticeRequired ? ` • 48h erasure scheduled` : ''}
                  <br />
                  Completed trip GPS traces auto-purge; security access logs kept 1 year.
                </>
              );
            })()}
          </div>

          <button
            type="button"
            className="ya-clear-all-btn"
            style={{ marginTop: 12 }}
            onClick={() =>
              alertDialog(
                'Withdraw Consent & Delete Data',
                'This will withdraw your DPDP consent, erase all personal profile, emergency contact, and cached route data from this device, and queue server erasure within 48 hours.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Delete My Data',
                    style: 'destructive',
                    onPress: async () => {
                      await withdrawConsentAndDeleteData(clerkUser?.id || 'guest');
                      setUserProfile({ name: null, gender: null });
                      navigate('/login', { replace: true });
                    },
                  },
                ]
              )
            }
          >
            Withdraw Consent &amp; Delete Account Data
          </button>

          <Link to="/worksafe" className="ya-ws-settings-link">
            🏢 Open WorkSafe B2B HR Console →
          </Link>
        </div>

        <div className="ya-footer">YatraAlert v1.0.0 • AI Multi-Modal Travel & Safety</div>
      </div>
    </div>
  );
}
