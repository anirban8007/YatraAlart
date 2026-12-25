import { useState, useEffect, useRef, useCallback } from 'react';
import { distanceM } from '../utils/haversine.js';
import { fetchHybridTransitPlan } from '../utils/api.js';
import { buildTrainRoute, formatDuration } from '../utils/trainRouting.js';
import { MODALITY_CLASS } from '../shared/transitTaxonomy.js';

const RAIL_AND_METRO = new Set([
  MODALITY_CLASS.METRO,
  MODALITY_CLASS.SUBURBAN_RAIL,
  MODALITY_CLASS.MAINLINE_RAIL,
  MODALITY_CLASS.RRTS,
]);

function interpolatePoints(startLat, startLng, endLat, endLng, count = 18) {
  const points = [];
  for (let i = 0; i <= count; i++) {
    const f = i / count;
    points.push({
      latitude: startLat + (endLat - startLat) * f,
      longitude: startLng + (endLng - startLng) * f,
    });
  }
  return points;
}

function normalizeLegacyLeg(leg, idx, total, ctx = {}) {
  const isTrain = leg.type === 'train';
  const isFirstLeg = idx === 0;
  const isFinalLeg = idx === total - 1;
  const distKm = parseFloat(leg.distanceKm || 0);
  const distM = Math.round(distKm * 1000);
  const durSec = Math.round((leg.durationMin || 0) * 60);

  let modality_class = MODALITY_CLASS.ROAD;
  if (isTrain) {
    modality_class = MODALITY_CLASS.MAINLINE_RAIL;
  } else if (isFinalLeg && distM <= 1200 && distM > 0) {
    modality_class = MODALITY_CLASS.WALK;
  } else if (isFirstLeg && distM <= 800 && distM > 0) {
    modality_class = MODALITY_CLASS.WALK;
  }

  const finalDestLabel = ctx.destName?.split(',')?.[0]?.trim() || leg.destName || 'Destination';
  const targetLat = leg.targetLat ?? (
    isFinalLeg
      ? ctx.destLat
      : isFirstLeg
        ? (leg.station?.lat ?? ctx.originStation?.lat)
        : (leg.destStation?.lat ?? ctx.destStation?.lat)
  ) ?? null;
  const targetLng = leg.targetLng ?? (
    isFinalLeg
      ? ctx.destLng
      : isFirstLeg
        ? (leg.station?.lng ?? ctx.originStation?.lng)
        : (leg.destStation?.lng ?? ctx.destStation?.lng)
  ) ?? null;
  const targetName = leg.targetName ?? (
    isFinalLeg
      ? finalDestLabel
      : isFirstLeg
        ? (leg.station?.name ?? ctx.originStation?.name ?? leg.destName)
        : (leg.destStation?.name ?? ctx.destStation?.name ?? leg.destName)
  ) ?? null;

  return {
    ...leg,
    order: idx + 1,
    modality_class,
    type: modality_class === MODALITY_CLASS.WALK ? 'walk' : isTrain ? 'train' : 'road',
    from_station_name: leg.originStation?.name || leg.originName || null,
    to_station_name: leg.destStation?.name || leg.station?.name || leg.destName || null,
    targetLat,
    targetLng,
    targetName,
    line_name: isTrain ? (leg.line_name || 'Suburban / Mainline Rail') : null,
    line_color: isTrain ? '#F59E0B' : null,
    stops_count: isTrain ? Math.max(1, Math.round(distKm / 2.8)) : null,
    from_gate: leg.from_gate || null,
    to_gate: leg.to_gate || null,
    baseline_distance_m: distM,
    baseline_duration_sec: durSec,
  };
}

function hydrateHybridLegs(apiLegs, originLat, originLng, destLat, destLng, fallbackOriginStation, fallbackDestStation) {
  const count = apiLegs.length;
  return apiLegs.map((leg, idx) => {
    const mod = leg.modality_class || MODALITY_CLASS.MAINLINE_RAIL;
    const distM = Number(leg.baseline_distance_m) || 0;
    const durSec = Number(leg.baseline_duration_sec) || 0;
    const durMin = Math.max(1, Math.round(durSec / 60));

    // Estimate anchor coords cleanly when the API returns skeleton without full geometry
    const startFrac = idx / count;
    const endFrac = (idx + 1) / count;
    const sLat = leg.from_lat ?? (idx === 0 ? originLat : fallbackOriginStation?.lat ?? originLat + (destLat - originLat) * startFrac);
    const sLng = leg.from_lng ?? (idx === 0 ? originLng : fallbackOriginStation?.lng ?? originLng + (destLng - originLng) * startFrac);
    const eLat = leg.to_lat ?? (idx === count - 1 ? destLat : fallbackDestStation?.lat ?? originLat + (destLat - originLat) * endFrac);
    const eLng = leg.to_lng ?? (idx === count - 1 ? destLng : fallbackDestStation?.lng ?? originLng + (destLng - originLng) * endFrac);

    const coords = Array.isArray(leg.coords) && leg.coords.length >= 2
      ? leg.coords
      : interpolatePoints(sLat, sLng, eLat, eLng, mod === MODALITY_CLASS.WALK ? 8 : 16);

    const fromName = leg.from_station_name || (idx === 0 ? 'Current Location' : 'Origin');
    const toName = leg.to_station_name || leg.to_name || (idx === count - 1 ? 'Destination' : 'Station');

    return {
      id: leg.id || `hybrid_leg_${idx + 1}_${mod.toLowerCase()}`,
      order: leg.order || idx + 1,
      modality_class: mod,
      type: mod === MODALITY_CLASS.WALK ? 'walk' : mod === MODALITY_CLASS.ROAD ? 'road' : 'train',
      title:
        mod === MODALITY_CLASS.WALK
          ? `${leg.from_gate ? `Exit ${leg.from_gate} · ` : ''}Walk to ${toName}`
          : mod === MODALITY_CLASS.ROAD
            ? `Drive / Auto to ${toName}`
            : `${fromName} → ${toName}`,
      originName: fromName,
      destName: toName,
      from_station_name: fromName,
      to_station_name: toName,
      from_station_id: leg.from_station_id || null,
      to_station_id: leg.to_station_id || null,
      line_name: leg.line_name || null,
      line_color: leg.line_color || (mod === MODALITY_CLASS.METRO ? '#4F46E5' : null),
      stops_count: leg.stops_count ?? null,
      from_gate: leg.from_gate || null,
      to_gate: leg.to_gate || null,
      baseline_distance_m: distM,
      baseline_duration_sec: durSec,
      distanceKm: (distM / 1000).toFixed(1),
      durationMin: durMin,
      timeStr: formatDuration(durMin),
      coords,
      targetLat: eLat,
      targetLng: eLng,
      targetName: toName,
    };
  });
}

export function useTrainJourney({
  currentLat,
  currentLng,
  destLat,
  destLng,
  destName,
  avgSpeed = 0,
  isTrainJourneyDetected = false,
  setCurrentDurationMin,
  setRouteDistance,
  setRouteTime,
  setRouteCoords,
}) {
  const [isTrainMode, setIsTrainMode] = useState(false);
  const [activeLegIndex, setActiveLegIndex] = useState(0);
  const [legs, setLegs] = useState([]);
  const [originStation, setOriginStation] = useState(null);
  const [destStation, setDestStation] = useState(null);
  const [isCalculating, setIsCalculating] = useState(false);
  const [error, setError] = useState(null);
  const [narrationSummary, setNarrationSummary] = useState(null);
  const [cacheHit, setCacheHit] = useState(false);
  const [routeSource, setRouteSource] = useState(null);
  const [missedStopInfo, setMissedStopInfo] = useState(null);

  const routeDataRef = useRef(null);
  const minDistToAlightingRef = useRef(Infinity);
  const initialLeg2DistRef = useRef(null);
  const hasMovedOnLeg2Ref = useRef(false);

  const resetOvershoot = useCallback(() => {
    minDistToAlightingRef.current = Infinity;
    initialLeg2DistRef.current = null;
    hasMovedOnLeg2Ref.current = false;
    setMissedStopInfo(null);
  }, []);

  const startTrainMode = useCallback(async (customDest = null) => {
    const targetDestLat = customDest?.lat ?? destLat;
    const targetDestLng = customDest?.lng ?? destLng;
    const targetDestName = customDest?.name ?? destName;

    if (!currentLat || !currentLng || !targetDestLat || !targetDestLng) {
      const msg = 'Please set a valid destination first.';
      setError(msg);
      return { ok: false, error: msg };
    }

    setIsCalculating(true);
    setError(null);
    resetOvershoot();

    // 1. Try v2.0 Hybrid Neuro-Symbolic Multi-Modal Transit API first
    try {
      const hybrid = await fetchHybridTransitPlan({
        originLat: currentLat,
        originLng: currentLng,
        destLat: targetDestLat,
        destLng: targetDestLng,
      });

      if (hybrid?.status === 'SHORT_TRIP_GUARD') {
        const msg = hybrid.reason || 'Short trip under 2.5 km. Direct Road mode recommended.';
        setError(msg);
        setIsCalculating(false);
        return { ok: false, error: msg, shortTripGuard: true };
      }

      if (hybrid?.status === 'OK' && Array.isArray(hybrid.itinerary?.legs) && hybrid.itinerary.legs.length > 0) {
        const hydratedLegs = hydrateHybridLegs(
          hybrid.itinerary.legs,
          currentLat,
          currentLng,
          targetDestLat,
          targetDestLng,
          null,
          null
        );
        const totalDurMin = Math.max(1, Math.round((hybrid.itinerary.total_duration_sec || 0) / 60));
        const totalDistKm = ((hybrid.itinerary.total_distance_m || 0) / 1000).toFixed(1);
        const totalTimeStr = formatDuration(totalDurMin);
        const combinedCoords = hydratedLegs.flatMap((l) => l.coords || []);

        const firstTransit = hydratedLegs.find((l) => RAIL_AND_METRO.has(l.modality_class));
        const oSt = firstTransit
          ? {
              name: firstTransit.from_station_name,
              lat: firstTransit.coords?.[0]?.latitude ?? currentLat,
              lng: firstTransit.coords?.[0]?.longitude ?? currentLng,
              modality_class: firstTransit.modality_class,
            }
          : null;
        const dSt = firstTransit
          ? {
              name: firstTransit.to_station_name,
              lat: firstTransit.coords?.[firstTransit.coords.length - 1]?.latitude ?? targetDestLat,
              lng: firstTransit.coords?.[firstTransit.coords.length - 1]?.longitude ?? targetDestLng,
              modality_class: firstTransit.modality_class,
            }
          : null;

        routeDataRef.current = { legs: hydratedLegs, originStation: oSt, destStation: dSt };
        setLegs(hydratedLegs);
        setOriginStation(oSt);
        setDestStation(dSt);
        setNarrationSummary(hybrid.itinerary.summary_narration || null);
        setCacheHit(Boolean(hybrid.cache_hit));
        setRouteSource(hybrid.cache_hit ? 'v2_h3_cache' : 'v2_hybrid_api');
        setActiveLegIndex(0);
        setIsTrainMode(true);

        if (setCurrentDurationMin) setCurrentDurationMin(totalDurMin);
        if (setRouteDistance) setRouteDistance(totalDistKm);
        if (setRouteTime) setRouteTime(totalTimeStr);
        if (setRouteCoords) setRouteCoords(combinedCoords);

        setIsCalculating(false);
        return { ok: true, error: null };
      }
    } catch (hybridErr) {
      console.warn('Hybrid API unavailable, falling back to local Train+Road builder:', hybridErr);
    }

    // 2. Fallback: existing v1.0 deterministic Train+Road builder (strictly typed!)
    try {
      const result = await buildTrainRoute(
        currentLat,
        currentLng,
        targetDestLat,
        targetDestLng,
        targetDestName
      );

      const typedLegs = result.legs.map((leg, idx) =>
        normalizeLegacyLeg(leg, idx, result.legs.length, {
          originStation: result.originStation,
          destStation: result.destStation,
          destLat: targetDestLat,
          destLng: targetDestLng,
          destName: targetDestName,
        })
      );
      const summary = typedLegs
        .map((l, i) => {
          if (l.modality_class === MODALITY_CLASS.WALK) return `${i + 1}. Walk ${l.distanceKm} km (${l.timeStr}) to ${l.to_station_name}`;
          if (l.modality_class === MODALITY_CLASS.ROAD) return `${i + 1}. Auto/Cab ${l.distanceKm} km (${l.timeStr}) to ${l.to_station_name}`;
          return `${i + 1}. Board Train to ${l.to_station_name} (${l.distanceKm} km, ${l.timeStr})`;
        })
        .join(' → ');

      routeDataRef.current = { ...result, legs: typedLegs };
      setLegs(typedLegs);
      setOriginStation({ ...result.originStation, modality_class: MODALITY_CLASS.MAINLINE_RAIL });
      setDestStation({ ...result.destStation, modality_class: MODALITY_CLASS.MAINLINE_RAIL });
      setNarrationSummary(summary);
      setCacheHit(false);
      setRouteSource('v1_fallback');
      setActiveLegIndex(0);
      setIsTrainMode(true);

      if (setCurrentDurationMin) setCurrentDurationMin(result.totalDurationMin);
      if (setRouteDistance) setRouteDistance(result.totalDistanceKm);
      if (setRouteTime) setRouteTime(result.totalTimeStr);
      if (setRouteCoords) setRouteCoords(result.combinedCoords);

      setIsCalculating(false);
      return { ok: true, error: null };
    } catch (err) {
      console.warn('Failed to build train route:', err);
      const msg = err.message || 'Could not find a train route.';
      setError(msg);
      setIsCalculating(false);
      return { ok: false, error: msg };
    }
  }, [currentLat, currentLng, destLat, destLng, destName, resetOvershoot, setCurrentDurationMin, setRouteDistance, setRouteTime, setRouteCoords]);

  const clearTrainMode = useCallback(() => {
    setIsTrainMode(false);
    setActiveLegIndex(0);
    setLegs([]);
    setOriginStation(null);
    setDestStation(null);
    setNarrationSummary(null);
    setCacheHit(false);
    setRouteSource(null);
    setError(null);
    resetOvershoot();
    routeDataRef.current = null;
  }, [resetOvershoot]);

  const setLeg = useCallback((index) => {
    if (index >= 0 && index < legs.length) {
      minDistToAlightingRef.current = Infinity;
      initialLeg2DistRef.current = null;
      hasMovedOnLeg2Ref.current = false;
      setMissedStopInfo(null);
      setActiveLegIndex(index);
    }
  }, [legs.length]);

  const nextLeg = useCallback(() => {
    minDistToAlightingRef.current = Infinity;
    initialLeg2DistRef.current = null;
    hasMovedOnLeg2Ref.current = false;
    setMissedStopInfo(null);
    setActiveLegIndex((prev) => Math.min(prev + 1, legs.length - 1));
  }, [legs.length]);

  // Automatic leg progression (350m origin / 450m destination station thresholds + past-station fallback)
  useEffect(() => {
    if (!isTrainMode || !currentLat || !currentLng || legs.length < 2) return;
    const activeLeg = legs[activeLegIndex];
    if (!activeLeg) return;

    const targetLat = activeLeg.targetLat ?? (activeLegIndex === 0 ? originStation?.lat : destStation?.lat);
    const targetLng = activeLeg.targetLng ?? (activeLegIndex === 0 ? originStation?.lng : destStation?.lng);

    if (activeLegIndex === 0 && originStation) {
      const distToStation = distanceM(currentLat, currentLng, originStation.lat, originStation.lng);
      if (distToStation <= 350 || isTrainJourneyDetected) {
        minDistToAlightingRef.current = Infinity;
        initialLeg2DistRef.current = null;
        hasMovedOnLeg2Ref.current = false;
        setActiveLegIndex(1);
      }
      return;
    }

    if (RAIL_AND_METRO.has(activeLeg.modality_class) && targetLat != null && targetLng != null) {
      const distToAlighting = distanceM(currentLat, currentLng, targetLat, targetLng);

      if (initialLeg2DistRef.current === null) {
        initialLeg2DistRef.current = distToAlighting;
      }
      if (initialLeg2DistRef.current - distToAlighting >= 250 || distToAlighting <= 1500) {
        hasMovedOnLeg2Ref.current = true;
      }

      if (distToAlighting < minDistToAlightingRef.current) {
        minDistToAlightingRef.current = distToAlighting;
      }

      // Advance cleanly when within 450m of destination station
      if (distToAlighting <= 450 && activeLegIndex < legs.length - 1) {
        minDistToAlightingRef.current = Infinity;
        initialLeg2DistRef.current = null;
        hasMovedOnLeg2Ref.current = false;
        setMissedStopInfo(null);
        setActiveLegIndex(activeLegIndex + 1);
        return;
      }

      // Safe fallback: if a GPS fix skipped the 450m station circle and the traveler is now
      // significantly closer to the final destination than destStation is (after moving on Leg 2),
      // advance cleanly from Leg 2 -> Leg 3 so the final-leg alarm is never trapped behind Leg 2.
      if (
        activeLegIndex === 1 &&
        activeLegIndex < legs.length - 1 &&
        hasMovedOnLeg2Ref.current &&
        destLat != null &&
        destLng != null &&
        destStation?.lat != null &&
        destStation?.lng != null
      ) {
        const distToDest = distanceM(currentLat, currentLng, destLat, destLng);
        const distBetweenDestStationAndDest = distanceM(destStation.lat, destStation.lng, destLat, destLng);
        if (
          distBetweenDestStationAndDest > 500 &&
          distToDest < distBetweenDestStationAndDest * 0.85 &&
          distToAlighting > 600
        ) {
          minDistToAlightingRef.current = Infinity;
          initialLeg2DistRef.current = null;
          hasMovedOnLeg2Ref.current = false;
          setMissedStopInfo(null);
          setActiveLegIndex(activeLegIndex + 1);
          return;
        }
      }

      // Overshoot / Missed-Stop Detection (> 1 km past closest approach <= 1.5 km)
      if (
        minDistToAlightingRef.current <= 1500 &&
        distToAlighting - minDistToAlightingRef.current > 1000
      ) {
        setMissedStopInfo({
          missed: true,
          stationName: activeLeg.to_station_name || destStation?.name || 'your station',
          lat: targetLat,
          lng: targetLng,
          overshootM: Math.round(distToAlighting - minDistToAlightingRef.current),
        });
      }
    }
  }, [isTrainMode, currentLat, currentLng, activeLegIndex, originStation, destStation, destLat, destLng, isTrainJourneyDetected, legs]);

  // Live remaining ETA updates across active + upcoming legs
  useEffect(() => {
    if (!isTrainMode || !currentLat || !currentLng || legs.length === 0) return;
    if (!routeDataRef.current) return;

    const activeLeg = legs[activeLegIndex];
    if (!activeLeg) return;

    const targetLat = activeLeg.targetLat ?? (activeLegIndex === 0 ? originStation?.lat : activeLegIndex === legs.length - 1 ? destLat : destStation?.lat);
    const targetLng = activeLeg.targetLng ?? (activeLegIndex === 0 ? originStation?.lng : activeLegIndex === legs.length - 1 ? destLng : destStation?.lng);

    if (targetLat == null || targetLng == null) return;

    const dActiveM = distanceM(currentLat, currentLng, targetLat, targetLng);
    const dActiveKm = dActiveM / 1000;
    const isWalk = activeLeg.modality_class === MODALITY_CLASS.WALK;
    const isRail = RAIL_AND_METRO.has(activeLeg.modality_class);

    const speedKmh = isWalk
      ? 4.5
      : isRail
        ? (activeLeg.modality_class === MODALITY_CLASS.METRO ? 34 : 60)
        : Math.max(avgSpeed || 0, 25);

    const activeMin = Math.max(1, Math.round(((dActiveKm * (isRail ? 1.2 : 1.0)) / speedKmh) * 60));

    let futureKm = 0;
    let futureMin = 0;
    for (let i = activeLegIndex + 1; i < legs.length; i++) {
      futureKm += parseFloat(legs[i].distanceKm || 0);
      futureMin += legs[i].durationMin || 0;
    }

    const totalKm = dActiveKm + futureKm;
    const totalMin = activeMin + futureMin;

    if (totalMin > 0) {
      if (setCurrentDurationMin) setCurrentDurationMin(totalMin);
      if (setRouteDistance) setRouteDistance(totalKm.toFixed(1));
      if (setRouteTime) setRouteTime(formatDuration(totalMin));
    }
  }, [isTrainMode, currentLat, currentLng, activeLegIndex, originStation, destStation, destLat, destLng, avgSpeed, legs, setCurrentDurationMin, setRouteDistance, setRouteTime]);

  return {
    isTrainMode,
    activeLegIndex,
    legs,
    activeLeg: legs[activeLegIndex] || null,
    originStation,
    destStation,
    isCalculating,
    error,
    narrationSummary,
    cacheHit,
    routeSource,
    missedStopInfo,
    clearMissedStop: () => setMissedStopInfo(null),
    startTrainMode,
    clearTrainMode,
    setLeg,
    nextLeg,
  };
}
