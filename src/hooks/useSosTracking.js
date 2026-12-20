import { useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useRole } from '../context/RoleContext';
import { alertDialog } from '../context/AlertContext';
import { sendSos, supabase } from '../utils/api';

export function useSosTracking() {
  const { currentLat, currentLng } = useApp();
  const { userId } = useRole();
  const [isSosActive, setIsSosActive] = useState(false);
  const [updateCount, setUpdateCount] = useState(0);
  const [sosError, setSosError] = useState(null);
  const intervalRef = useRef(null);
  const latestCoordsRef = useRef({ lat: currentLat, lng: currentLng });

  latestCoordsRef.current = { lat: currentLat, lng: currentLng };

  async function acquireCoordinates() {
    if (latestCoordsRef.current.lat && latestCoordsRef.current.lng) {
      return latestCoordsRef.current;
    }

    if (!navigator.geolocation) {
      const errMsg = 'Location is not supported by this browser. Cannot send emergency SOS with coordinates.';
      setSosError(errMsg);
      alertDialog('Location Permission Required', errMsg);
      return null;
    }

    try {
      const pos = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 5000,
        });
      });

      return {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
      };
    } catch (e) {
      const errMsg = `GPS error: ${e.message || 'Unable to determine location.'}`;
      setSosError(errMsg);
      alertDialog('GPS Error', errMsg);
      return null;
    }
  }

  async function triggerAlert(count) {
    const coords = await acquireCoordinates();
    const effectiveLat = coords?.lat ?? latestCoordsRef.current.lat;
    const effectiveLng = coords?.lng ?? latestCoordsRef.current.lng;

    if (!effectiveLat || !effectiveLng) {
      const errMsg = 'Cannot dispatch SOS: GPS coordinates unavailable.';
      setSosError(errMsg);
      alertDialog('Location Missing', errMsg);
      return;
    }

    if (!userId) {
      const errMsg = 'User ID missing. Please check authentication.';
      setSosError(errMsg);
      alertDialog('Auth Error', errMsg);
      return;
    }

    try {
      setSosError(null);
      await sendSos(effectiveLat, effectiveLng, userId);
    } catch (e) {
      const errMsg = e.message || 'Network / server error while dispatching SOS';
      console.warn('Failed to send SOS update:', errMsg);
      setSosError(errMsg);

      if (count === 1) {
        alertDialog(
          'SOS Dispatch Warning',
          `Could not confirm server transmission: ${errMsg}. We will continue retrying every 60 seconds.`
        );
      }
    }
  }

  async function startSOS() {
    if (isSosActive) return;

    setIsSosActive(true);
    setUpdateCount(1);
    setSosError(null);

    await triggerAlert(1);

    let count = 1;
    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = setInterval(async () => {
      count += 1;
      setUpdateCount(count);
      await triggerAlert(count);
    }, 60000);
  }

  async function stopSOS() {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    setIsSosActive(false);
    setUpdateCount(0);
    setSosError(null);

    try {
      if (userId) {
        await supabase
          .from('sos_alerts')
          .update({ status: 'resolved' })
          .eq('traveler_id', userId)
          .eq('status', 'active');
      }
    } catch (e) {
      console.warn('Failed to resolve SOS status in Supabase:', e);
    }
  }

  return {
    startSOS,
    stopSOS,
    isSosActive,
    updateCount,
    sosError,
    clearSosError: () => setSosError(null),
  };
}
