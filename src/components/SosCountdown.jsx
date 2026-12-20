import React, { useState, useEffect, useRef } from 'react';

export default function SosCountdown({ onComplete, onCancel }) {
  const [seconds, setSeconds] = useState(5);
  const completedRef = useRef(false);

  useEffect(() => {
    if (seconds === 0 && !completedRef.current) {
      completedRef.current = true;
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_e) {}
      }
      onComplete();
    }
  }, [seconds, onComplete]);

  useEffect(() => {
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance('Emergency SOS will be sent in 5 seconds. Tap cancel to abort.');
        u.rate = 0.95;
        window.speechSynthesis.speak(u);
      } catch (_e) {}
    }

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
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_e) {}
      }
    };
  }, []);

  const handleCancel = () => {
    if (navigator.vibrate) {
      try { navigator.vibrate([80, 50, 80]); } catch (_e) {}
    }
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_e) {}
    }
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
