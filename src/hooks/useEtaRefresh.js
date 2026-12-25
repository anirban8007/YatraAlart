import { useEffect, useRef, useState } from 'react';
import { getDirections } from '../utils/api';
import { useMotionTracker } from './useMotionTracker';
import { useApp } from '../context/AppContext';
import { getJSON, setJSON } from '../utils/storage';

const CACHED_ROUTE_KEY = 'cached_route';

function getDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function useEtaRefresh({
  destLat,
  destLng,
  currentLat,
  currentLng,
  setRouteCoords,
  setRouteDistance,
  setRouteTime,
  setCurrentDurationMin,
  onRouteRefreshed,
  isTrainMode = false,
}) {
  const { offlineMode } = useApp();
  const [isOffline, setIsOffline] = useState(!navigator.onLine || offlineMode);
  const { avgSpeed } = useMotionTracker();

  const latestLoc = useRef({ lat: currentLat, lng: currentLng });
  const latestDest = useRef({ lat: destLat, lng: destLng });
  const latestSpeed = useRef(avgSpeed);
  const isTrainRef = useRef(isTrainMode);
  const offlineModeRef = useRef(offlineMode);
  const onRouteRefreshedRef = useRef(onRouteRefreshed);

  useEffect(() => { latestLoc.current = { lat: currentLat, lng: currentLng }; }, [currentLat, currentLng]);
  useEffect(() => { latestDest.current = { lat: destLat, lng: destLng }; }, [destLat, destLng]);
  useEffect(() => { latestSpeed.current = avgSpeed; }, [avgSpeed]);
  useEffect(() => { isTrainRef.current = isTrainMode; }, [isTrainMode]);
  useEffect(() => { onRouteRefreshedRef.current = onRouteRefreshed; }, [onRouteRefreshed]);
  useEffect(() => {
    offlineModeRef.current = offlineMode;
    setIsOffline(!navigator.onLine || offlineMode);
  }, [offlineMode]);

  useEffect(() => {
    const handleOnline = () => setIsOffline(offlineModeRef.current);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!destLat || !destLng || isTrainMode) return;
    const restoreCached = async () => {
      if (!navigator.onLine || offlineModeRef.current) {
        const cached = await getJSON(CACHED_ROUTE_KEY, null);
        if (cached?.routeCoords?.length > 0) {
          setRouteCoords(cached.routeCoords);
        }
      }
    };
    restoreCached();
  }, [destLat, destLng, isTrainMode, setRouteCoords]);

  useEffect(() => {
    if (!destLat || !destLng || isTrainMode) return undefined;

    let inFlight = false;
    let lastRefreshTs = 0;

    const runBackgroundRefresh = async () => {
      if (isTrainRef.current || inFlight) return;
      const lat = latestLoc.current.lat;
      const lng = latestLoc.current.lng;
      const dLat = latestDest.current.lat;
      const dLng = latestDest.current.lng;
      if (!lat || !lng || !dLat || !dLng) return;

      inFlight = true;
      lastRefreshTs = Date.now();
      const offline = !navigator.onLine || offlineModeRef.current;
      setIsOffline(offline);

      // Use the live filtered GPS coordinate directly.
      // (A low-gain Kalman filter sampled once per 30s lagged kilometers behind moving vehicles/trains
      //  and overwrote the trimmed polyline back to an old origin point.)
      if (!offline) {
        try {
          const data = await getDirections(lat, lng, dLat, dLng);
          if (data.geometry?.coordinates) {
            const formattedCoords = data.geometry.coordinates.map(([clng, clat]) => ({
              latitude: clat,
              longitude: clng,
            }));
            setRouteCoords(formattedCoords);
            onRouteRefreshedRef.current?.(formattedCoords, data.distance_km, data.duration_min);
            await setJSON(CACHED_ROUTE_KEY, { routeCoords: formattedCoords, timestamp: Date.now() });
          }
          setRouteDistance(data.distance_km);
          setRouteTime(data.time_str);
          setCurrentDurationMin(data.duration_min);
        } catch (e) {
          console.warn('ETA Refresh failed (will retry in 30s):', e);
        }
      } else {
        try {
          const cached = await getJSON(CACHED_ROUTE_KEY, null);
          if (cached?.routeCoords?.length > 0) {
            setRouteCoords(cached.routeCoords);
          }
        } catch (_e) { /* silent */ }

        const remainingKm = getDistanceKm(lat, lng, dLat, dLng);
        const speed = latestSpeed.current > 2 ? latestSpeed.current : 30;
        const estimatedMin = Math.round((remainingKm / speed) * 60);

        setRouteDistance(remainingKm.toFixed(1));
        setCurrentDurationMin(estimatedMin);
        setRouteTime(
          estimatedMin >= 60
            ? `${Math.floor(estimatedMin / 60)}h ${estimatedMin % 60}min`
            : `${estimatedMin} min`
        );
      }
      inFlight = false;
    };

    const updateInterval = setInterval(runBackgroundRefresh, 30000);

    // Mobile Chrome throttles setInterval when the screen dims or tab goes backgrounded;
    // refresh silently in the background as soon as the traveler wakes the screen or reconnects.
    const handleWakeOrReconnect = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (Date.now() - lastRefreshTs > 10000) {
        runBackgroundRefresh();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleWakeOrReconnect);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleWakeOrReconnect);
    }

    return () => {
      clearInterval(updateInterval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleWakeOrReconnect);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleWakeOrReconnect);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destLat, destLng, isTrainMode]);

  return { isOffline };
}
