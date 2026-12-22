import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { DEFAULT_RINGTONE } from '../constants/ringtones';
import { alarmAudioService } from '../platform/platformAdapter';
import { getItem } from '../utils/storage';

export default function AlarmOverlay({
  destName,
  alarmMinutes,
  onDismiss,
  stageLabel = null,
  customMessage = null,
  coachPolite = false,
  isWalkGuidance = false,
  exitGateNote = null,
  missedStopInfo = null,
  onReverseRoute = null,
}) {
  const { selectedRingtone, isVoiceEnabled } = useApp();
  const audioRef = useRef(null);
  const vibIntervalRef = useRef(null);
  const escalateTimerRef = useRef(null);
  const countdownRef = useRef(null);

  const [audioBlocked, setAudioBlocked] = useState(false);
  const [escalated, setEscalated] = useState(!coachPolite || isWalkGuidance);
  const [escalateInSec, setEscalateInSec] = useState(coachPolite && !isWalkGuidance ? 30 : 0);

  const ringtoneUrl = selectedRingtone?.url || DEFAULT_RINGTONE.url;

  useEffect(() => {
    let cancelled = false;
    setEscalated(!coachPolite || isWalkGuidance);
    setEscalateInSec(coachPolite && !isWalkGuidance ? 30 : 0);

    const startVibrationLoop = async (strong = true) => {
      const pref = await getItem('pref_vibrate_alarm', 'true');
      if (cancelled || pref !== 'true') return;
      if (vibIntervalRef.current) clearInterval(vibIntervalRef.current);

      if (!strong) {
        // Gentle single nudge for Coach-Polite phase or Walk guidance
        alarmAudioService.vibrate([180]);
        return;
      }

      const triggerVib = () => {
        alarmAudioService.vibrate([500, 200, 500]);
      };
      triggerVib();
      vibIntervalRef.current = setInterval(triggerVib, 1600);
    };

    // 1. Voice Announcement (only when enabled)
    if (isVoiceEnabled && alarmAudioService.isSpeechSupported()) {
      const destinationText = destName || 'your destination';
      const spokenText = customMessage
        || (isWalkGuidance
          ? `Walk guidance active. ${exitGateNote ? `Exit via ${exitGateNote}. ` : ''}Head toward ${destinationText}.`
          : `Attention! You are arriving at ${destinationText} in ${alarmMinutes} minutes. Please get ready.`);
      alarmAudioService.speak(spokenText, {
        rate: 0.92,
        pitch: isWalkGuidance ? 1.0 : 1.1,
      });
    }

    // 2. Walk guidance mode = quiet visual/voice only (no loud wake-up siren)
    if (isWalkGuidance) {
      startVibrationLoop(false);
    } else {
      const audio = alarmAudioService.getAudioElement(ringtoneUrl);
      audio.volume = coachPolite ? 0.22 : 1.0;
      audioRef.current = audio;
      audio.play()
        .then(() => {
          if (!cancelled) setAudioBlocked(false);
        })
        .catch((err) => {
          console.warn('Autoplay blocked for alarm sound:', err);
          if (!cancelled) setAudioBlocked(true);
        });

      startVibrationLoop(!coachPolite);

      // Coach-Polite Escalation: full ringtone + strong vibration after 30s if not dismissed
      if (coachPolite) {
        countdownRef.current = setInterval(() => {
          setEscalateInSec((prev) => (prev <= 1 ? 0 : prev - 1));
        }, 1000);

        escalateTimerRef.current = setTimeout(() => {
          if (cancelled) return;
          setEscalated(true);
          setEscalateInSec(0);
          if (countdownRef.current) clearInterval(countdownRef.current);
          if (audioRef.current) {
            audioRef.current.volume = 1.0;
            audioRef.current.play().catch(() => {});
          }
          startVibrationLoop(true);
        }, 30000);
      }
    }

    return () => {
      cancelled = true;
      if (vibIntervalRef.current) clearInterval(vibIntervalRef.current);
      if (escalateTimerRef.current) clearTimeout(escalateTimerRef.current);
      if (countdownRef.current) clearInterval(countdownRef.current);
      alarmAudioService.stopVibration();
      alarmAudioService.cancelSpeech();
      alarmAudioService.stopAudio();
      audioRef.current = null;
    };
  }, [ringtoneUrl, alarmMinutes, destName, isVoiceEnabled, coachPolite, isWalkGuidance, customMessage, exitGateNote]);

  const handleManualPlay = () => {
    const audio = audioRef.current || alarmAudioService.getAudioElement(ringtoneUrl);
    audio.volume = escalated ? 1.0 : 0.22;
    audioRef.current = audio;
    audio.play().then(() => setAudioBlocked(false)).catch(() => {});
  };

  return (
    <div className={`ya-alarm-overlay ${isWalkGuidance ? 'walk-mode' : ''}`} role="alertdialog" aria-modal="true">
      <div className="ya-alarm-box">
        <div className="ya-alarm-box-icon">{isWalkGuidance ? '🚶' : '🚨'}</div>
        <h2 className="ya-alarm-box-title">
          {stageLabel || (isWalkGuidance ? 'WALK GUIDANCE' : 'ALARM')}
        </h2>
        <p className="ya-alarm-box-subtitle">
          {customMessage || `Approaching ${destName || 'your destination'}!`}
        </p>

        {exitGateNote && (
          <div className="ya-alarm-gate-note">🚪 Best Exit: {exitGateNote}</div>
        )}

        {coachPolite && !isWalkGuidance && !escalated && (
          <div className="ya-alarm-polite-badge">
            🤫 Coach-Polite Mode — full alarm in {escalateInSec}s
          </div>
        )}

        {missedStopInfo?.missed && onReverseRoute && (
          <button
            type="button"
            className="ya-missed-stop-btn"
            onClick={onReverseRoute}
          >
            ↩ Missed Stop? Show Reverse Route
          </button>
        )}

        {audioBlocked && !isWalkGuidance && (
          <button
            type="button"
            className="ya-alarm-sound-btn"
            onClick={handleManualPlay}
          >
            🔊 Tap to Play Sound
          </button>
        )}
        <button type="button" className="ya-alarm-dismiss-btn" onClick={onDismiss}>
          {isWalkGuidance ? 'Got It' : 'Dismiss'}
        </button>
      </div>
    </div>
  );
}
