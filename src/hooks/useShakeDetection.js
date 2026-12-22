import { useEffect, useRef } from 'react';
import { alarmAudioService } from '../platform/platformAdapter';

let shakeConfig = {
  motionThreshold: 13.0, // m/s^2 for browser DeviceMotionEvent
  timeWindowMs: 2500,
  cooldownMs: 5000,
};

export function needsMotionPermission() {
  return (
    typeof window !== 'undefined' &&
    typeof window.DeviceMotionEvent !== 'undefined' &&
    typeof window.DeviceMotionEvent.requestPermission === 'function'
  );
}

/**
 * Must be called inside a user gesture handler (click/tap) on iOS 13+ Safari.
 */
export async function requestMotionPermission() {
  if (!needsMotionPermission()) {
    return 'granted';
  }
  try {
    return await window.DeviceMotionEvent.requestPermission();
  } catch (err) {
    console.warn('Motion permission request failed:', err);
    return 'denied';
  }
}

/**
 * Web equivalent of native ShakeDetectionModule.
 * Listens for Left -> Right -> Left lateral acceleration via DeviceMotionEvent
 * on supported mobile browsers.
 */
export const useShakeDetection = (onTriggerSos, enabled = true) => {
  const callbackRef = useRef(onTriggerSos);
  callbackRef.current = onTriggerSos;

  const patternRef = useRef([]);
  const lastMotionTimeRef = useRef(0);
  const cooldownUntilRef = useRef(0);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      return undefined;
    }

    const handleMotion = (event) => {
      const acc = event.acceleration || event.accelerationIncludingGravity;
      if (!acc || acc.x == null) return;

      const now = Date.now();
      if (now < cooldownUntilRef.current) return;

      const xMs2 = acc.x;
      if (Math.abs(xMs2) < shakeConfig.motionThreshold) return;

      const direction = xMs2 > 0 ? 'RIGHT' : 'LEFT';

      if (patternRef.current.length > 0 && patternRef.current[patternRef.current.length - 1] === direction) {
        return;
      }

      if (now - lastMotionTimeRef.current > shakeConfig.timeWindowMs) {
        patternRef.current = [];
      }

      lastMotionTimeRef.current = now;
      patternRef.current.push(direction);
      if (patternRef.current.length > 3) {
        patternRef.current.shift();
      }

      const pattern = patternRef.current.join('-');
      if (pattern === 'LEFT-RIGHT-LEFT' || pattern === 'RIGHT-LEFT-RIGHT') {
        patternRef.current = [];
        cooldownUntilRef.current = now + shakeConfig.cooldownMs;
        alarmAudioService.vibrate([300, 100, 300]);
        if (callbackRef.current) {
          callbackRef.current();
        }
      }
    };

    window.addEventListener('devicemotion', handleMotion);
    return () => {
      window.removeEventListener('devicemotion', handleMotion);
    };
  }, [enabled]);
};

export const configureShakeDetection = (motionThreshold = 13.0, timeWindowMs = 2500, cooldownMs = 5000) => {
  shakeConfig = { motionThreshold, timeWindowMs, cooldownMs };
};
