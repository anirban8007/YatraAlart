import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { DEFAULT_RINGTONE } from '../constants/ringtones';
import { getAlarmAudioElement, stopAlarmAudio } from '../utils/alarmAudio';
import { getItem } from '../utils/storage';

export default function AlarmOverlay({ destName, alarmMinutes, onDismiss }) {
  const { selectedRingtone, isVoiceEnabled } = useApp();
  const audioRef = useRef(null);
  const vibIntervalRef = useRef(null);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const ringtoneUrl = selectedRingtone?.url || DEFAULT_RINGTONE.url;

  useEffect(() => {
    let cancelled = false;

    // 1. Respect user's vibration preference
    const setupVibration = async () => {
      const pref = await getItem('pref_vibrate_alarm', 'true');
      if (cancelled || pref !== 'true') return;
      const triggerVib = () => {
        if (navigator.vibrate) {
          try { navigator.vibrate([500, 200, 500]); } catch (_e) {}
        }
      };
      triggerVib();
      vibIntervalRef.current = setInterval(triggerVib, 1600);
    };
    setupVibration();

    // 2. Voice Announcement (only when enabled)
    if (isVoiceEnabled && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const destinationText = destName || 'your destination';
        const utterance = new SpeechSynthesisUtterance(
          `Attention! You are arriving at ${destinationText} in ${alarmMinutes} minutes. Please get ready.`
        );
        utterance.rate = 0.9;
        utterance.pitch = 1.1;
        window.speechSynthesis.speak(utterance);
      } catch (_e) {}
    }

    // 3. Looping Ringtone Audio (reuses element unlocked on "Slide to Set Alarm")
    const audio = getAlarmAudioElement(ringtoneUrl);
    audioRef.current = audio;
    audio.play()
      .then(() => {
        if (!cancelled) setAudioBlocked(false);
      })
      .catch((err) => {
        console.warn('Autoplay blocked for alarm sound:', err);
        if (!cancelled) setAudioBlocked(true);
      });

    return () => {
      cancelled = true;
      if (vibIntervalRef.current) clearInterval(vibIntervalRef.current);
      if (navigator.vibrate) {
        try { navigator.vibrate(0); } catch (_e) {}
      }
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_e) {}
      }
      stopAlarmAudio();
      audioRef.current = null;
    };
  }, [ringtoneUrl, alarmMinutes, destName, isVoiceEnabled]);

  const handleManualPlay = () => {
    const audio = audioRef.current || getAlarmAudioElement(ringtoneUrl);
    audioRef.current = audio;
    audio.play().then(() => setAudioBlocked(false)).catch(() => {});
  };

  return (
    <div className="ya-alarm-overlay" role="alertdialog" aria-modal="true">
      <div className="ya-alarm-box">
        <div className="ya-alarm-box-icon">🚨</div>
        <h2 className="ya-alarm-box-title">ALARM</h2>
        <p className="ya-alarm-box-subtitle">
          Approaching {destName || 'your destination'}!
        </p>
        {audioBlocked && (
          <button
            type="button"
            className="ya-alarm-sound-btn"
            onClick={handleManualPlay}
          >
            🔊 Tap to Play Sound
          </button>
        )}
        <button type="button" className="ya-alarm-dismiss-btn" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
