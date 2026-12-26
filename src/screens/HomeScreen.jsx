import React, { useState, useEffect, useRef, useCallback } from 'react';
import AlarmPanel from '../components/AlarmPanel';
import AlarmOverlay from '../components/AlarmOverlay';
import YatraMap from '../components/YatraMap';
import SearchBar from '../components/SearchBar';
import SosCountdown from '../components/SosCountdown';
import PairingScreen from './PairingScreen';

import { useApp } from '../context/AppContext';
import { alertDialog } from '../context/AlertContext';
import { wakeLockService } from '../platform/platformAdapter';
import { purgeCompletedTripTrace } from '../utils/dpdpCompliance';
import { useGpsTracking } from '../hooks/useGpsTracking';
import { useEtaRefresh } from '../hooks/useEtaRefresh';
import { downloadRouteTiles } from '../utils/offlineRouting';
import { useMotionTracker } from '../hooks/useMotionTracker';
import { useShakeDetection, needsMotionPermission, requestMotionPermission } from '../hooks/useShakeDetection';
import { useSosTracking } from '../hooks/useSosTracking';
import { useRailwayDetection } from '../hooks/useRailwayDetection';
import { useTrainJourney } from '../hooks/useTrainJourney';

import { getDirections } from '../utils/api';
import { setJSON } from '../utils/storage';
import { distanceM } from '../utils/haversine';
import { getRouteProgress } from '../utils/routeProgress';

export default function HomeScreen() {
  const {
    currentLat, setCurrentLat,
    currentLng, setCurrentLng,
    destLat, setDestLat,
    destLng, setDestLng,
    destName, setDestName,
    routeCoords, setRouteCoords,
    setCurrentDurationMin, currentDurationMin,
    alarmSet, setAlarmSet,
    alarmTriggered, setAlarmTriggered,
    alarmMinutes,
    hasSpeedExceeded2mps, setHasSpeedExceeded2mps,
  } = useApp();

  const [liveSpeedMps, setLiveSpeedMps] = useState(null);
  const { avgSpeed, isMoving } = useMotionTracker(liveSpeedMps);

  const [travelMode, setTravelMode] = useState('road');
  const [routeDistance, setRouteDistance] = useState(null);
  const [routeTime, setRouteTime] = useState(null);

  const [showCountdown, setShowCountdown] = useState(false);
  const [isRouting, setIsRouting] = useState(false);
  const [showAlarmOverlay, setShowAlarmOverlay] = useState(false);
  const [showPairing, setShowPairing] = useState(false);
  const [showMotionPrompt, setShowMotionPrompt] = useState(() => needsMotionPermission());
  const [coachPoliteMode, setCoachPoliteMode] = useState(true);
  const [alarmOverlayMeta, setAlarmOverlayMeta] = useState({
    stageLabel: null,
    customMessage: null,
    isWalkGuidance: false,
    exitGateNote: null,
  });
  const alertedLegsRef = useRef(new Set());
  const triggeredLegIndexRef = useRef(null);

  // Left-side sliding drawer state (max 50vw desktop/tablet, 85vw mobile)
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const [isDraggingPanel, setIsDraggingPanel] = useState(false);
  const [dragTranslateX, setDragTranslateX] = useState(null);
  const panelRef = useRef(null);
  const dragStartXRef = useRef(0);
  const dragStartOpenRef = useRef(true);
  const dragPanelWidthRef = useRef(420);
  const dragMovedRef = useRef(false);

  const lastRerouteTime = useRef(0);
  const lastRerouteLoc = useRef(null);
  const isReroutingRef = useRef(false);

  const fullRouteCoordsRef = useRef([]);
  const initialDistanceKmRef = useRef(null);
  const initialDurationMinRef = useRef(null);
  const lastProgressSegIdxRef = useRef(0);
  const consecutiveAlarmTriggersRef = useRef(0);
  const lastLiveFixRef = useRef(null);
  const [liveSpeedKmh, setLiveSpeedKmh] = useState(null);

  const { startSOS, stopSOS, isSosActive, updateCount, sosError } = useSosTracking();

  // Fetch Road Route Helper (supports silent background reroutes with no flashing loader)
  const fetchRoadRoute = useCallback(async (targetLat, targetLng, originLat = null, originLng = null, { silent = false } = {}) => {
    const fromLat = originLat ?? currentLat;
    const fromLng = originLng ?? currentLng;
    if (!fromLat || !fromLng || !targetLat || !targetLng) return;
    if (!silent) setIsRouting(true);
    try {
      const data = await getDirections(fromLat, fromLng, targetLat, targetLng);
      if (data.geometry && data.geometry.coordinates) {
        const formattedCoords = data.geometry.coordinates.map(([lng, lat]) => ({
          latitude: lat,
          longitude: lng,
        }));
        setRouteCoords(formattedCoords);

        fullRouteCoordsRef.current = formattedCoords;
        initialDistanceKmRef.current = parseFloat(data.distance_km) || 1;
        initialDurationMinRef.current = data.duration_min || 1;
        lastProgressSegIdxRef.current = 0;

        setRouteDistance(data.distance_km);
        setRouteTime(data.time_str);
        setCurrentDurationMin(data.duration_min);

        setJSON('cached_route', { routeCoords: formattedCoords, timestamp: Date.now() });

        if (!silent) {
          try {
            const finalDestLabel = destName?.split(',')?.[0]?.trim() || 'Destination';
            const distM = Math.round((parseFloat(data.distance_km) || 0) * 1000);
            const durSec = Math.round((data.duration_min || 0) * 60);
            window.dispatchEvent(
              new CustomEvent('yatraalert:active-route-changed', {
                detail: {
                  mode: 'road',
                  candidateId: null,
                  label: 'Road Route',
                  legs: [
                    {
                      id: 'road_leg_1',
                      order: 1,
                      modality_class: 'ROAD',
                      type: 'road',
                      from_station_name: 'Current Location',
                      to_station_name: finalDestLabel,
                      line_name: null,
                      line_color: null,
                      is_transfer: false,
                      baseline_distance_m: distM,
                      baseline_duration_sec: durSec,
                      targetLat,
                      targetLng,
                      coords: formattedCoords,
                    },
                  ],
                },
              })
            );
          } catch (_e) {
            // Non-critical event hook
          }

          try {
            const lats = formattedCoords.map((c) => c.latitude);
            const lngs = formattedCoords.map((c) => c.longitude);
            downloadRouteTiles(`route_${Date.now()}`, {
              minLat: Math.min(...lats),
              maxLat: Math.max(...lats),
              minLng: Math.min(...lngs),
              maxLng: Math.max(...lngs),
            });
          } catch (tileErr) {
            console.warn('Offline tile download failed (non-critical):', tileErr);
          }
        }
      }
    } catch (e) {
      console.error('Routing Error', e);
    }
    if (!silent) setIsRouting(false);
  }, [currentLat, currentLng, setCurrentDurationMin, setRouteCoords]);

  // GPS Location Updates, Live Blue Path Trimming & Off-Route Recalculation
  const { gpsStatus, gpsError, isStale: isGpsStale, retryGps } = useGpsTracking((location) => {
    const lat = location.latitude;
    const lng = location.longitude;
    const speed = location.speed;
    const fixTs = location.timestamp || Date.now();

    setCurrentLat(lat);
    setCurrentLng(lng);
    setLiveSpeedMps(
      typeof speed === 'number' && Number.isFinite(speed) && speed >= 0 ? speed : null
    );

    // Derive fresh live speed on every fix:
    // - Prefer positive coords.speed (> 0)
    // - If coords.speed is null or 0 (Android Chrome can report 0 between Doppler locks),
    //   compute displacement speed once dtSec >= 1s without resetting the anchor on sub-1s fixes.
    let computedSpeedKmh = null;
    if (speed !== null && speed !== undefined && speed > 0) {
      computedSpeedKmh = Math.round(speed * 3.6 * 10) / 10;
      lastLiveFixRef.current = { latitude: lat, longitude: lng, timestamp: fixTs };
    } else if (!lastLiveFixRef.current) {
      lastLiveFixRef.current = { latitude: lat, longitude: lng, timestamp: fixTs };
      if (speed === 0) computedSpeedKmh = 0;
    } else {
      const dtSec = (fixTs - lastLiveFixRef.current.timestamp) / 1000;
      if (dtSec >= 1) {
        const dM = distanceM(
          lastLiveFixRef.current.latitude,
          lastLiveFixRef.current.longitude,
          lat,
          lng
        );
        const derivedKmh = (dM / dtSec) * 3.6;
        if (Number.isFinite(derivedKmh) && derivedKmh <= 180) {
          computedSpeedKmh = dM >= 3 ? Math.round(derivedKmh * 10) / 10 : 0;
        }
        lastLiveFixRef.current = { latitude: lat, longitude: lng, timestamp: fixTs };
      }
    }

    if (computedSpeedKmh !== null) {
      setLiveSpeedKmh(computedSpeedKmh);
    }

    const currentSpeedKmh = computedSpeedKmh !== null ? computedSpeedKmh : avgSpeed;
    if ((speed !== null && speed !== undefined && speed >= 2.0) || currentSpeedKmh >= 7.2) {
      if (!hasSpeedExceeded2mps) {
        setHasSpeedExceeded2mps(true);
      }
    }

    const masterRoute = fullRouteCoordsRef.current.length >= 2 ? fullRouteCoordsRef.current : routeCoords;

    if (travelMode === 'road' && destLat && destLng && masterRoute && masterRoute.length >= 2) {
      const progress = getRouteProgress(
        { latitude: lat, longitude: lng },
        masterRoute,
        55,
        lastProgressSegIdxRef.current
      );

      lastProgressSegIdxRef.current = progress.segmentIndex;

      if (progress.isOffRoute) {
        const now = Date.now();
        const distFromLastReroute = lastRerouteLoc.current
          ? distanceM(lat, lng, lastRerouteLoc.current.lat, lastRerouteLoc.current.lng)
          : Infinity;

        if (now - lastRerouteTime.current > 4000 && distFromLastReroute > 25 && !isReroutingRef.current) {
          lastRerouteTime.current = now;
          lastRerouteLoc.current = { lat, lng };
          isReroutingRef.current = true;
          fetchRoadRoute(destLat, destLng, lat, lng, { silent: true }).finally(() => {
            isReroutingRef.current = false;
          });
        }
      } else {
        if (progress.trimmedCoords && progress.trimmedCoords.length >= 2) {
          setRouteCoords(progress.trimmedCoords);
        }

        if (progress.remainingDistanceKm) {
          setRouteDistance(progress.remainingDistanceKm);

          const initDist = initialDistanceKmRef.current || parseFloat(progress.remainingDistanceKm) || 1;
          const initDur = initialDurationMinRef.current || 30;
          const remDist = parseFloat(progress.remainingDistanceKm);

          const progressRatio = Math.max(0, Math.min(1.2, remDist / initDist));
          const remainingMin = Math.max(1, Math.round(progressRatio * initDur));

          setCurrentDurationMin(remainingMin);
          setRouteTime(
            remainingMin >= 60
              ? `${Math.floor(remainingMin / 60)}h ${remainingMin % 60}min`
              : `${remainingMin} min`
          );
        }
      }
    }
  });

  // Railway Detection
  const {
    isTrainJourney,
    dismissTrainJourney,
    stationName,
    nearestTrackDistKm,
    proximityWarning,
    dismissProximityWarning,
  } = useRailwayDetection(currentLat, currentLng, isMoving);

  // Multi-Modal Train Journey Hook
  const {
    isTrainMode,
    activeLegIndex,
    legs: trainLegs,
    activeLeg,
    originStation,
    destStation,
    isCalculating: isTrainCalculating,
    narrationSummary,
    cacheHit,
    missedStopInfo,
    nearbyOriginStations,
    selectedOriginStationId,
    candidateRoutes,
    selectedCandidateId,
    clearMissedStop,
    startTrainMode,
    selectOriginStation,
    selectRouteCandidate,
    clearTrainMode,
    setLeg,
  } = useTrainJourney({
    currentLat,
    currentLng,
    destLat,
    destLng,
    destName,
    avgSpeed,
    isTrainJourneyDetected: isTrainJourney,
    setCurrentDurationMin,
    setRouteDistance,
    setRouteTime,
    setRouteCoords,
  });

  // Reset per-leg alarm tracker when alarm is disarmed or route cleared
  useEffect(() => {
    if (!alarmSet) {
      alertedLegsRef.current.clear();
      triggeredLegIndexRef.current = null;
      setAlarmOverlayMeta({
        stageLabel: null,
        customMessage: null,
        isWalkGuidance: false,
        exitGateNote: null,
      });
    }
  }, [alarmSet]);

  // Helper: reverse route back to a missed station (>1 km overshoot)
  const handleReverseRouteToMissed = useCallback(async () => {
    if (!missedStopInfo?.lat || !missedStopInfo?.lng) return;
    triggeredLegIndexRef.current = null;
    setShowAlarmOverlay(false);
    setAlarmTriggered(false);
    clearMissedStop();
    clearTrainMode();
    setTravelMode('road');
    const reverseLabel = `${missedStopInfo.stationName} (Reverse Route)`;
    setDestLat(missedStopInfo.lat);
    setDestLng(missedStopInfo.lng);
    setDestName(reverseLabel);
    lastRoutedDest.current = `${missedStopInfo.lat},${missedStopInfo.lng}`;
    await fetchRoadRoute(missedStopInfo.lat, missedStopInfo.lng, currentLat, currentLng);
  }, [missedStopInfo, clearMissedStop, clearTrainMode, fetchRoadRoute, currentLat, currentLng, setAlarmTriggered, setDestLat, setDestLng, setDestName]);

  // Watch ETA, Distance & Multi-Leg Cascade to Trigger Alarm (ALL v1.0 safety gates preserved)
  useEffect(() => {
    if (!alarmSet) {
      consecutiveAlarmTriggersRef.current = 0;
      return;
    }

    // ── MULTI-LEG ALARM CASCADE (Train+Road mode) ──
    if (isTrainMode && activeLeg) {
      if (alertedLegsRef.current.has(activeLegIndex)) {
        consecutiveAlarmTriggersRef.current = 0;
        return;
      }

      const mod = String(activeLeg.modality_class || '').toUpperCase();

      // Any WALK leg (interchange transfer or short last-mile walk): quiet visual/voice pedestrian guidance (NO loud siren)
      if (mod === 'WALK') {
        alertedLegsRef.current.add(activeLegIndex);
        triggeredLegIndexRef.current = activeLegIndex;
        const meters = activeLeg.baseline_distance_m != null
          ? Math.round(activeLeg.baseline_distance_m)
          : Math.round(parseFloat(activeLeg.distanceKm || 0) * 1000);
        const mins = activeLeg.durationMin || Math.max(1, Math.round((activeLeg.baseline_duration_sec || 0) / 60));
        const walkLabel = activeLeg.is_transfer ? 'INTERCHANGE WALK' : 'WALK GUIDANCE';
        const walkTarget = activeLeg.targetName || activeLeg.to_station_name || destName?.split(',')?.[0]?.trim() || 'your destination';
        setAlarmOverlayMeta({
          stageLabel: walkLabel,
          customMessage: activeLeg.is_transfer
            ? `Walk ${meters} m (${mins} min) to ${walkTarget} to transfer.`
            : `Walk ${meters} m (${mins} min) to ${walkTarget}.`,
          isWalkGuidance: true,
          exitGateNote: activeLeg.from_gate || activeLeg.to_gate || null,
        });
        setAlarmTriggered(true);
        setShowAlarmOverlay(true);
        return;
      }

      // v1.0 Departure Safety Gate (2.0 m/s / 7.2 km/h) still enforced!
      if (!hasSpeedExceeded2mps) {
        consecutiveAlarmTriggersRef.current = 0;
        return;
      }

      const isFirstLeg = activeLegIndex === 0;
      const isFinalLeg = activeLegIndex === trainLegs.length - 1;
      const targetLat = activeLeg.targetLat ?? (isFinalLeg ? destLat : isFirstLeg ? originStation?.lat : destStation?.lat);
      const targetLng = activeLeg.targetLng ?? (isFinalLeg ? destLng : isFirstLeg ? originStation?.lng : destStation?.lng);
      const straightKm = currentLat && currentLng && targetLat != null && targetLng != null
        ? distanceM(currentLat, currentLng, targetLat, targetLng) / 1000
        : null;

      let shouldFireLeg = false;
      let stageLabel = 'ALARM';
      let customMessage = null;
      let exitGateNote = activeLeg.from_gate || activeLeg.to_gate || null;

      if (mod === 'ROAD') {
        const speedKmh = Math.max(avgSpeed || 0, 25);
        const legRemainingMin = straightKm != null
          ? (straightKm / speedKmh) * 60
          : activeLeg.durationMin;

        if (!isFinalLeg) {
          // Earlier ROAD leg (e.g. Leg 1 to boarding station): alert 3 min before (capped if shorter)
          const rawLeadMin = 3;
          const leadMin = activeLeg.durationMin > 0 && activeLeg.durationMin < rawLeadMin
            ? Math.max(1, activeLeg.durationMin)
            : rawLeadMin;
          const maxPlausibleKm = Math.max(1.5, (leadMin / 60) * 75 + 1.0);
          if (legRemainingMin != null && legRemainingMin <= leadMin && (straightKm == null || straightKm <= maxPlausibleKm)) {
            shouldFireLeg = true;
            stageLabel = 'BOARDING SOON';
            customMessage = `${Math.max(1, Math.round(legRemainingMin))} min to ${activeLeg.targetName || activeLeg.to_station_name || originStation?.name || 'boarding station'}. Prepare to board!`;
          }
        } else {
          // Final ROAD leg (e.g. Leg 3 to traveler's destination): respect user's alarmMinutes slider
          const baseLeadMin = Math.max(1, alarmMinutes || 5);
          const leadMin = activeLeg.durationMin > 0 && activeLeg.durationMin < baseLeadMin
            ? Math.max(1, activeLeg.durationMin)
            : baseLeadMin;
          const maxPlausibleKm = Math.max(1.5, (leadMin / 60) * 75 + 1.0);
          if (legRemainingMin != null && legRemainingMin <= leadMin && (straightKm == null || straightKm <= maxPlausibleKm)) {
            shouldFireLeg = true;
            stageLabel = 'ARRIVING SOON';
            const finalDestLabel = activeLeg.targetName || activeLeg.to_station_name || destName?.split(',')?.[0]?.trim() || 'your destination';
            customMessage = `Arriving at ${finalDestLabel} in ~${Math.max(1, Math.round(legRemainingMin))} min! Please get ready.`;
          }
        }
      } else {
        // Leg 2 (METRO / SUBURBAN_RAIL / MAINLINE_RAIL / RRTS): chosen lead time OR 2 stops before alighting
        const railSpeedKmh = mod === 'METRO' ? 34 : 60;
        const legRemainingMin = straightKm != null
          ? ((straightKm * 1.2) / railSpeedKmh) * 60
          : activeLeg.durationMin;
        const legTotalKm = Math.max(0.5, parseFloat(activeLeg.distanceKm || 1));
        const estStopsLeft = activeLeg.stops_count && straightKm != null
          ? Math.ceil((straightKm / legTotalKm) * activeLeg.stops_count)
          : null;
        const maxPlausibleKm = Math.max(1.5, (alarmMinutes / 60) * 75 + 1.0);
        const withinPlausible = straightKm == null || straightKm <= maxPlausibleKm;

        const timeHit = legRemainingMin != null && legRemainingMin <= alarmMinutes && withinPlausible;
        const stopsHit = estStopsLeft != null && estStopsLeft <= 2 && estStopsLeft >= 0;

        if (timeHit || stopsHit) {
          shouldFireLeg = true;
          stageLabel = mod === 'METRO' ? 'METRO STOP ALERT' : 'TRAIN STOP ALERT';
          customMessage = stopsHit
            ? `${estStopsLeft <= 1 ? 'Next stop' : `${estStopsLeft} stops left`}! Approaching ${activeLeg.to_station_name || 'your station'}.`
            : `Arriving at ${activeLeg.to_station_name || 'your station'} in ~${Math.max(1, Math.round(legRemainingMin))} min!`;
        }
      }

      // Tight arrival guard: force-ring immediately within 150m of target so arrival never stays silent
      const isArrivalForceRing =
        hasSpeedExceeded2mps &&
        straightKm != null &&
        straightKm <= 0.15 &&
        !alertedLegsRef.current.has(activeLegIndex);

      if (shouldFireLeg || isArrivalForceRing) {
        consecutiveAlarmTriggersRef.current += 1;
        if (consecutiveAlarmTriggersRef.current >= 2 || isArrivalForceRing) {
          consecutiveAlarmTriggersRef.current = 0;
          alertedLegsRef.current.add(activeLegIndex);
          triggeredLegIndexRef.current = activeLegIndex;
          const fallbackLabel = isFinalLeg
            ? (activeLeg.targetName || activeLeg.to_station_name || destName?.split(',')?.[0]?.trim() || 'your destination')
            : (activeLeg.targetName || activeLeg.to_station_name || (isFirstLeg ? originStation?.name : destStation?.name) || 'your stop');
          setAlarmOverlayMeta({
            stageLabel: customMessage ? stageLabel : (isFinalLeg ? 'ARRIVED' : stageLabel),
            customMessage: customMessage || `You have arrived at ${fallbackLabel}!`,
            isWalkGuidance: false,
            exitGateNote,
          });
          setAlarmTriggered(true);
          setShowAlarmOverlay(true);
        }
      } else {
        consecutiveAlarmTriggersRef.current = 0;
      }
      return;
    }

    // ── ROAD-ONLY MODE (100% unchanged v1.0 logic & safety gates) ──
    if (!alarmTriggered) {
      if (!hasSpeedExceeded2mps) {
        consecutiveAlarmTriggersRef.current = 0;
        return;
      }

      let shouldTrigger = false;

      const straightDistKm = currentLat && currentLng && destLat && destLng
        ? distanceM(currentLat, currentLng, destLat, destLng) / 1000
        : null;

      const maxPlausibleDistKm = Math.max(1.5, (alarmMinutes / 60) * 75 + 1.0);
      const isWithinPhysicalRange = straightDistKm === null || straightDistKm <= maxPlausibleDistKm;

      if (currentDurationMin !== null && currentDurationMin !== undefined) {
        if (currentDurationMin <= alarmMinutes && isWithinPhysicalRange) {
          consecutiveAlarmTriggersRef.current += 1;
          if (consecutiveAlarmTriggersRef.current >= 2) {
            shouldTrigger = true;
          }
        } else {
          consecutiveAlarmTriggersRef.current = 0;
        }
      } else if (currentLat && currentLng && destLat && destLng) {
        const leadDistKm = (alarmMinutes / 60) * 25;
        if (straightDistKm <= leadDistKm) {
          consecutiveAlarmTriggersRef.current += 1;
          if (consecutiveAlarmTriggersRef.current >= 2) {
            shouldTrigger = true;
          }
        } else {
          consecutiveAlarmTriggersRef.current = 0;
        }
      }

      if (shouldTrigger) {
        setAlarmOverlayMeta({
          stageLabel: 'ALARM',
          customMessage: null,
          isWalkGuidance: false,
          exitGateNote: null,
        });
        setAlarmTriggered(true);
        setShowAlarmOverlay(true);
      }
    } else {
      consecutiveAlarmTriggersRef.current = 0;
    }
  }, [
    currentDurationMin,
    alarmSet,
    alarmTriggered,
    alarmMinutes,
    hasSpeedExceeded2mps,
    currentLat,
    currentLng,
    destLat,
    destLng,
    destName,
    isTrainMode,
    activeLeg,
    activeLegIndex,
    trainLegs.length,
    originStation,
    destStation,
    avgSpeed,
    setAlarmTriggered,
  ]);

  // Wake Lock API via Platform Adapter — re-acquire automatically when returning to the tab
  useEffect(() => {
    let wakeLock = null;
    let unmounted = false;

    async function requestWakeLock() {
      if (!unmounted && wakeLockService.isSupported() && document.visibilityState === 'visible') {
        const sentinel = await wakeLockService.request('screen');
        if (sentinel && !unmounted) {
          wakeLock = sentinel;
          wakeLock.addEventListener?.('release', () => {
            wakeLock = null;
          });
        }
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !wakeLock) {
        requestWakeLock();
      }
    };

    requestWakeLock();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      unmounted = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      wakeLockService.release(wakeLock);
    };
  }, []);

  // Shake Detection
  useShakeDetection(() => {
    if (!isSosActive && !showCountdown) {
      setShowCountdown(true);
    }
  }, !isSosActive);

  // Keep master route refs synced whenever 30s ETA refresh fetches a fresh geometry
  const handleRouteRefreshed = useCallback((formattedCoords, distKm, durationMin) => {
    fullRouteCoordsRef.current = formattedCoords;
    initialDistanceKmRef.current = parseFloat(distKm) || 1;
    initialDurationMinRef.current = durationMin || 1;
    lastProgressSegIdxRef.current = 0;
  }, []);

  // Live ETA Refresh
  const { isOffline } = useEtaRefresh({
    destLat,
    destLng,
    currentLat,
    currentLng,
    setRouteCoords,
    setRouteDistance,
    setRouteTime,
    setCurrentDurationMin,
    onRouteRefreshed: handleRouteRefreshed,
    isTrainMode,
  });

  // Search Destination Handler
  const handleSelectDestination = async (location) => {
    setHasSpeedExceeded2mps(false);
    setDestLat(location.lat);
    setDestLng(location.lng);
    setDestName(location.label);

    if (currentLat && currentLng) {
      // Prevent duplicate route fetch in the auto-fetch effect below
      lastRoutedDest.current = `${location.lat},${location.lng}`;
      if (travelMode === 'train') {
        const result = await startTrainMode({ lat: location.lat, lng: location.lng, name: location.label });
        if (!result?.ok) {
          setTravelMode('road');
          await fetchRoadRoute(location.lat, location.lng);
        }
      } else {
        await fetchRoadRoute(location.lat, location.lng);
      }
    }
  };

  // Mode Switchers
  const handleSwitchToTrainMode = async () => {
    setTravelMode('train');
    if (destLat && destLng && currentLat && currentLng) {
      const result = await startTrainMode();
      if (!result?.ok) {
        setTravelMode('road');
        alertDialog(
          'Train Route Unavailable',
          result?.error || 'Train route not available between these locations. Keeping road route.'
        );
      }
    }
  };

  const handleSwitchToRoadMode = async () => {
    setTravelMode('road');
    clearTrainMode();
    if (currentLat && currentLng && destLat && destLng) {
      await fetchRoadRoute(destLat, destLng);
    }
  };

  // Auto-fetch route when destination selected from Stations or Saved tabs
  const lastRoutedDest = useRef(null);
  useEffect(() => {
    if (destLat && destLng && currentLat && currentLng && !isRouting && !isTrainCalculating) {
      const destKey = `${destLat},${destLng}`;
      if (lastRoutedDest.current !== destKey) {
        lastRoutedDest.current = destKey;
        if (travelMode === 'train') {
          startTrainMode();
        } else {
          fetchRoadRoute(destLat, destLng);
        }
      }
    }
  }, [destLat, destLng, currentLat, currentLng, isRouting, isTrainCalculating, travelMode, fetchRoadRoute, startTrainMode]);

  const clearRoute = () => {
    lastRoutedDest.current = null;
    lastRerouteLoc.current = null;
    lastRerouteTime.current = 0;
    fullRouteCoordsRef.current = [];
    initialDistanceKmRef.current = null;
    initialDurationMinRef.current = null;
    lastProgressSegIdxRef.current = 0;
    consecutiveAlarmTriggersRef.current = 0;
    setHasSpeedExceeded2mps(false);
    setDestLat(null);
    setDestLng(null);
    setDestName(null);
    setRouteCoords([]);
    setRouteDistance(null);
    setRouteTime(null);
    setCurrentDurationMin(null);
    setAlarmSet(false);
    setAlarmTriggered(false);
    setShowAlarmOverlay(false);
    clearTrainMode();
    setTravelMode('road');
    try {
      window.dispatchEvent(
        new CustomEvent('yatraalert:active-route-changed', {
          detail: { mode: 'clear' },
        })
      );
    } catch (_e) {
      // Non-critical event hook
    }
    // DPDP Rules 7 & 8: auto-purge raw GPS trace after trip completion
    purgeCompletedTripTrace({
      durationMin: initialDurationMinRef.current,
      distanceKm: initialDistanceKmRef.current,
      mode: travelMode,
    });
  };

  // Left-side drawer horizontal drag & toggle handlers
  const getPanelWidth = () => panelRef.current?.offsetWidth || Math.min(420, Math.round((window.innerWidth || 1024) * 0.48));

  const handlePanelPointerDown = (e) => {
    const width = getPanelWidth();
    dragPanelWidthRef.current = width;
    dragStartXRef.current = e.clientX;
    dragStartOpenRef.current = isPanelOpen;
    dragMovedRef.current = false;
    setIsDraggingPanel(true);
    setDragTranslateX(isPanelOpen ? 0 : -width);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handlePanelPointerMove = (e) => {
    if (!isDraggingPanel) return;
    const deltaX = e.clientX - dragStartXRef.current;
    if (Math.abs(deltaX) > 6) {
      dragMovedRef.current = true;
    }
    const base = dragStartOpenRef.current ? 0 : -dragPanelWidthRef.current;
    const next = Math.max(-dragPanelWidthRef.current, Math.min(0, base + deltaX));
    setDragTranslateX(next);
  };

  const handlePanelPointerUp = () => {
    if (!isDraggingPanel) return;
    setIsDraggingPanel(false);

    if (!dragMovedRef.current) {
      // Treat minimal drag as a clean click-to-toggle
      setIsPanelOpen((prev) => !prev);
    } else {
      const width = dragPanelWidthRef.current || 1;
      const currentX = dragTranslateX ?? 0;
      const visibleRatio = (width + currentX) / width;
      setIsPanelOpen(visibleRatio >= 0.4);
    }
    setDragTranslateX(null);
  };

  const handlePanelHandleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setIsPanelOpen((prev) => !prev);
    }
  };

  const hasTopBanner = Boolean(proximityWarning && !isTrainJourney && !isTrainMode) || Boolean(isTrainJourney && !isTrainMode);

  // Render time in Indian Tri-colour
  const renderTricolorTime = (timeStr) => {
    if (!timeStr) return null;
    const cleanTime = timeStr.replace(/\s*\([^)]*\)/g, '').trim();
    const parts = cleanTime.split(' ').filter(Boolean);

    if (parts.length >= 3) {
      return (
        <div className="ya-tricolor-row">
          <span className="ya-route-time-text" style={{ color: '#FF671F' }}>{parts[0]}</span>
          <span className="ya-route-time-text" style={{ color: '#000080' }}>{parts[1]}</span>
          <span className="ya-route-time-text" style={{ color: '#16A34A' }}>{parts.slice(2).join(' ')}</span>
        </div>
      );
    }
    if (parts.length === 2) {
      return (
        <div className="ya-tricolor-row">
          <span className="ya-route-time-text" style={{ color: '#FF671F' }}>{parts[0]}</span>
          <span className="ya-route-time-text" style={{ color: '#16A34A' }}>{parts[1]}</span>
        </div>
      );
    }
    return <span className="ya-route-time-text" style={{ color: '#FF671F' }}>{cleanTime}</span>;
  };

  return (
    <div className="ya-home-container">
      {/* Floating Search Bar */}
      <SearchBar onSelectDestination={handleSelectDestination} />

      {/* Main Map */}
      <YatraMap
        currentLat={currentLat}
        currentLng={currentLng}
        destLat={destLat}
        destLng={destLng}
        routeCoords={routeCoords}
        trainLegs={isTrainMode ? trainLegs : null}
        originStation={originStation}
        destStation={destStation}
        activeLegIndex={activeLegIndex}
        leftPanelOpen={isPanelOpen}
      />

      {/* Top Status Bar */}
      <div className="ya-status-bar">
        <span className="ya-status-text">
          {currentLat
            ? (() => {
                const effectiveSpeed = liveSpeedKmh !== null ? liveSpeedKmh : avgSpeed;
                const speedLabel = isGpsStale
                  ? 'Reconnecting GPS...'
                  : effectiveSpeed >= 2
                    ? `${effectiveSpeed} km/h`
                    : 'Stationary';
                return `📍 ${isGpsStale ? 'GPS Stale' : 'GPS Active'} | ${speedLabel}${nearestTrackDistKm ? ` • 🚆 Track: ${nearestTrackDistKm} km` : ''}`;
              })()
            : gpsError
              ? `⚠️ ${gpsError}`
              : '📡 Getting location...'}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {!currentLat && gpsStatus !== 'locating' && gpsStatus !== 'unsupported' && (
            <button type="button" className="ya-gps-retry-btn" onClick={retryGps}>
              Retry
            </button>
          )}
          {showMotionPrompt && (
            <button
              type="button"
              className="ya-gps-retry-btn"
              onClick={async () => {
                const res = await requestMotionPermission();
                setShowMotionPrompt(false);
                if (res !== 'granted') {
                  alertDialog('Shake SOS Disabled', 'Motion permission was denied. You can still use the red SOS button anytime.');
                }
              }}
            >
              Enable Shake
            </button>
          )}
          {isOffline && (
            <span className="ya-offline-badge">🔴 OFFLINE</span>
          )}
        </div>
      </div>

      {/* Railway Crossing / Track Proximity Warning Banner (<800m) */}
      {proximityWarning && !isTrainJourney && !isTrainMode && (
        <div className="ya-proximity-banner">
          <div style={{ flex: 1, marginRight: 8 }}>
            <div className="ya-proximity-title">⚠️ Railway Crossing / Track Ahead</div>
            <div className="ya-proximity-sub">{proximityWarning}</div>
          </div>
          <button type="button" className="ya-banner-dismiss-btn" onClick={dismissProximityWarning}>
            ✕
          </button>
        </div>
      )}

      {/* Railway Detection Banner */}
      {isTrainJourney && !isTrainMode && (
        <div className="ya-train-banner">
          <div style={{ flex: 1, marginRight: 8 }}>
            <div className="ya-train-title">🚆 Train Travel Detected</div>
            <div className="ya-train-sub">
              {stationName ? `Near ${stationName}.` : 'You may be travelling by train.'} Switch to Train+Road mode?
            </div>
          </div>
          <div className="ya-train-banner-actions">
            <button type="button" className="ya-switch-train-btn" onClick={handleSwitchToTrainMode}>
              Switch
            </button>
            <button type="button" className="ya-banner-dismiss-btn" onClick={dismissTrainJourney}>
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Active SOS Banner */}
      {isSosActive && (
        <div className={`ya-sos-banner ${sosError ? 'error' : ''}`}>
          <div style={{ flex: 1, marginRight: 8 }}>
            <div className="ya-sos-banner-text">🚨 SOS Active — Update #{updateCount} sent</div>
            {sosError && <div className="ya-sos-banner-err">⚠️ {sosError}</div>}
          </div>
          <button type="button" className="ya-stop-sos-btn" onClick={() => stopSOS(false)}>
            Stop
          </button>
        </div>
      )}

      {/* Left-Side Sliding Trip & Alarm Panel */}
      <aside
        ref={panelRef}
        className={`ya-left-panel ${isPanelOpen ? 'open' : 'collapsed'} ${hasTopBanner ? 'has-banner' : ''} ${isDraggingPanel ? 'dragging' : ''}`}
        style={
          dragTranslateX !== null
            ? { transform: `translateX(${dragTranslateX}px)`, transition: 'none' }
            : undefined
        }
        aria-label="Trip and alarm controls"
      >
        <div className="ya-left-panel-inner">
          <div className="ya-left-panel-header">
            <span className="ya-left-panel-title">Trip &amp; Alarm Controls</span>
          </div>

          <div className="ya-left-panel-content">
          {(isRouting || isTrainCalculating) && (
            <div className="ya-routing-loader">
              <div className="ya-spinner ya-spinner-blue" />
            </div>
          )}

          {/* Mode Switcher Pill */}
          <div className="ya-mode-selector">
            <button
              type="button"
              className={`ya-mode-pill ${travelMode === 'road' ? 'active-road' : ''}`}
              onClick={handleSwitchToRoadMode}
            >
              🚗 Road
            </button>
            <button
              type="button"
              className={`ya-mode-pill ${travelMode === 'train' ? 'active-train' : ''}`}
              onClick={handleSwitchToTrainMode}
            >
              🚆 Train+Road
            </button>
          </div>

          {destName && (
            <div className="ya-route-box">
              {routeTime && (
                <div className="ya-route-info">
                  {renderTricolorTime(routeTime)}
                  <div className="ya-tricolor-stripe">
                    <span style={{ background: '#FF671F' }} />
                    <span style={{ background: '#000080' }} />
                    <span style={{ background: '#16A34A' }} />
                  </div>
                  {routeDistance && (
                    <div className="ya-route-dist-text">📍 {routeDistance} km total</div>
                  )}
                </div>
              )}

              <div className="ya-route-title">Heading to:</div>
              <div className="ya-route-dest">{destName}</div>

              {/* Multi-Modal Strictly Typed Legs Breakdown */}
              {isTrainMode && trainLegs && trainLegs.length > 0 && (
                <div className="ya-legs-container">
                  <div className="ya-active-leg-header">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <div className="ya-active-leg-label">MULTI-MODAL TRIP</div>
                      {cacheHit && <span className="ya-cache-hit-chip">⚡ Cached</span>}
                    </div>
                    <div className="ya-active-leg-title">
                      Step {activeLegIndex + 1} of {trainLegs.length}: {trainLegs[activeLegIndex]?.title}
                    </div>
                    {narrationSummary && (
                      <div className="ya-narration-summary">{narrationSummary}</div>
                    )}
                  </div>

                  {/* Nearby Origin Boarding Station Picker (e.g. Hridaypur vs Barasat Jn) */}
                  {Array.isArray(nearbyOriginStations) && nearbyOriginStations.length > 1 && (
                    <div className="ya-picker-group">
                      <div className="ya-picker-label">Board from:</div>
                      <div className="ya-picker-row">
                        {nearbyOriginStations.map((st) => {
                          const isSelected = st.station_id === selectedOriginStationId || (!selectedOriginStationId && st.name === originStation?.name);
                          return (
                            <button
                              key={st.station_id || st.name}
                              type="button"
                              className={`ya-picker-chip ${isSelected ? 'active' : ''}`}
                              onClick={() => selectOriginStation(st.station_id)}
                            >
                              {st.modality_class === 'METRO' ? 'M ' : '🚆 '}
                              {st.name} · {st.distanceKm} km
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Alternate Valid Route Options (e.g. Direct Rail vs Rail + Green Line Metro) */}
                  {Array.isArray(candidateRoutes) && candidateRoutes.length > 1 && (
                    <div className="ya-picker-group">
                      <div className="ya-picker-label">Route options:</div>
                      <div className="ya-picker-row">
                        {candidateRoutes.map((cand, cIdx) => {
                          const isSelected = cand.candidate_id === selectedCandidateId || (!selectedCandidateId && cIdx === 0);
                          const cMin = cand.totalDurationMin ?? Math.max(1, Math.round((cand.total_duration_sec || 0) / 60));
                          return (
                            <button
                              key={cand.candidate_id || cIdx}
                              type="button"
                              className={`ya-picker-chip route-chip ${isSelected ? 'active' : ''}`}
                              onClick={() => selectRouteCandidate(cand.candidate_id)}
                            >
                              {cand.label || `Option ${cIdx + 1}`} · {cMin}m
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {missedStopInfo?.missed && (
                    <button
                      type="button"
                      className="ya-missed-stop-btn"
                      onClick={handleReverseRouteToMissed}
                    >
                      ↩ Missed {missedStopInfo.stationName}? Show Reverse Route
                    </button>
                  )}

                  {trainLegs.map((leg, idx) => {
                    const isCompleted = idx < activeLegIndex;
                    const isCurrent = idx === activeLegIndex;
                    const mod = String(leg.modality_class || (leg.type === 'train' ? 'MAINLINE_RAIL' : leg.type === 'walk' ? 'WALK' : 'ROAD')).toUpperCase();
                    const isMetro = mod === 'METRO';
                    const isWalk = mod === 'WALK';
                    const isRail = mod === 'SUBURBAN_RAIL' || mod === 'MAINLINE_RAIL' || mod === 'RRTS';

                    const badgeClass = isCompleted
                      ? 'completed'
                      : isMetro
                        ? 'metro'
                        : isRail
                          ? 'rail'
                          : isWalk
                            ? 'walk'
                            : 'road';
                    const modeLabel = isMetro
                      ? `Metro${leg.line_name ? ` · ${leg.line_name}` : ''}`
                      : mod === 'SUBURBAN_RAIL'
                        ? 'Suburban Rail'
                        : mod === 'RRTS'
                          ? 'RRTS'
                          : isRail
                            ? 'Train'
                            : isWalk
                              ? (leg.is_transfer ? 'Interchange' : 'Walk')
                              : 'Road';
                    const walkMeters = leg.baseline_distance_m != null
                      ? Math.round(leg.baseline_distance_m)
                      : Math.round(parseFloat(leg.distanceKm || 0) * 1000);

                    return (
                      <button
                        key={leg.id || idx}
                        type="button"
                        className={`ya-leg-item ${isCurrent ? `current-${badgeClass}` : ''}`}
                        onClick={() => setLeg(idx)}
                      >
                        <div
                          className={`ya-leg-badge ${badgeClass}`}
                          style={isMetro && !isCompleted ? { background: leg.line_color || '#4F46E5', color: '#fff' } : undefined}
                        >
                          {isCompleted ? '✓' : isMetro ? 'M' : isRail ? '🚆' : isWalk ? '🚶' : '🚗'}
                        </div>

                        <div className="ya-leg-body">
                          <div className="ya-leg-row">
                            <span className={`ya-leg-mode-pill ${badgeClass}`}>{modeLabel}</span>
                            <span className="ya-leg-time">{leg.timeStr}</span>
                          </div>
                          <div className="ya-leg-title">
                            {leg.from_station_name && leg.to_station_name
                              ? `${leg.from_station_name} → ${leg.to_station_name}`
                              : leg.title}
                          </div>
                          <div className="ya-leg-subtitle">
                            {isWalk ? `${walkMeters} m (${leg.timeStr})` : `${leg.distanceKm} km`}
                            {leg.stops_count ? ` • ${leg.stops_count} stops` : ''}
                            {isCurrent ? ' • Active' : isCompleted ? ' • Done' : ' • Next'}
                          </div>
                          {(leg.from_gate || leg.to_gate) && (
                            <div className="ya-leg-gate-note">
                              🚪 {leg.from_gate ? `Exit: ${leg.from_gate}` : ''}{leg.from_gate && leg.to_gate ? ' · ' : ''}{leg.to_gate ? `Enter: ${leg.to_gate}` : ''}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}

                  <label className="ya-polite-toggle-row">
                    <span>🤫 Coach-Polite Alarm (subtle first 30s)</span>
                    <input
                      type="checkbox"
                      checked={coachPoliteMode}
                      onChange={(e) => setCoachPoliteMode(e.target.checked)}
                    />
                  </label>
                </div>
              )}

              <button type="button" className="ya-clear-route-btn" onClick={clearRoute}>
                ✕ Clear Route
              </button>
            </div>
          )}

          {/* Alarm Panel */}
          <AlarmPanel avgSpeed={liveSpeedKmh !== null ? liveSpeedKmh : avgSpeed} />

          <div className="ya-action-row">
            <button type="button" className="ya-pair-btn" onClick={() => setShowPairing(true)}>
              🔗 Pair Guardian
            </button>

            <button
              type="button"
              className="ya-sos-btn"
              onClick={() => startSOS()}
              disabled={isSosActive}
              style={isSosActive ? { opacity: 0.5 } : undefined}
            >
              🆘 SOS
            </button>
          </div>
          </div>
        </div>

        {/* Right-edge tactile drag/toggle handle */}
        <button
          type="button"
          className="ya-left-panel-handle"
          onPointerDown={handlePanelPointerDown}
          onPointerMove={handlePanelPointerMove}
          onPointerUp={handlePanelPointerUp}
          onPointerCancel={handlePanelPointerUp}
          onKeyDown={handlePanelHandleKeyDown}
          aria-expanded={isPanelOpen}
          aria-label={isPanelOpen ? 'Collapse trip panel' : 'Expand trip panel'}
          title={isPanelOpen ? 'Drag or click to collapse panel' : 'Drag or click to expand panel'}
        >
          <span className="ya-left-panel-grip" aria-hidden="true" />
          <span className="ya-left-panel-chevron" aria-hidden="true">
            {isPanelOpen ? '‹' : '›'}
          </span>
          <span className="ya-left-panel-grip" aria-hidden="true" />
        </button>
      </aside>

      {/* Overlays */}
      {showCountdown && (
        <SosCountdown
          onComplete={() => {
            setShowCountdown(false);
            startSOS();
          }}
          onCancel={() => setShowCountdown(false)}
        />
      )}

      {showAlarmOverlay && (
        <AlarmOverlay
          destName={destName}
          alarmMinutes={alarmMinutes}
          stageLabel={alarmOverlayMeta.stageLabel}
          customMessage={alarmOverlayMeta.customMessage}
          coachPolite={isTrainMode && coachPoliteMode}
          isWalkGuidance={alarmOverlayMeta.isWalkGuidance}
          exitGateNote={alarmOverlayMeta.exitGateNote}
          missedStopInfo={missedStopInfo}
          onReverseRoute={handleReverseRouteToMissed}
          onDismiss={() => {
            const dismissedLegIdx = triggeredLegIndexRef.current;
            triggeredLegIndexRef.current = null;
            setShowAlarmOverlay(false);
            if (isTrainMode && dismissedLegIdx !== null && dismissedLegIdx < trainLegs.length - 1) {
              // Auto-advance alarm readiness to the next leg in Multi-Leg Cascade
              consecutiveAlarmTriggersRef.current = 0;
              setAlarmTriggered(false);
            } else {
              setAlarmSet(false);
              setAlarmTriggered(false);
              consecutiveAlarmTriggersRef.current = 0;
            }
          }}
        />
      )}

      {showPairing && (
        <PairingScreen mode="Traveler" onClose={() => setShowPairing(false)} />
      )}
    </div>
  );
}
