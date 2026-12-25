import { useEffect, useRef, useState } from 'react';
import { locationService } from '../platform/platformAdapter';

const GPS_OPTIONS = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 15000,
};

const WATCHDOG_INTERVAL_MS = 5000;
const SOFT_KICKSTART_THRESHOLD_MS = 10000;
const STALE_FIX_THRESHOLD_MS = 12000;
const HARD_RESTART_THRESHOLD_MS = 20000;
const RECOVERY_BACKOFF_MS = 2500;
const MAX_COARSE_ACCURACY_M = 250;
const SHARP_FIX_ACCURACY_M = 100;
const SHARP_FIX_RECENCY_MS = 30000;
const MAX_PLAUSIBLE_SPEED_MPS = 50; // 180 km/h (supports express/Vande Bharat trains)

function isValidCoordinate(lat, lng) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false; // Null Island invalid fix
  return true;
}

export const useGpsTracking = (onLocationUpdate) => {
  const onLocationUpdateRef = useRef(onLocationUpdate);
  onLocationUpdateRef.current = onLocationUpdate;

  const [gpsStatus, setGpsStatus] = useState('locating'); // 'locating' | 'active' | 'denied' | 'unavailable' | 'timeout' | 'unsupported'
  const [gpsError, setGpsError] = useState(null);
  const [isStale, setIsStale] = useState(false);
  const [lastFixTimestamp, setLastFixTimestamp] = useState(null);
  const [retryTick, setRetryTick] = useState(0);

  const retryGps = () => {
    setGpsStatus('locating');
    setGpsError(null);
    setIsStale(false);
    setRetryTick((n) => n + 1);
  };

  useEffect(() => {
    if (!locationService.isSupported()) {
      setGpsStatus('unsupported');
      setGpsError('Geolocation is not supported by this browser.');
      console.warn('Geolocation API is not supported by this browser.');
      return undefined;
    }

    let unmounted = false;
    let permissionDenied = false;
    let watchId = null;
    let restartTimer = null;
    let lastFixTs = Date.now();
    let lastWatchRestartTs = Date.now();
    let lastKickstartTs = 0;
    let hasReceivedFix = false;
    let lastAcceptedFix = null; // { latitude, longitude, accuracy, timestamp }

    const clearCurrentWatch = () => {
      if (watchId !== null && watchId !== undefined) {
        locationService.clearWatch(watchId);
        watchId = null;
      }
    };

    const scheduleRestart = (delayMs = RECOVERY_BACKOFF_MS) => {
      if (unmounted || permissionDenied || restartTimer !== null) return;
      restartTimer = setTimeout(() => {
        restartTimer = null;
        if (!unmounted && !permissionDenied) {
          startWatch();
        }
      }, delayMs);
    };

    const handlePosition = (position) => {
      if (unmounted || !position?.coords) return;

      const { latitude, longitude, speed, heading, accuracy } = position.coords;
      const fixTime = typeof position.timestamp === 'number' && Number.isFinite(position.timestamp)
        ? position.timestamp
        : Date.now();
      const now = Date.now();

      // Reject strictly invalid coordinates (NaN, out-of-range, 0,0)
      if (!isValidCoordinate(latitude, longitude)) {
        return;
      }

      // Reject massive coarse-tower jumps (>250 m) ONLY when we already have a much sharper recent fix.
      // Moderate indoor-train fixes (50-200 m) and high-speed movement up to 180 km/h (50 m/s) are accepted.
      const acc = typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : null;
      if (
        acc !== null &&
        acc > MAX_COARSE_ACCURACY_M &&
        lastAcceptedFix &&
        lastAcceptedFix.accuracy !== null &&
        lastAcceptedFix.accuracy <= SHARP_FIX_ACCURACY_M &&
        now - lastAcceptedFix.timestamp <= SHARP_FIX_RECENCY_MS
      ) {
        return;
      }

      // Normalize valid speed (accept up to 180 km/h / 50 m/s; treat negative/non-finite as null)
      const validSpeed =
        typeof speed === 'number' &&
        Number.isFinite(speed) &&
        speed >= 0 &&
        speed <= MAX_PLAUSIBLE_SPEED_MPS + 10
          ? speed
          : null;

      hasReceivedFix = true;
      lastFixTs = now;
      lastAcceptedFix = { latitude, longitude, accuracy: acc, timestamp: now };

      setGpsStatus('active');
      setGpsError(null);
      setIsStale(false);
      setLastFixTimestamp(now);

      if (onLocationUpdateRef.current) {
        onLocationUpdateRef.current({
          latitude,
          longitude,
          speed: validSpeed,
          heading: typeof heading === 'number' && Number.isFinite(heading) ? heading : null,
          accuracy: acc,
          timestamp: fixTime,
        });
      }
    };

    const handleError = (err) => {
      if (unmounted) return;
      if (err?.code === 1) {
        // PERMISSION_DENIED — stop watching permanently until user retries
        permissionDenied = true;
        clearCurrentWatch();
        setGpsStatus('denied');
        setGpsError('Location permission denied. Enable GPS access in browser settings.');
      } else if (err?.code === 3) {
        setGpsStatus('timeout');
        setGpsError('GPS signal timed out. Retrying...');
        clearCurrentWatch();
        scheduleRestart(RECOVERY_BACKOFF_MS);
      } else {
        setGpsStatus('unavailable');
        setGpsError(err?.message || 'Location unavailable.');
        clearCurrentWatch();
        scheduleRestart(RECOVERY_BACKOFF_MS);
      }
      console.warn('GPS tracking warning:', err?.message);
    };

    const triggerOneShotKickstart = () => {
      if (unmounted || permissionDenied) return;
      lastKickstartTs = Date.now();
      locationService
        .getCurrentPosition(GPS_OPTIONS)
        .then(handlePosition)
        .catch(() => {
          // Transient error handled quietly; watchPosition recovery continues
        });
    };

    const startWatch = () => {
      if (unmounted || permissionDenied) return;
      lastWatchRestartTs = Date.now();
      clearCurrentWatch();
      watchId = locationService.watchPosition(handlePosition, handleError, GPS_OPTIONS);
    };

    startWatch();

    // Two-stage watchdog:
    // 1. At 10s without a fix: gentle one-shot getCurrentPosition nudge (does NOT abort an in-flight GPS lock!)
    // 2. At 20s without a fix (rate-limited to once per 20s): full watchPosition restart to unstick Android Chrome.
    const watchdogId = setInterval(() => {
      if (unmounted || permissionDenied) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;

      const now = Date.now();
      const ageMs = now - lastFixTs;

      if (ageMs > STALE_FIX_THRESHOLD_MS && hasReceivedFix) {
        setIsStale(true);
      }

      if (ageMs > HARD_RESTART_THRESHOLD_MS && now - lastWatchRestartTs > HARD_RESTART_THRESHOLD_MS) {
        startWatch();
        triggerOneShotKickstart();
      } else if (ageMs > SOFT_KICKSTART_THRESHOLD_MS && now - lastKickstartTs > SOFT_KICKSTART_THRESHOLD_MS) {
        triggerOneShotKickstart();
      }
    }, WATCHDOG_INTERVAL_MS);

    // Recover silently in the background when tab returns to foreground / screen wakes up
    const handleVisibilityChange = () => {
      if (unmounted || permissionDenied) return;
      if (document.visibilityState === 'visible') {
        const ageMs = Date.now() - lastFixTs;
        if (!hasReceivedFix || ageMs > 15000) {
          startWatch();
          triggerOneShotKickstart();
        } else if (ageMs > 6000) {
          triggerOneShotKickstart();
        }
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      unmounted = true;
      clearInterval(watchdogId);
      if (restartTimer !== null) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      clearCurrentWatch();
    };
  }, [retryTick]);

  return { gpsStatus, gpsError, isStale, lastFixTimestamp, retryGps };
};
