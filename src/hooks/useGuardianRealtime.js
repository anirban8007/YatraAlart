import { useEffect, useState, useRef, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../utils/api';
import { useRole } from '../context/RoleContext';

function triggerEmergencyNotification(alert) {
  try {
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('🚨 EMERGENCY SOS ALERT!', {
        body: `A paired traveler has triggered an SOS!\nLive GPS: ${alert.latitude.toFixed(5)}, ${alert.longitude.toFixed(5)}`,
        icon: '/images/icon.png',
        tag: `sos-${alert.id}`,
        requireInteraction: true,
      });
    }

    if (navigator.vibrate) {
      try { navigator.vibrate([500, 250, 500, 250, 500]); } catch (_e) {}
    }
  } catch (err) {
    console.warn('Error triggering SOS notification popup:', err);
  }
}

export function useGuardianRealtime() {
  const { userId } = useRole();
  const [activeAlerts, setActiveAlerts] = useState([]);
  const [pairedTravelers, setPairedTravelers] = useState([]);
  const [syncError, setSyncError] = useState(null);
  const [notificationPermission, setNotificationPermission] = useState(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  const notifiedAlertIdsRef = useRef(new Set());
  const monitoredIdsRef = useRef(new Set());

  const requestNotificationPermission = useCallback(async () => {
    try {
      if (typeof window !== 'undefined' && 'Notification' in window) {
        const result = await Notification.requestPermission();
        setNotificationPermission(result);
        return result;
      }
    } catch (err) {
      console.warn('Notification permission check failed:', err);
    }
    return 'unsupported';
  }, []);

  const resolveAlert = async (alertId) => {
    try {
      const { error } = await supabase
        .from('sos_alerts')
        .update({ status: 'resolved' })
        .eq('id', alertId);
      if (error) {
        setSyncError(error.message);
        return;
      }
      setActiveAlerts((prev) => prev.filter((a) => a.id !== alertId));
      notifiedAlertIdsRef.current.delete(alertId);
    } catch (e) {
      setSyncError(e.message || 'Failed to resolve alert.');
      console.warn('Failed to resolve alert:', e);
    }
  };

  useEffect(() => {
    if (!userId) return undefined;
    if (!isSupabaseConfigured) {
      setSyncError('Supabase is not configured. Set VITE_SUPABASE_ANON_KEY in deployment env vars.');
      return undefined;
    }

    let subscription;
    let pollInterval;
    let isMounted = true;

    const syncPairingsAndAlerts = async () => {
      try {
        const { data: pairings, error: pErr } = await supabase
          .from('guardian_pairings')
          .select('traveler_id, guardian_id')
          .or(`guardian_id.eq.${userId},traveler_id.eq.${userId}`)
          .eq('status', 'active');

        if (pErr) {
          if (isMounted) setSyncError(pErr.message);
          return;
        }

        const ids = new Set();
        ids.add(userId);

        if (pairings) {
          pairings.forEach((p) => {
            if (p.guardian_id === userId && p.traveler_id) ids.add(p.traveler_id);
            if (p.traveler_id === userId && p.guardian_id) ids.add(p.guardian_id);
          });
        }

        const externalTravelers = Array.from(ids).filter((id) => id !== userId);
        if (isMounted) {
          setPairedTravelers(externalTravelers);
        }
        monitoredIdsRef.current = ids;

        const monitoredArray = Array.from(ids);
        if (monitoredArray.length === 0) return;

        const { data: alerts, error: aErr } = await supabase
          .from('sos_alerts')
          .select('*')
          .in('traveler_id', monitoredArray)
          .eq('status', 'active')
          .order('timestamp', { ascending: false });

        if (aErr) {
          if (isMounted) setSyncError(aErr.message);
          return;
        }

        if (isMounted) {
          setSyncError(null);
          setActiveAlerts(alerts || []);
          (alerts || []).forEach((alert) => {
            if (!notifiedAlertIdsRef.current.has(alert.id)) {
              notifiedAlertIdsRef.current.add(alert.id);
              triggerEmergencyNotification(alert);
            }
          });
        }
      } catch (err) {
        if (isMounted) setSyncError(err.message || 'Unable to reach Supabase.');
        console.warn('Sync pairings and alerts error:', err);
      }
    };

    const setupRealtime = async () => {
      await syncPairingsAndAlerts();

      pollInterval = setInterval(() => {
        syncPairingsAndAlerts();
      }, 3500);

      try {
        subscription = supabase
          .channel('public:sos_alerts_channel')
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'sos_alerts',
            },
            (payload) => {
              const newAlert = payload.new;
              if (!newAlert) return;

              if (monitoredIdsRef.current.has(newAlert.traveler_id) && newAlert.status === 'active') {
                if (isMounted) {
                  setActiveAlerts((prev) => {
                    const existingIndex = prev.findIndex((a) => a.id === newAlert.id);
                    if (existingIndex >= 0) {
                      const updated = [...prev];
                      updated[existingIndex] = newAlert;
                      return updated;
                    }
                    return [newAlert, ...prev];
                  });
                }

                if (!notifiedAlertIdsRef.current.has(newAlert.id)) {
                  notifiedAlertIdsRef.current.add(newAlert.id);
                  triggerEmergencyNotification(newAlert);
                }
              } else if (newAlert.status === 'resolved') {
                if (isMounted) {
                  setActiveAlerts((prev) => prev.filter((a) => a.id !== newAlert.id));
                }
                notifiedAlertIdsRef.current.delete(newAlert.id);
              }
            }
          )
          .subscribe();
      } catch (e) {
        console.warn('Realtime subscription error:', e);
      }
    };

    setupRealtime();

    return () => {
      isMounted = false;
      if (pollInterval) clearInterval(pollInterval);
      if (subscription) supabase.removeChannel(subscription);
    };
  }, [userId]);

  return {
    activeAlerts,
    pairedTravelers,
    resolveAlert,
    syncError,
    notificationPermission,
    requestNotificationPermission,
  };
}
