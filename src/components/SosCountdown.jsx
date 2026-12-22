import React, { useState, useEffect, useRef } from 'react';
import { alarmAudioService } from '../platform/platformAdapter';

export default function SosCountdown({ onComplete, onCancel }) {
  const [seconds, setSeconds] = useState(5);
  const completedRef = useRef(false);

  useEffect(() => {
    if (seconds === 0 && !completedRef.current) {
      completedRef.current = true;
      alarmAudioService.cancelSpeech();
      onComplete();
    }
  }, [seconds, onComplete]);

  useEffect(() => {
    alarmAudioService.speak(
      'Emergency SOS will be sent in 5 seconds. Tap cancel to abort.',
      { rate: 0.95 }
    );

    const interval = setInterval(() => {
      setSeconds((s) => {
        if (s <= 1) {
          clearInterval(interval);
          return 0;
        }
        return s - 1;
      });
    }, 1000);

    return () => {
      clearInterval(interval);
      alarmAudioService.cancelSpeech();
    };
  }, []);

  const handleCancel = () => {
    alarmAudioService.vibrate([80, 50, 80]);
    alarmAudioService.cancelSpeech();
    onCancel();
  };

  return (
    <div className="ya-sos-countdown-overlay" role="alert" aria-live="assertive">
      <div className="ya-sos-countdown-card">
        <div className="ya-sos-countdown-badge">⚠️ EMERGENCY TRIGGERED</div>
        <h2 className="ya-sos-countdown-title">Deliberate Shake Detected</h2>
        <div className="ya-sos-countdown-number">{seconds}</div>
        <p className="ya-sos-countdown-subtitle">
          Left → Right → Left pattern confirmed.
          <br />
          Sending live GPS location to paired guardians and contacts in {seconds}s.
        </p>

        <button type="button" className="ya-sos-countdown-cancel" onClick={handleCancel}>
          ✕ CANCEL SOS
        </button>
      </div>
    </div>
  );
}
