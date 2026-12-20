import React, { useState, useEffect, useRef, useCallback } from 'react';
import AlarmPanel from '../components/AlarmPanel';
import AlarmOverlay from '../components/AlarmOverlay';
import YatraMap from '../components/YatraMap';
import SearchBar from '../components/SearchBar';
import SosCountdown from '../components/SosCountdown';
import PairingScreen from './PairingScreen';

import { useApp } from '../context/AppContext';
import { alertDialog } from '../context/AlertContext';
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

  const { avgSpeed, isMoving } = useMotionTracker();

  const [travelMode, setTravelMode] = useState('road');
  const [routeDistance, setRouteDistance] = useState(null);
  const [routeTime, setRouteTime] = useState(null);

  const [showCountdown, setShowCountdown] = useState(false);
  const [isRouting, setIsRouting] = useState(false);
  const [showAlarmOverlay, setShowAlarmOverlay] = useState(false);
  const [showPairing, setShowPairing] = useState(false);
  const [showMotionPrompt, setShowMotionPrompt] = useState(() => needsMotionPermission());

  // Draggable bottom sheet state (snap points: 15% collapsed, 60% expanded)
  const [sheetHeightPct, setSheetHeightPct] = useState(56);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const dragStartYRef = useRef(0);
  const dragStartPctRef = useRef(56);

  const lastRerouteTime = useRef(0);
  const lastRerouteLoc = useRef(null);
  const isReroutingRef = useRef(false);

  const fullRouteCoordsRef = useRef([]);
  const initialDistanceKmRef = useRef(null);
  const initialDurationMinRef = useRef(null);
  const lastProgressSegIdxRef = useRef(0);
  const consecutiveAlarmTriggersRef = useRef(0);

  const { startSOS, stopSOS, isSosActive, updateCount, sosError } = useSosTracking();

  // Fetch Road Route Helper
  const fetchRoadRoute = useCallback(async (targetLat, targetLng, originLat = null, originLng = null) => {
    const fromLat = originLat ?? currentLat;
    const fromLng = originLng ?? currentLng;
    if (!fromLat || !fromLng || !targetLat || !targetLng) return;
    setIsRouting(true);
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
    } catch (e) {
      console.error('Routing Error', e);
    }
    setIsRouting(false);
  }, [currentLat, currentLng, setCurrentDurationMin, setRouteCoords]);

  // GPS Location Updates, Live Blue Path Trimming & Off-Route Recalculation
  const { gpsStatus, gpsError, retryGps } = useGpsTracking((location) => {
    const lat = location.latitude;
    const lng = location.longitude;
    const speed = location.speed;

    setCurrentLat(lat);
    setCurrentLng(lng);

    const currentSpeedKmh = speed !== null && speed !== undefined && speed >= 0 ? speed * 3.6 : avgSpeed;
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
          fetchRoadRoute(destLat, destLng, lat, lng).finally(() => {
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
    originStation,
    destStation,
    isCalculating: isTrainCalculating,
    startTrainMode,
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

  // Watch ETA and Distance to Trigger Alarm
  useEffect(() => {
    if (alarmSet && !alarmTriggered) {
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
        setAlarmTriggered(true);
        setShowAlarmOverlay(true);
      }
    } else {
      consecutiveAlarmTriggersRef.current = 0;
    }
  }, [currentDurationMin, alarmSet, alarmTriggered, alarmMinutes, hasSpeedExceeded2mps, currentLat, currentLng, destLat, destLng, setAlarmTriggered]);

  // Wake Lock API on web — re-acquire automatically when returning to the tab
  useEffect(() => {
    let wakeLock = null;
    let unmounted = false;

    async function requestWakeLock() {
      try {
        if (!unmounted && 'wakeLock' in navigator && document.visibilityState === 'visible') {
          wakeLock = await navigator.wakeLock.request('screen');
          wakeLock.addEventListener('release', () => {
            wakeLock = null;
          });
        }
      } catch (_e) {}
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
      try { wakeLock?.release(); } catch (_e) {}
    };
  }, []);

  // Shake Detection
  useShakeDetection(() => {
    if (!isSosActive && !showCountdown) {
      setShowCountdown(true);
    }
  }, !isSosActive);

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
    setJSON('cached_route', null);
  };

  // Sheet drag handlers
  const handleSheetPointerDown = (e) => {
    dragStartYRef.current = e.clientY;
    dragStartPctRef.current = sheetHeightPct;
    setIsDraggingSheet(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleSheetPointerMove = (e) => {
    if (!isDraggingSheet) return;
    const vh = window.innerHeight || 800;
    const deltaPct = ((dragStartYRef.current - e.clientY) / vh) * 100;
    const next = Math.max(15, Math.min(72, dragStartPctRef.current + deltaPct));
    setSheetHeightPct(next);
  };

  const handleSheetPointerUp = () => {
    if (!isDraggingSheet) return;
    setIsDraggingSheet(false);
    setSheetHeightPct((prev) => (prev < 36 ? 18 : 56));
  };

  const toggleSheetSnap = () => {
    setSheetHeightPct((prev) => (prev < 36 ? 56 : 18));
  };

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
      />

      {/* Top Status Bar */}
      <div className="ya-status-bar">
        <span className="ya-status-text">
          {currentLat
            ? `📍 GPS Active | ${isMoving ? `${avgSpeed} km/h` : 'Stationary'}${nearestTrackDistKm ? ` • 🚆 Track: ${nearestTrackDistKm} km` : ''}`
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

      {/* Sliding Bottom Sheet */}
      <div
        className="ya-bottom-sheet"
        style={{
          height: `${sheetHeightPct}%`,
          transition: isDraggingSheet ? 'none' : 'height 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <div
          className="ya-sheet-handle-area"
          onPointerDown={handleSheetPointerDown}
          onPointerMove={handleSheetPointerMove}
          onPointerUp={handleSheetPointerUp}
          onPointerCancel={handleSheetPointerUp}
          onClick={toggleSheetSnap}
          role="button"
          tabIndex={0}
          aria-label="Toggle bottom panel"
        >
          <div className="ya-sheet-handle" />
        </div>

        <div className="ya-bottom-sheet-content">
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

              {/* Multi-Modal Train Legs Breakdown */}
              {isTrainMode && trainLegs && trainLegs.length > 0 && (
                <div className="ya-legs-container">
                  <div className="ya-active-leg-header">
                    <div className="ya-active-leg-label">MULTI-MODAL TRIP</div>
                    <div className="ya-active-leg-title">
                      Step {activeLegIndex + 1} of {trainLegs.length}: {trainLegs[activeLegIndex]?.title}
                    </div>
                  </div>

                  {trainLegs.map((leg, idx) => {
                    const isCompleted = idx < activeLegIndex;
                    const isCurrent = idx === activeLegIndex;
                    const isTrain = leg.type === 'train';

                    return (
                      <button
                        key={leg.id || idx}
                        type="button"
                        className={`ya-leg-item ${isCurrent ? (isTrain ? 'current-train' : 'current-road') : ''}`}
                        onClick={() => setLeg(idx)}
                      >
                        <div
                          className={`ya-leg-badge ${
                            isCompleted
                              ? 'completed'
                              : isCurrent
                                ? isTrain
                                  ? 'current-train'
                                  : 'current-road'
                                : 'upcoming'
                          }`}
                        >
                          {isCompleted ? '✓' : isTrain ? '🚆' : '🚗'}
                        </div>

                        <div className="ya-leg-body">
                          <div className="ya-leg-row">
                            <span
                              className="ya-leg-title"
                              style={isCurrent ? { color: isTrain ? '#EA580C' : '#2563EB', fontWeight: 700 } : undefined}
                            >
                              {leg.title}
                            </span>
                            <span className="ya-leg-time">{leg.timeStr}</span>
                          </div>
                          <div className="ya-leg-subtitle">
                            {leg.distanceKm} km {isCurrent ? '• Active' : isCompleted ? '• Done' : '• Next'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              <button type="button" className="ya-clear-route-btn" onClick={clearRoute}>
                ✕ Clear Route
              </button>
            </div>
          )}

          {/* Alarm Panel */}
          <AlarmPanel avgSpeed={avgSpeed} />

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
          onDismiss={() => {
            setShowAlarmOverlay(false);
            setAlarmSet(false);
            setAlarmTriggered(false);
          }}
        />
      )}

      {showPairing && (
        <PairingScreen mode="Traveler" onClose={() => setShowPairing(false)} />
      )}
    </div>
  );
}
