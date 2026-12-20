import React, { useEffect, useState } from 'react';

export default function ShakeAnimation({ compact = false }) {
  const [reduceMotion, setReduceMotion] = useState(false);
  const [activeStep, setActiveStep] = useState(1);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq) {
      setReduceMotion(mq.matches);
      const handler = (e) => setReduceMotion(e.matches);
      mq.addEventListener?.('change', handler);
      return () => mq.removeEventListener?.('change', handler);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (reduceMotion) return undefined;

    let cancelled = false;
    let timers = [];

    const runCycle = () => {
      if (cancelled) return;
      setActiveStep(1);
      timers = [
        setTimeout(() => !cancelled && setActiveStep(2), 500),
        setTimeout(() => !cancelled && setActiveStep(3), 1100),
        setTimeout(() => !cancelled && setActiveStep(0), 1700),
        setTimeout(runCycle, 3300),
      ];
    };

    runCycle();
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [reduceMotion]);

  if (reduceMotion) {
    return (
      <div className={`ya-shake-container ${compact ? 'compact' : ''}`}>
        <div className="ya-shake-accessible-title">📱 SOS Activation Pattern</div>
        <div className="ya-shake-pill-row">
          <span className="ya-shake-pill active">1. ⮜ Left</span>
          <span className="ya-shake-arrow">➔</span>
          <span className="ya-shake-pill active">2. Right ⮞</span>
          <span className="ya-shake-arrow">➔</span>
          <span className="ya-shake-pill active">3. ⮜ Left</span>
        </div>
        <p className="ya-shake-sub">
          Shake your phone firmly Left, then Right, then Left within 2 seconds.
        </p>
      </div>
    );
  }

  return (
    <div className={`ya-shake-container ${compact ? 'compact' : ''}`}>
      <div className="ya-shake-pill-row">
        <span className={`ya-shake-pill ${activeStep === 1 ? 'active' : ''}`}>1. ⮜ Left</span>
        <span className="ya-shake-arrow">➔</span>
        <span className={`ya-shake-pill ${activeStep === 2 ? 'active' : ''}`}>2. Right ⮞</span>
        <span className="ya-shake-arrow">➔</span>
        <span className={`ya-shake-pill ${activeStep === 3 ? 'active' : ''}`}>3. ⮜ Left</span>
      </div>

      <div className="ya-shake-stage">
        <span className="ya-shake-track-left">⮜</span>
        <div className="ya-shake-phone">
          <div className="ya-shake-notch" />
          <span className="ya-shake-emoji">🚨</span>
          <span className="ya-shake-label">SOS</span>
        </div>
        <span className="ya-shake-track-right">⮞</span>
      </div>

      <div className="ya-shake-instruction">
        Shake firmly: <span className="ya-shake-highlight">Left → Right → Left</span>
      </div>
      <div className="ya-shake-sub">
        Complete the 3-stroke pattern within 2 seconds to initiate SOS.
      </div>
    </div>
  );
}
