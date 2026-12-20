import { useState, useEffect, useRef } from 'react';
import { checkRailways } from '../utils/api.js';
import { findNearestStation } from '../utils/trainRouting.js';

export function useRailwayDetection(currentLat, currentLng, isMoving) {
  const [isTrainJourney, setIsTrainJourney] = useState(false);
  const [nearestStation, setNearestStation] = useState(null);
  const [nearestTrackDistKm, setNearestTrackDistKm] = useState(null);
  const [isNearTrack, setIsNearTrack] = useState(false);
  const [proximityWarning, setProximityWarning] = useState(null);

  const consecutiveHits = useRef(0);
  const lastRegionalScan = useRef(0);

  useEffect(() => {
    if (!currentLat || !currentLng) return;

    const performCheck = async () => {
      try {
        // 1. Immediate Track Detection (400m)
        if (isMoving) {
          const closeResult = await checkRailways(currentLat, currentLng, 400);
          if (closeResult.found) {
            consecutiveHits.current += 1;
            const station = (closeResult.stations && closeResult.stations.length > 0)
              ? closeResult.stations[0]
              : closeResult.closest;
            if (station) {
              setNearestStation(station);
            }

            if (consecutiveHits.current >= 5 && !isTrainJourney) {
              setIsTrainJourney(true);
            }
          } else {
            consecutiveHits.current = 0;
          }
        }

        // 2. Regional 30-40 km Scan
        const now = Date.now();
        if (now - lastRegionalScan.current > 60000 || !nearestTrackDistKm) {
          lastRegionalScan.current = now;

          let foundTrack = null;

          try {
            const wideResult = await checkRailways(currentLat, currentLng, 40000);
            if (wideResult.found && wideResult.closest) {
              foundTrack = {
                name: wideResult.closest.name || 'Railway Line',
                lat: wideResult.closest.lat,
                lng: wideResult.closest.lng,
                distanceMeters: Math.round(wideResult.closest.distance || 0),
                distanceKm: ((wideResult.closest.distance || 0) / 1000).toFixed(1),
              };
            }
          } catch (_dbErr) {
            // DB fallback handled below
          }

          if (!foundTrack) {
            const station = await findNearestStation(currentLat, currentLng, 40);
            if (station) {
              foundTrack = station;
            }
          }

          if (foundTrack) {
            setNearestStation(foundTrack);
            setNearestTrackDistKm(foundTrack.distanceKm);

            if (foundTrack.distanceMeters <= 800 && !isTrainJourney) {
              setIsNearTrack(true);
              setProximityWarning(
                `Approaching railway line / crossing (${foundTrack.name}, ~${foundTrack.distanceMeters}m away)`
              );
            } else {
              setIsNearTrack(false);
              setProximityWarning(null);
            }
          }
        }
      } catch (e) {
        console.warn('Railway detection check failed:', e);
      }
    };

    performCheck();
    const interval = setInterval(performCheck, 30000);

    return () => clearInterval(interval);
  }, [currentLat, currentLng, isMoving, isTrainJourney, nearestTrackDistKm]);

  const dismissTrainJourney = () => {
    setIsTrainJourney(false);
    consecutiveHits.current = 0;
  };

  const dismissProximityWarning = () => {
    setProximityWarning(null);
    setIsNearTrack(false);
  };

  return {
    isTrainJourney,
    dismissTrainJourney,
    nearestStation,
    stationName: nearestStation?.name || null,
    nearestTrackDistKm,
    isNearTrack,
    proximityWarning,
    dismissProximityWarning,
  };
}
