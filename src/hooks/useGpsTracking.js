import { useEffect, useRef, useState } from 'react';

export const useGpsTracking = (onLocationUpdate) => {
  const onLocationUpdateRef = useRef(onLocationUpdate);
  onLocationUpdateRef.current = onLocationUpdate;

  const [gpsStatus, setGpsStatus] = useState('locating'); // 'locating' | 'active' | 'denied' | 'unavailable' | 'timeout' | 'unsupported'
  const [gpsError, setGpsError] = useState(null);
  const [retryTick, setRetryTick] = useState(0);

  const retryGps = () => {
    setGpsStatus('locating');
    setGpsError(null);
    setRetryTick((n) => n + 1);
  };

  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsStatus('unsupported');
      setGpsError('Geolocation is not supported by this browser.');
      console.warn('Geolocation API is not supported by this browser.');
      return undefined;
    }

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        setGpsStatus('active');
        setGpsError(null);
        if (onLocationUpdateRef.current && position?.coords) {
          onLocationUpdateRef.current({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            speed: position.coords.speed,
            heading: position.coords.heading,
          });
        }
      },
      (err) => {
        if (err.code === 1) {
          setGpsStatus('denied');
          setGpsError('Location permission denied. Enable GPS access in browser settings.');
        } else if (err.code === 3) {
          setGpsStatus('timeout');
          setGpsError('GPS signal timed out. Retrying...');
        } else {
          setGpsStatus('unavailable');
          setGpsError(err.message || 'Location unavailable.');
        }
        console.warn('GPS tracking warning:', err.message);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [retryTick]);

  return { gpsStatus, gpsError, retryGps };
};
