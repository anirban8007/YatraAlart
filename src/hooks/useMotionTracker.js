import { useRef, useState, useEffect } from 'react';
import { distanceM } from '../utils/haversine';
import { useApp } from '../context/AppContext';

const MAX_WINDOW = 5;
const MOVING_THRESHOLD = 2; // km/h
const MIN_SAMPLE_SEC = 2;
const MAX_PLAUSIBLE_KMH = 180; // supports high-speed express trains

export function useMotionTracker(liveSpeedMps = null) {
  const { currentLat, currentLng, journeyStarted, setJourneyStarted } = useApp();

  const speedWindow = useRef([]);
  const lastPosition = useRef(null);
  const lastPositionTime = useRef(null);

  const [avgSpeed, setAvgSpeed] = useState(0);
  const [isMoving, setIsMoving] = useState(false);
  const [samplesCount, setSamplesCount] = useState(0);

  useEffect(() => {
    if (!currentLat || !currentLng) return;

    const now = Date.now();
    const hasHardwareSpeed =
      typeof liveSpeedMps === 'number' &&
      Number.isFinite(liveSpeedMps) &&
      liveSpeedMps >= 0 &&
      liveSpeedMps <= MAX_PLAUSIBLE_KMH / 3.6;

    let speedKmh = null;

    if (hasHardwareSpeed) {
      // Prefer direct GPS Doppler speed (matches top status bar readout without haversine spike noise)
      speedKmh = liveSpeedMps * 3.6;
      lastPosition.current = { lat: currentLat, lng: currentLng };
      lastPositionTime.current = now;
    } else {
      if (lastPosition.current === null) {
        lastPosition.current = { lat: currentLat, lng: currentLng };
        lastPositionTime.current = now;
        return;
      }

      const timeDiffSec = (now - lastPositionTime.current) / 1000;
      if (timeDiffSec < MIN_SAMPLE_SEC) return;

      const dist = distanceM(
        lastPosition.current.lat,
        lastPosition.current.lng,
        currentLat,
        currentLng
      );

      const derived = (dist / 1000) / (timeDiffSec / 3600);
      lastPosition.current = { lat: currentLat, lng: currentLng };
      lastPositionTime.current = now;

      if (!Number.isFinite(derived) || derived > MAX_PLAUSIBLE_KMH) {
        return;
      }
      speedKmh = derived;
    }

    speedWindow.current.push(speedKmh);
    if (speedWindow.current.length > MAX_WINDOW) {
      speedWindow.current.shift();
    }

    const total = speedWindow.current.reduce((sum, val) => sum + val, 0);
    const avg = total / speedWindow.current.length;
    setAvgSpeed(avg);
    setSamplesCount(speedWindow.current.length);

    const moving = avg > MOVING_THRESHOLD;
    setIsMoving(moving);

    if (moving && !journeyStarted) {
      setJourneyStarted(true);
    }
  }, [currentLat, currentLng, liveSpeedMps, journeyStarted, setJourneyStarted]);

  function predictETA(remainingDistanceKm) {
    if (avgSpeed < MOVING_THRESHOLD || remainingDistanceKm <= 0) return null;
    return Math.round((remainingDistanceKm / avgSpeed) * 60);
  }

  function reset() {
    speedWindow.current = [];
    lastPosition.current = null;
    lastPositionTime.current = null;
    setAvgSpeed(0);
    setIsMoving(false);
    setSamplesCount(0);
  }

  return {
    avgSpeed: Math.round(avgSpeed * 10) / 10,
    isMoving,
    predictETA,
    reset,
    samplesCount,
    maxSamples: MAX_WINDOW,
  };
}
