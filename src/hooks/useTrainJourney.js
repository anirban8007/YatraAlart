import { useState, useEffect, useRef, useCallback } from 'react';
import { distanceM } from '../utils/haversine.js';
import { fetchHybridTransitPlan } from '../utils/api.js';
import { buildTrainRoute, findNearbyOriginStations, formatDuration } from '../utils/trainRouting.js';
import { MODALITY_CLASS } from '../shared/transitTaxonomy.js';

const RAIL_AND_METRO = new Set([
  MODALITY_CLASS.METRO,
  MODALITY_CLASS.SUBURBAN_RAIL,
  MODALITY_CLASS.MAINLINE_RAIL,
  MODALITY_CLASS.RRTS,
]);

function emitActiveRouteChanged(candidate, activeLegs = []) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(
      new CustomEvent('yatraalert:active-route-changed', {
        detail: {
          mode: 'train_road',
          candidateId: candidate?.candidate_id || candidate?.selectedCandidateId || null,
          label: candidate?.label || 'Multi-Modal Route',
          legs: activeLegs.map((leg) => ({
            id: leg.id,
            order: leg.order,
            modality_class: leg.modality_class,
            type: leg.type,
            from_station_name: leg.from_station_name || leg.originName,
            to_station_name: leg.to_station_name || leg.destName || leg.targetName,
            line_name: leg.line_name || null,
            line_color: leg.line_color || null,
            is_transfer: Boolean(leg.is_transfer),
            baseline_distance_m:
              leg.baseline_distance_m ?? Math.round((parseFloat(leg.distanceKm) || 0) * 1000),
            baseline_duration_sec:
              leg.baseline_duration_sec ?? Math.round((leg.durationMin || 0) * 60),
            targetLat: leg.targetLat,
            targetLng: leg.targetLng,
            coords: leg.coords || [],
          })),
        },
      })
    );
  } catch (_e) {
    // Non-critical event hook for external simulator sync
  }
}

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

  let modality_class = leg.modality_class || MODALITY_CLASS.ROAD;
  if (!leg.modality_class) {
    if (isTrain) {
      modality_class = MODALITY_CLASS.MAINLINE_RAIL;
    } else if (isFinalLeg && distM <= 1200 && distM > 0) {
      modality_class = MODALITY_CLASS.WALK;
    } else if (isFirstLeg && distM <= 800 && distM > 0) {
      modality_class = MODALITY_CLASS.WALK;
    }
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

  const fromName = leg.from_station_name || leg.originStation?.name || leg.originName || (isFirstLeg ? 'Current Location' : null);
  // Final leg ALWAYS prioritizes destName/targetName BEFORE station/destStation (never "to Exit Station")
  const toName = isFinalLeg
    ? (leg.destName || leg.targetName || leg.to_station_name || finalDestLabel)
    : (leg.to_station_name || leg.destStation?.name || leg.targetName || leg.destName || leg.station?.name || null);

  return {
    ...leg,
    order: idx + 1,
    modality_class,
    type: modality_class === MODALITY_CLASS.WALK ? 'walk' : isTrain ? 'train' : 'road',
    from_station_name: fromName,
    to_station_name: toName,
    targetLat,
    targetLng,
    targetName: targetName || toName,
    line_name: leg.line_name || (isTrain ? 'Suburban / Mainline Rail' : null),
    line_color: leg.line_color || (isTrain ? '#F59E0B' : null),
    stops_count: leg.stops_count ?? (isTrain ? Math.max(1, Math.round(distKm / 2.8)) : null),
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
      is_transfer: Boolean(leg.is_transfer),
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
  const [nearbyOriginStations, setNearbyOriginStations] = useState([]);
  const [selectedOriginStationId, setSelectedOriginStationId] = useState(null);
  const [candidateRoutes, setCandidateRoutes] = useState([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState(null);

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

  const applyHydratedCandidate = useCallback((candidate, fallbackOriginLat, fallbackOriginLng, fallbackDestLat, fallbackDestLng, fallbackDestName, narration = null, source = 'graph_verified', isCacheHit = false) => {
    const finalDestLabel = String(fallbackDestName || 'Destination').split(',')[0].trim() || 'Destination';
    const rawLegs = candidate.legs || [];
    const hydratedLegs = hydrateHybridLegs(
      rawLegs.map((l, idx) =>
        idx === rawLegs.length - 1
          ? { ...l, to_station_name: l.targetName || l.destName || finalDestLabel, targetName: l.targetName || l.destName || finalDestLabel }
          : l
      ),
      fallbackOriginLat,
      fallbackOriginLng,
      fallbackDestLat,
      fallbackDestLng,
      null,
      null
    );
    const totalDurMin = candidate.totalDurationMin ?? Math.max(1, Math.round((candidate.total_duration_sec || 0) / 60));
    const totalDistKm = candidate.totalDistanceKm ?? ((candidate.total_distance_m || 0) / 1000).toFixed(1);
    const totalTimeStr = candidate.totalTimeStr || formatDuration(totalDurMin);
    const combinedCoords = candidate.combinedCoords?.length >= 2
      ? candidate.combinedCoords
      : hydratedLegs.flatMap((l) => l.coords || []);

    const transitLegs = hydratedLegs.filter((l) => RAIL_AND_METRO.has(l.modality_class));
    const firstTransit = transitLegs[0];
    const lastTransit = transitLegs[transitLegs.length - 1];
    const oSt = firstTransit
      ? {
          station_id: firstTransit.from_station_id,
          name: firstTransit.from_station_name,
          lat: firstTransit.from_lat ?? firstTransit.coords?.[0]?.latitude ?? fallbackOriginLat,
          lng: firstTransit.from_lng ?? firstTransit.coords?.[0]?.longitude ?? fallbackOriginLng,
          modality_class: firstTransit.modality_class,
        }
      : null;
    const dSt = lastTransit
      ? {
          station_id: lastTransit.to_station_id,
          name: lastTransit.to_station_name,
          lat: lastTransit.to_lat ?? lastTransit.coords?.[lastTransit.coords.length - 1]?.latitude ?? fallbackDestLat,
          lng: lastTransit.to_lng ?? lastTransit.coords?.[lastTransit.coords.length - 1]?.longitude ?? fallbackDestLng,
          modality_class: lastTransit.modality_class,
        }
      : null;

    routeDataRef.current = { legs: hydratedLegs, originStation: oSt, destStation: dSt };
    setLegs(hydratedLegs);
    setOriginStation(oSt);
    setDestStation(dSt);
    if (oSt?.station_id) setSelectedOriginStationId(oSt.station_id);
    setSelectedCandidateId(candidate.candidate_id || null);
    setNarrationSummary(
      narration ||
      candidate.summary_narration ||
      hydratedLegs
        .map((l, i) => {
          const target = l.targetName || l.to_station_name || finalDestLabel;
          if (l.modality_class === MODALITY_CLASS.WALK) return `${i + 1}. Walk ${Math.round(l.baseline_distance_m || 0)} m (${l.timeStr}) to ${target}`;
          if (l.modality_class === MODALITY_CLASS.ROAD) return `${i + 1}. Auto/Cab ${l.distanceKm} km (${l.timeStr}) to ${target}`;
          return `${i + 1}. Board ${l.line_name || l.modality_class.replace('_', ' ')} (${l.stops_count ? `${l.stops_count} stops to ` : 'to '}${target})`;
        })
        .join(' → ')
    );
    setCacheHit(Boolean(isCacheHit));
    setRouteSource(source);
    setActiveLegIndex(0);
    setIsTrainMode(true);

    if (setCurrentDurationMin) setCurrentDurationMin(totalDurMin);
    if (setRouteDistance) setRouteDistance(totalDistKm);
    if (setRouteTime) setRouteTime(totalTimeStr);
    if (setRouteCoords) setRouteCoords(combinedCoords);

    emitActiveRouteChanged(candidate, hydratedLegs);
  }, [setCurrentDurationMin, setRouteDistance, setRouteTime, setRouteCoords]);

  const startTrainMode = useCallback(async (customDest = null, options = {}) => {
    const targetDestLat = customDest?.lat ?? destLat;
    const targetDestLng = customDest?.lng ?? destLng;
    const targetDestName = customDest?.name ?? destName;
    const originOverrideId = options.originStationId ?? null;

    if (!currentLat || !currentLng || !targetDestLat || !targetDestLng) {
      const msg = 'Please set a valid destination first.';
      setError(msg);
      return { ok: false, error: msg };
    }

    setIsCalculating(true);
    setError(null);
    resetOvershoot();

    // Always resolve nearby origin boarding station choices (e.g., Hridaypur AND Barasat Junction)
    try {
      const origins = await findNearbyOriginStations(currentLat, currentLng, 6, 4);
      setNearbyOriginStations(origins);
    } catch (_e) {
      // non-fatal
    }

    // 1. Try v2.0 Hybrid Neuro-Symbolic Multi-Modal Transit API first
    try {
      const hybrid = await fetchHybridTransitPlan({
        originLat: currentLat,
        originLng: currentLng,
        destLat: targetDestLat,
        destLng: targetDestLng,
        destName: targetDestName,
        selectedOriginStationId: originOverrideId,
      });

      if (hybrid?.status === 'SHORT_TRIP_GUARD') {
        const msg = hybrid.reason || 'Short trip under 2.5 km. Direct Road mode recommended.';
        setError(msg);
        setIsCalculating(false);
        return { ok: false, error: msg, shortTripGuard: true };
      }

      if (hybrid?.status === 'OK' && Array.isArray(hybrid.itinerary?.legs) && hybrid.itinerary.legs.length > 0) {
        const apiCandidates = Array.isArray(hybrid.candidates) && hybrid.candidates.length > 0
          ? hybrid.candidates
          : [hybrid.itinerary];
        setCandidateRoutes(apiCandidates);
        applyHydratedCandidate(
          hybrid.itinerary,
          currentLat,
          currentLng,
          targetDestLat,
          targetDestLng,
          targetDestName,
          hybrid.itinerary.summary_narration || null,
          hybrid.cache_hit ? 'v2_h3_cache' : (hybrid.meta?.usedLlm ? 'v2_gemini_verified' : 'v2_hybrid_graph'),
          Boolean(hybrid.cache_hit)
        );
        setIsCalculating(false);
        return { ok: true, error: null };
      }
    } catch (hybridErr) {
      console.warn('Hybrid API unavailable, falling back to local verified Transit Graph:', hybridErr);
    }

    // 2. Fallback: local verified Transit Network Graph (strictly typed, NEVER blind cross-modality!)
    try {
      const result = await buildTrainRoute(
        currentLat,
        currentLng,
        targetDestLat,
        targetDestLng,
        targetDestName,
        { selectedOriginStationId: originOverrideId }
      );

      if (Array.isArray(result.nearbyOriginStations) && result.nearbyOriginStations.length > 0) {
        setNearbyOriginStations(result.nearbyOriginStations);
      }
      setCandidateRoutes(result.candidates || []);
      if (result.selectedOriginStation?.station_id) {
        setSelectedOriginStationId(result.selectedOriginStation.station_id);
      }
      setSelectedCandidateId(result.selectedCandidateId || null);

      const typedLegs = result.legs.map((leg, idx) =>
        normalizeLegacyLeg(leg, idx, result.legs.length, {
          originStation: result.originStation,
          destStation: result.destStation,
          destLat: targetDestLat,
          destLng: targetDestLng,
          destName: targetDestName,
        })
      );
      const summary = result.summary_narration || typedLegs
        .map((l, i) => {
          const target = l.targetName || l.to_station_name || targetDestName?.split(',')?.[0]?.trim() || 'destination';
          if (l.modality_class === MODALITY_CLASS.WALK) return `${i + 1}. Walk ${Math.round(l.baseline_distance_m || 0)} m (${l.timeStr}) to ${target}`;
          if (l.modality_class === MODALITY_CLASS.ROAD) return `${i + 1}. Auto/Cab ${l.distanceKm} km (${l.timeStr}) to ${target}`;
          return `${i + 1}. Board ${l.line_name || 'Train'} (${l.stops_count ? `${l.stops_count} stops to ` : 'to '}${target})`;
        })
        .join(' → ');

      routeDataRef.current = { ...result, legs: typedLegs };
      setLegs(typedLegs);
      setOriginStation(result.originStation);
      setDestStation(result.destStation);
      setNarrationSummary(summary);
      setCacheHit(false);
      setRouteSource('local_verified_graph');
      setActiveLegIndex(0);
      setIsTrainMode(true);

      if (setCurrentDurationMin) setCurrentDurationMin(result.totalDurationMin);
      if (setRouteDistance) setRouteDistance(result.totalDistanceKm);
      if (setRouteTime) setRouteTime(result.totalTimeStr);
      if (setRouteCoords) setRouteCoords(result.combinedCoords);

      emitActiveRouteChanged(
        {
          candidate_id: result.selectedCandidateId || null,
          label:
            (result.candidates || []).find((c) => c.candidate_id === result.selectedCandidateId)?.label ||
            'Multi-Modal Route',
        },
        typedLegs
      );

      setIsCalculating(false);
      return { ok: true, error: null };
    } catch (err) {
      console.warn('Failed to build train route:', err);
      const msg = err.message || 'Could not find a valid multi-modal transit route.';
      setError(msg);
      setIsCalculating(false);
      return { ok: false, error: msg };
    }
  }, [currentLat, currentLng, destLat, destLng, destName, resetOvershoot, applyHydratedCandidate, setCurrentDurationMin, setRouteDistance, setRouteTime, setRouteCoords]);

  const selectOriginStation = useCallback(async (stationId) => {
    if (!stationId || stationId === selectedOriginStationId) return { ok: true };
    setSelectedOriginStationId(stationId);
    return startTrainMode(null, { originStationId: stationId });
  }, [selectedOriginStationId, startTrainMode]);

  const selectRouteCandidate = useCallback((candidateId) => {
    const found = candidateRoutes.find((c) => c.candidate_id === candidateId);
    if (!found) return;
    resetOvershoot();
    applyHydratedCandidate(found, currentLat, currentLng, destLat, destLng, destName, found.summary_narration || null, routeSource || 'local_verified_graph', false);
  }, [candidateRoutes, resetOvershoot, applyHydratedCandidate, currentLat, currentLng, destLat, destLng, destName, routeSource]);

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
    setNearbyOriginStations([]);
    setSelectedOriginStationId(null);
    setCandidateRoutes([]);
    setSelectedCandidateId(null);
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

  // Generalized N-leg auto-advance (3-leg direct AND 5-leg interchange trips)
  useEffect(() => {
    if (!isTrainMode || !currentLat || !currentLng || legs.length < 2) return;
    if (activeLegIndex >= legs.length - 1) return;
    const activeLeg = legs[activeLegIndex];
    if (!activeLeg) return;

    const targetLat = activeLeg.targetLat ?? (activeLegIndex === 0 ? originStation?.lat : destStation?.lat);
    const targetLng = activeLeg.targetLng ?? (activeLegIndex === 0 ? originStation?.lng : destStation?.lng);
    if (targetLat == null || targetLng == null) return;

    const distToTarget = distanceM(currentLat, currentLng, targetLat, targetLng);
    const mod = activeLeg.modality_class;

    // Boarding ROAD / interchange WALK legs: advance at <= 350m (or <= 250m for WALK transfers)
    if (mod === MODALITY_CLASS.ROAD || mod === MODALITY_CLASS.WALK) {
      const thresholdM = mod === MODALITY_CLASS.WALK ? 250 : 350;
      if (distToTarget <= thresholdM || (activeLegIndex === 0 && isTrainJourneyDetected)) {
        minDistToAlightingRef.current = Infinity;
        initialLeg2DistRef.current = null;
        hasMovedOnLeg2Ref.current = false;
        setMissedStopInfo(null);
        setActiveLegIndex(activeLegIndex + 1);
      }
      return;
    }

    // Any RAIL or METRO leg: advance at <= 450m of its alighting station + past-station fallback
    if (RAIL_AND_METRO.has(mod)) {
      if (initialLeg2DistRef.current === null) {
        initialLeg2DistRef.current = distToTarget;
      }
      if (initialLeg2DistRef.current - distToTarget >= 250 || distToTarget <= 1500) {
        hasMovedOnLeg2Ref.current = true;
      }

      if (distToTarget < minDistToAlightingRef.current) {
        minDistToAlightingRef.current = distToTarget;
      }

      if (distToTarget <= 450) {
        minDistToAlightingRef.current = Infinity;
        initialLeg2DistRef.current = null;
        hasMovedOnLeg2Ref.current = false;
        setMissedStopInfo(null);
        setActiveLegIndex(activeLegIndex + 1);
        return;
      }

      // Past-station fallback when advancing into the final Road/Walk leg
      const nextIsFinal = activeLegIndex + 1 === legs.length - 1;
      if (nextIsFinal && hasMovedOnLeg2Ref.current && destLat != null && destLng != null) {
        const distToDest = distanceM(currentLat, currentLng, destLat, destLng);
        const distBetweenStopAndDest = distanceM(targetLat, targetLng, destLat, destLng);
        if (
          distBetweenStopAndDest > 500 &&
          distToDest < distBetweenStopAndDest * 0.85 &&
          distToTarget > 600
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
        distToTarget - minDistToAlightingRef.current > 1000
      ) {
        setMissedStopInfo({
          missed: true,
          stationName: activeLeg.to_station_name || destStation?.name || 'your station',
          lat: targetLat,
          lng: targetLng,
          overshootM: Math.round(distToTarget - minDistToAlightingRef.current),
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
    nearbyOriginStations,
    selectedOriginStationId,
    candidateRoutes,
    selectedCandidateId,
    clearMissedStop: () => setMissedStopInfo(null),
    startTrainMode,
    selectOriginStation,
    selectRouteCandidate,
    clearTrainMode,
    setLeg,
    nextLeg,
  };
}
