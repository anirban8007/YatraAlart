/**
 * YatraAlert v2.0 — Hybrid Neuro-Symbolic Multi-Modal Transit Engine
 *
 * Orchestrates:
 *   1. Cache-First lookup via H3 Corridor Memory Cache (skips paid routing + LLM on hit,
 *      refreshing ONLY live Road/Walk ETA).
 *   2. 2.5 km Short-Trip Guard (recommends direct Road mode when hubs match / < 2.5 km).
 *   3. Deterministic Multi-Modal Router:
 *      - OpenTripPlanner 2 (OTP2) + OSRM/Valhalla road legs for open GTFS cities
 *      - Verified local PostGIS/GTFS graph (Metro, Suburban/Mainline Rail, explicit WALK transfers)
 *      - Google Routes API (`computeRoutes` TRANSIT) ONLY when local GTFS data is missing
 *   4. Strict Gemini 2.5 Flash-Lite verification, Indian commuter ranking & narration
 *      (with mandatory deterministic post-LLM hard gate).
 *   5. Self-updating H3 Corridor Memory Cache write-back with GTFS-versioned TTL.
 */

import { distanceM } from '../utils/haversine.js';
import {
  MODALITY_CLASS,
  buildWalkTransferEdge,
  classifyGtfsRouteType,
  makeStationNodeId,
} from './transitTaxonomy.js';
import { findNearestTypedStops } from './corridorMemoryCache.js';
import { recordTelemetry } from './telemetry.js';
import {
  verifyAndNarrateWithGemini,
  buildDeterministicNarration,
  recommendAlarmLeadMin,
} from './geminiTransitVerifier.js';

export const WALK_LEG_MAX_M = 800; // Leg 1 Walk vs Road threshold
export const LAST_MILE_WALK_MAX_M = 1200; // Final leg Walk vs Road threshold
export const SHORT_TRIP_GUARD_M = 2500; // Preserved v1.0 2.5 km Short-Trip Guard

function estimateWalkMetrics(straightM) {
  const distM = Math.max(15, Math.round(straightM * 1.25));
  const durSec = Math.max(45, Math.round(distM / 1.25)); // 4.5 km/h urban walk
  return { distance_m: distM, duration_sec: durSec };
}

function estimateRoadFallback(straightM) {
  const distM = Math.max(50, Math.round(straightM * 1.3));
  const durSec = Math.max(60, Math.round(distM / 6.94)); // ~25 km/h urban auto/cab
  return { distance_m: distM, duration_sec: durSec };
}

function mapOtpModeToModality(otpMode = '') {
  const m = String(otpMode).toUpperCase();
  if (m === 'SUBWAY' || m === 'METRO') return MODALITY_CLASS.METRO;
  if (m === 'RAIL') return MODALITY_CLASS.MAINLINE_RAIL;
  if (m === 'BUS') return MODALITY_CLASS.BUS;
  if (m === 'WALK') return MODALITY_CLASS.WALK;
  if (m === 'CAR' || m === 'AUTO') return MODALITY_CLASS.ROAD;
  return MODALITY_CLASS.MAINLINE_RAIL;
}

function mapGoogleVehicleTypeToModality(vehicleType = '') {
  const v = String(vehicleType).toUpperCase();
  if (v === 'SUBWAY' || v === 'METRO_RAIL' || v === 'MONORAIL') return MODALITY_CLASS.METRO;
  if (v === 'COMMUTER_TRAIN' || v === 'TRAM') return MODALITY_CLASS.SUBURBAN_RAIL;
  if (v === 'HEAVY_RAIL' || v === 'HIGH_SPEED_TRAIN' || v === 'LONG_DISTANCE_TRAIN' || v === 'RAIL') {
    return MODALITY_CLASS.MAINLINE_RAIL;
  }
  if (v === 'BUS' || v === 'INTERCITY_BUS' || v === 'TROLLEYBUS') return MODALITY_CLASS.BUS;
  return MODALITY_CLASS.MAINLINE_RAIL;
}

/**
 * Queries OpenTripPlanner 2 (`/otp/routers/default/plan`) for open GTFS cities.
 */
export async function queryOtp2Itineraries({
  otp2BaseUrl,
  originLat,
  originLng,
  destLat,
  destLng,
  fetchImpl = globalThis.fetch,
}) {
  if (!otp2BaseUrl || typeof fetchImpl !== 'function') return { candidates: [], stations: [] };

  const base = otp2BaseUrl.replace(/\/$/, '');
  const url = `${base}/otp/routers/default/plan?fromPlace=${originLat},${originLng}&toPlace=${destLat},${destLng}&mode=TRANSIT,WALK&numItineraries=3`;
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`OTP2 returned HTTP ${res.status}`);
  }
  const data = await res.json();
  const itineraries = data?.plan?.itineraries || [];

  const stationMap = new Map();
  const candidates = itineraries.map((it, idx) => {
    const legs = (it.legs || []).map((l, li) => {
      const mod = l.routeType != null
        ? classifyGtfsRouteType(l.routeType, { routeLongName: l.routeLongName, agencyName: l.agencyName }) || mapOtpModeToModality(l.mode)
        : mapOtpModeToModality(l.mode);

      let fromStationId = null;
      let toStationId = null;

      if (mod !== MODALITY_CLASS.WALK && mod !== MODALITY_CLASS.ROAD) {
        fromStationId = makeStationNodeId('otp2', l.from?.stopId || `from_${idx}_${li}`, mod);
        toStationId = makeStationNodeId('otp2', l.to?.stopId || `to_${idx}_${li}`, mod);
        stationMap.set(fromStationId, {
          station_id: fromStationId,
          name: l.from?.name || 'Origin Station',
          modality_class: mod,
          latitude: l.from?.lat,
          longitude: l.from?.lon,
          source: 'otp2',
          is_verified: true,
        });
        stationMap.set(toStationId, {
          station_id: toStationId,
          name: l.to?.name || 'Destination Station',
          modality_class: mod,
          latitude: l.to?.lat,
          longitude: l.to?.lon,
          source: 'otp2',
          is_verified: true,
        });
      }

      return {
        order: li + 1,
        modality_class: mod,
        from_station_id: fromStationId,
        to_station_id: toStationId,
        from_station_name: l.from?.name || null,
        to_station_name: l.to?.name || null,
        line_name: l.routeLongName || l.routeShortName || null,
        line_color: l.routeColor ? `#${l.routeColor.replace('#', '')}` : null,
        stops_count: Array.isArray(l.intermediateStops) ? l.intermediateStops.length + 1 : null,
        baseline_duration_sec: Math.round(l.duration || 0),
        baseline_distance_m: Math.round(l.distance || 0),
      };
    });

    return {
      candidate_id: `otp2_${idx + 1}`,
      source: 'otp2',
      legs,
      total_duration_sec: Math.round(it.duration || legs.reduce((s, x) => s + x.baseline_duration_sec, 0)),
      total_distance_m: Math.round(legs.reduce((s, x) => s + x.baseline_distance_m, 0)),
    };
  });

  return { candidates, stations: Array.from(stationMap.values()) };
}

/**
 * Google Routes API v2 fallback (`computeRoutes` with TRANSIT) — invoked ONLY
 * when local GTFS / OTP2 data is missing.
 */
export async function queryGoogleRoutesTransitFallback({
  apiKey,
  originLat,
  originLng,
  destLat,
  destLng,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey || typeof fetchImpl !== 'function') return { candidates: [], stations: [] };

  const res = await fetchImpl('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask':
        'routes.duration,routes.distanceMeters,routes.legs.steps.travelMode,routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration,routes.legs.steps.transitDetails.stopDetails,routes.legs.steps.transitDetails.stopCount,routes.legs.steps.transitDetails.transitLine',
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: originLat, longitude: originLng } } },
      destination: { location: { latLng: { latitude: destLat, longitude: destLng } } },
      travelMode: 'TRANSIT',
      computeAlternativeRoutes: true,
    }),
  });

  if (!res.ok) {
    throw new Error(`Google Routes API HTTP ${res.status}`);
  }

  const data = await res.json();
  const routes = data?.routes || [];
  const stationMap = new Map();

  const candidates = routes.map((route, rIdx) => {
    const rawSteps = route?.legs?.[0]?.steps || [];
    const legs = rawSteps.map((step, sIdx) => {
      const durSec = parseInt(String(step.staticDuration || '0s').replace('s', ''), 10) || 0;
      const distM = Number(step.distanceMeters) || 0;

      if (step.travelMode === 'TRANSIT' && step.transitDetails) {
        const td = step.transitDetails;
        const vehicleType = td.transitLine?.vehicle?.type || 'RAIL';
        const mod = mapGoogleVehicleTypeToModality(vehicleType);
        const dep = td.stopDetails?.departureStop;
        const arr = td.stopDetails?.arrivalStop;

        const depId = makeStationNodeId('google_routes', dep?.name || `dep_${rIdx}_${sIdx}`, mod);
        const arrId = makeStationNodeId('google_routes', arr?.name || `arr_${rIdx}_${sIdx}`, mod);

        stationMap.set(depId, {
          station_id: depId,
          name: dep?.name || 'Boarding Station',
          modality_class: mod,
          latitude: dep?.location?.latLng?.latitude,
          longitude: dep?.location?.latLng?.longitude,
          source: 'google_routes',
          is_verified: true,
        });
        stationMap.set(arrId, {
          station_id: arrId,
          name: arr?.name || 'Alighting Station',
          modality_class: mod,
          latitude: arr?.location?.latLng?.latitude,
          longitude: arr?.location?.latLng?.longitude,
          source: 'google_routes',
          is_verified: true,
        });

        return {
          order: sIdx + 1,
          modality_class: mod,
          vehicle_type: vehicleType,
          from_station_id: depId,
          to_station_id: arrId,
          from_station_name: dep?.name || null,
          to_station_name: arr?.name || null,
          line_name: td.transitLine?.nameShort || td.transitLine?.name || null,
          line_color: td.transitLine?.color || null,
          stops_count: td.stopCount ?? null,
          baseline_duration_sec: durSec,
          baseline_distance_m: distM,
        };
      }

      const mod = step.travelMode === 'DRIVE' ? MODALITY_CLASS.ROAD : MODALITY_CLASS.WALK;
      return {
        order: sIdx + 1,
        modality_class: mod,
        baseline_duration_sec: durSec,
        baseline_distance_m: distM,
      };
    });

    const totalDur = parseInt(String(route.duration || '0s').replace('s', ''), 10)
      || legs.reduce((s, l) => s + l.baseline_duration_sec, 0);
    const totalDist = Number(route.distanceMeters)
      || legs.reduce((s, l) => s + l.baseline_distance_m, 0);

    return {
      candidate_id: `google_${rIdx + 1}`,
      source: 'google_routes',
      legs,
      total_duration_sec: totalDur,
      total_distance_m: totalDist,
    };
  });

  return { candidates, stations: Array.from(stationMap.values()) };
}

/**
 * Builds deterministic candidate multi-modal itineraries from verified local
 * PostGIS/GTFS station nodes, explicit WALK transfer edges, and exit gates.
 */
export async function buildLocalGraphCandidates({
  originLat,
  originLng,
  destLat,
  destLng,
  stations = [],
  transfers = [],
  gates = [],
  roadRouteFn = null, // optional OSRM/Valhalla road router (origLat, origLng, destLat, destLng) -> { distance_m, duration_sec }
}) {
  const getRoadLeg = async (aLat, aLng, bLat, bLng) => {
    const straightM = distanceM(aLat, aLng, bLat, bLng);
    if (typeof roadRouteFn === 'function') {
      try {
        const res = await roadRouteFn(aLat, aLng, bLat, bLng);
        if (res && Number(res.distance_m) >= 0 && Number(res.duration_sec) >= 0) {
          return { distance_m: Math.round(res.distance_m), duration_sec: Math.round(res.duration_sec) };
        }
      } catch (_e) {
        // Fall back to deterministic estimate
      }
    }
    return estimateRoadFallback(straightM);
  };

  const findBestGate = (stationId, towardLat, towardLng) => {
    const matching = gates.filter((g) => g.station_id === stationId);
    if (matching.length === 0) return null;
    return matching
      .map((g) => ({ ...g, _d: distanceM(g.latitude, g.longitude, towardLat, towardLng) }))
      .sort((a, b) => a._d - b._d)[0];
  };

  const buildAccessLeg = async (station, order) => {
    const straightM = distanceM(originLat, originLng, station.latitude, station.longitude);
    if (straightM <= WALK_LEG_MAX_M) {
      const w = estimateWalkMetrics(straightM);
      return {
        order,
        modality_class: MODALITY_CLASS.WALK,
        to_station_id: station.station_id,
        to_station_name: station.name,
        baseline_distance_m: w.distance_m,
        baseline_duration_sec: w.duration_sec,
      };
    }
    const r = await getRoadLeg(originLat, originLng, station.latitude, station.longitude);
    return {
      order,
      modality_class: MODALITY_CLASS.ROAD,
      to_station_id: station.station_id,
      to_station_name: station.name,
      baseline_distance_m: r.distance_m,
      baseline_duration_sec: r.duration_sec,
    };
  };

  const buildEgressLeg = async (station, order) => {
    const gate = findBestGate(station.station_id, destLat, destLng);
    const startLat = gate ? gate.latitude : station.latitude;
    const startLng = gate ? gate.longitude : station.longitude;
    const straightM = distanceM(startLat, startLng, destLat, destLng);

    if (straightM <= LAST_MILE_WALK_MAX_M) {
      const w = estimateWalkMetrics(straightM);
      return {
        order,
        modality_class: MODALITY_CLASS.WALK,
        from_station_id: station.station_id,
        from_station_name: station.name,
        from_gate: gate?.name || gate?.code || null,
        to_name: 'destination',
        baseline_distance_m: w.distance_m,
        baseline_duration_sec: w.duration_sec,
      };
    }
    const r = await getRoadLeg(startLat, startLng, destLat, destLng);
    return {
      order,
      modality_class: MODALITY_CLASS.ROAD,
      from_station_id: station.station_id,
      from_station_name: station.name,
      from_gate: gate?.name || gate?.code || null,
      to_name: 'destination',
      baseline_distance_m: r.distance_m,
      baseline_duration_sec: r.duration_sec,
    };
  };

  const estimateTransitLeg = (fromSt, toSt, order) => {
    const straightM = distanceM(fromSt.latitude, fromSt.longitude, toSt.latitude, toSt.longitude);
    const isMetro = fromSt.modality_class === MODALITY_CLASS.METRO;
    const speedMps = isMetro ? 9.5 : 15.0; // ~34 km/h metro vs ~54 km/h rail
    const trackDistM = Math.round(straightM * (isMetro ? 1.15 : 1.2));
    const durSec = Math.max(180, Math.round(trackDistM / speedMps));
    const avgStopSpacingM = isMetro ? 1100 : 2800;
    const stopsCount = Math.max(1, Math.round(trackDistM / avgStopSpacingM));

    return {
      order,
      modality_class: fromSt.modality_class,
      from_station_id: fromSt.station_id,
      to_station_id: toSt.station_id,
      from_station_name: fromSt.name,
      to_station_name: toSt.name,
      line_name: fromSt.metadata?.line_name || null,
      line_color: fromSt.metadata?.line_color || null,
      stops_count: stopsCount,
      baseline_distance_m: trackDistM,
      baseline_duration_sec: durSec,
    };
  };

  const candidates = [];
  const usedStations = new Map();

  // Check single-modality direct transit candidates (METRO, SUBURBAN_RAIL, MAINLINE_RAIL, RRTS)
  for (const mod of [MODALITY_CLASS.METRO, MODALITY_CLASS.SUBURBAN_RAIL, MODALITY_CLASS.MAINLINE_RAIL, MODALITY_CLASS.RRTS]) {
    const origNode = findNearestTypedStops(stations, originLat, originLng, { modalities: [mod], radiusM: 12000, limit: 1 })[0];
    const destNode = findNearestTypedStops(stations, destLat, destLng, { modalities: [mod], radiusM: 12000, limit: 1 })[0];
    if (!origNode || !destNode || origNode.station_id === destNode.station_id) continue;
    if (distanceM(origNode.latitude, origNode.longitude, destNode.latitude, destNode.longitude) < SHORT_TRIP_GUARD_M) continue;

    const leg1 = await buildAccessLeg(origNode, 1);
    const leg2 = estimateTransitLeg(origNode, destNode, 2);
    const leg3 = await buildEgressLeg(destNode, 3);

    usedStations.set(origNode.station_id, origNode);
    usedStations.set(destNode.station_id, destNode);

    const legs = [leg1, leg2, leg3];
    candidates.push({
      candidate_id: `direct_${mod.toLowerCase()}`,
      source: 'local_gtfs_graph',
      legs,
      total_duration_sec: legs.reduce((s, l) => s + l.baseline_duration_sec, 0),
      total_distance_m: legs.reduce((s, l) => s + l.baseline_distance_m, 0),
    });
  }

  // Check cross-modality transfer candidates via explicit WALK transfer edges (e.g. RAIL -> WALK -> METRO)
  for (const edge of transfers) {
    if (edge.transfer_modality !== MODALITY_CLASS.WALK) continue;
    const fromHub = stations.find((s) => s.station_id === edge.from_station_id);
    const toHub = stations.find((s) => s.station_id === edge.to_station_id);
    if (!fromHub || !toHub || fromHub.modality_class === toHub.modality_class) continue;

    const origNode = findNearestTypedStops(stations, originLat, originLng, {
      modalities: [fromHub.modality_class],
      radiusM: 12000,
      limit: 1,
    })[0];
    const destNode = findNearestTypedStops(stations, destLat, destLng, {
      modalities: [toHub.modality_class],
      radiusM: 12000,
      limit: 1,
    })[0];

    if (!origNode || !destNode) continue;
    if (origNode.station_id === fromHub.station_id || destNode.station_id === toHub.station_id) continue;

    const leg1 = await buildAccessLeg(origNode, 1);
    const leg2 = estimateTransitLeg(origNode, fromHub, 2);
    const walkEdge = buildWalkTransferEdge(fromHub, toHub, {
      walk_distance_m: edge.walk_distance_m,
      walk_duration_sec: edge.walk_duration_sec,
      from_gate_id: edge.from_gate_id,
      to_gate_id: edge.to_gate_id,
      source: edge.source,
    });
    const leg3 = {
      order: 3,
      modality_class: MODALITY_CLASS.WALK,
      from_station_id: fromHub.station_id,
      to_station_id: toHub.station_id,
      from_station_name: fromHub.name,
      to_station_name: toHub.name,
      from_gate: edge.from_gate_id || null,
      to_gate: edge.to_gate_id || null,
      baseline_distance_m: walkEdge.walk_distance_m,
      baseline_duration_sec: walkEdge.walk_duration_sec,
    };
    const leg4 = estimateTransitLeg(toHub, destNode, 4);
    const leg5 = await buildEgressLeg(destNode, 5);

    [origNode, fromHub, toHub, destNode].forEach((n) => usedStations.set(n.station_id, n));

    const legs = [leg1, leg2, leg3, leg4, leg5];
    candidates.push({
      candidate_id: `xfer_${fromHub.modality_class.toLowerCase()}_to_${toHub.modality_class.toLowerCase()}`,
      source: 'local_gtfs_graph',
      legs,
      total_duration_sec: legs.reduce((s, l) => s + l.baseline_duration_sec, 0),
      total_distance_m: legs.reduce((s, l) => s + l.baseline_distance_m, 0),
    });
  }

  return { candidates, stations: Array.from(usedStations.values()) };
}

/**
 * Main Hybrid Neuro-Symbolic Transit Orchestrator.
 */
export async function planHybridTransitRoute({
  originLat,
  originLng,
  destLat,
  destLng,
  corridorCache = null,
  gtfsVersion = 'v2-initial',
  stations = [],
  transfers = [],
  gates = [],
  extraCandidates = [], // optional injected candidates (e.g. testing)
  extraVerifiedStations = [],
  otp2BaseUrl = '',
  googleRoutesApiKey = '',
  geminiApiKey = '',
  roadRouteFn = null,
  refreshLiveRoadEtaFn = null,
  fetchImpl = globalThis.fetch,
}) {
  if ([originLat, originLng, destLat, destLng].some((v) => typeof v !== 'number' || Number.isNaN(v))) {
    return {
      status: 'FALLBACK_TO_ROAD',
      recommend_mode: MODALITY_CLASS.ROAD,
      fallback_to_road: true,
      short_trip_guard: false,
      cache_hit: false,
      reason: 'Valid origin and destination coordinates are required.',
      itinerary: null,
      meta: { usedPaidRouting: false, usedLlm: false },
    };
  }

  // 1. Check 2.5 km Short-Trip Guard FIRST (preserves v1.0 rule)
  const straightTripM = distanceM(originLat, originLng, destLat, destLng);
  if (straightTripM < SHORT_TRIP_GUARD_M) {
    const reason = `Trip is only ${(straightTripM / 1000).toFixed(1)} km (< 2.5 km Short-Trip Guard). Direct Road mode is faster and recommended.`;
    return {
      status: 'SHORT_TRIP_GUARD',
      recommend_mode: MODALITY_CLASS.ROAD,
      fallback_to_road: true,
      short_trip_guard: true,
      cache_hit: false,
      reason,
      itinerary: null,
      meta: { usedPaidRouting: false, usedLlm: false, straight_distance_m: Math.round(straightTripM) },
    };
  }

  // Also check if origin & destination share the exact same nearest hub within 2.5 km
  if (stations.length > 0) {
    const nearOrig = findNearestTypedStops(stations, originLat, originLng, { radiusM: SHORT_TRIP_GUARD_M, limit: 1 })[0];
    const nearDest = findNearestTypedStops(stations, destLat, destLng, { radiusM: SHORT_TRIP_GUARD_M, limit: 1 })[0];
    if (nearOrig && nearDest && nearOrig.station_id === nearDest.station_id) {
      const reason = `Origin and destination share the same nearest hub (${nearOrig.name}) within 2.5 km. Direct Road mode recommended.`;
      return {
        status: 'SHORT_TRIP_GUARD',
        recommend_mode: MODALITY_CLASS.ROAD,
        fallback_to_road: true,
        short_trip_guard: true,
        cache_hit: false,
        reason,
        itinerary: null,
        meta: { usedPaidRouting: false, usedLlm: false, shared_hub_id: nearOrig.station_id },
      };
    }
  }

  // 2. Cache-First Flow (H3 Corridor Memory Cache)
  if (corridorCache) {
    const cached = await corridorCache.lookup({
      originLat,
      originLng,
      destLat,
      destLng,
      travelMode: 'multimodal',
      gtfsVersion,
    });

    if (cached.hit && cached.entry) {
      let legs = cached.entry.legs_skeleton.map((l) => ({ ...l }));

      // Refresh ONLY live Road/Walk ETA — zero paid transit routing or LLM calls!
      if (typeof refreshLiveRoadEtaFn === 'function') {
        for (const leg of legs) {
          if (leg.modality_class === MODALITY_CLASS.ROAD) {
            try {
              const live = await refreshLiveRoadEtaFn(leg);
              if (live?.duration_sec != null) leg.live_duration_sec = Math.round(live.duration_sec);
              if (live?.distance_m != null) leg.live_distance_m = Math.round(live.distance_m);
            } catch (_e) {
              // Keep baseline duration cleanly
            }
          }
        }
      }

      const narration = buildDeterministicNarration({ legs });
      const totalDur = legs.reduce((s, l) => s + (l.live_duration_sec ?? l.baseline_duration_sec ?? 0), 0);
      const totalDist = legs.reduce((s, l) => s + (l.live_distance_m ?? l.baseline_distance_m ?? 0), 0);
      recordTelemetry('corridor_cache_hit', {
        source: cached.source,
        corridor_key: cached.entry.corridor_key,
      });

      return {
        status: 'OK',
        recommend_mode: 'MULTIMODAL',
        fallback_to_road: false,
        short_trip_guard: false,
        cache_hit: true,
        cache_source: cached.source,
        gtfs_version: cached.entry.gtfs_version,
        itinerary: {
          candidate_id: `cached:${cached.entry.corridor_key}`,
          legs,
          total_duration_sec: totalDur,
          total_distance_m: totalDist,
          steps: narration.steps,
          summary_narration: narration.summary_narration,
          recommended_alarm_lead_min: recommendAlarmLeadMin(
            legs.find((l) => l.modality_class !== MODALITY_CLASS.WALK) || legs[0]
          ),
        },
        validation: { source: 'h3_corridor_cache', rejected_candidates: [] },
        meta: { usedPaidRouting: false, usedLlm: false, corridor_key: cached.entry.corridor_key },
      };
    }
  }

  // 3. Cache Miss — Deterministic Multi-Modal Router
  let candidates = [...extraCandidates];
  const verifiedMap = new Map();
  [...stations, ...extraVerifiedStations].forEach((s) => {
    if (s?.station_id) verifiedMap.set(s.station_id, s);
  });

  let usedPaidRouting = false;
  const sourcesUsed = [];

  // 3a. Local PostGIS/GTFS graph
  if (stations.length > 0) {
    const local = await buildLocalGraphCandidates({
      originLat,
      originLng,
      destLat,
      destLng,
      stations,
      transfers,
      gates,
      roadRouteFn,
    });
    if (local.candidates.length > 0) {
      candidates.push(...local.candidates);
      local.stations.forEach((s) => verifiedMap.set(s.station_id, s));
      sourcesUsed.push('local_gtfs_graph');
    }
  }

  // 3b. OpenTripPlanner 2 (OTP2) for open GTFS cities
  if (otp2BaseUrl) {
    try {
      const otp = await queryOtp2Itineraries({
        otp2BaseUrl,
        originLat,
        originLng,
        destLat,
        destLng,
        fetchImpl,
      });
      if (otp.candidates.length > 0) {
        candidates.push(...otp.candidates);
        otp.stations.forEach((s) => verifiedMap.set(s.station_id, s));
        sourcesUsed.push('otp2');
      }
    } catch (err) {
      console.warn('OTP2 routing unavailable:', err.message);
    }
  }

  // 3c. Google Routes API fallback ONLY when local GTFS / OTP2 produced zero candidates
  if (candidates.length === 0 && googleRoutesApiKey) {
    try {
      const google = await queryGoogleRoutesTransitFallback({
        apiKey: googleRoutesApiKey,
        originLat,
        originLng,
        destLat,
        destLng,
        fetchImpl,
      });
      if (google.candidates.length > 0) {
        usedPaidRouting = true;
        candidates.push(...google.candidates);
        google.stations.forEach((s) => verifiedMap.set(s.station_id, s));
        sourcesUsed.push('google_routes');
        recordTelemetry('external_api_fallback', { provider: 'google_routes_transit' });
      }
    } catch (err) {
      console.warn('Google Routes fallback failed:', err.message);
    }
  }

  if (candidates.length === 0) {
    return {
      status: 'FALLBACK_TO_ROAD',
      recommend_mode: MODALITY_CLASS.ROAD,
      fallback_to_road: true,
      short_trip_guard: false,
      cache_hit: false,
      reason: 'No GTFS/OTP2 or fallback transit route available for this corridor. Falling back to Road mode.',
      itinerary: null,
      meta: { usedPaidRouting, usedLlm: false, sourcesUsed },
    };
  }

  // 4. LLM Verification, Ranking & Narration (Gemini 2.5 Flash-Lite + hard gate)
  const verification = await verifyAndNarrateWithGemini({
    candidates,
    verifiedStations: Array.from(verifiedMap.values()),
    apiKey: geminiApiKey,
    fetchImpl,
  });

  const chosen = candidates.find((c) => c.candidate_id === verification.selected_candidate_id);
  if (!chosen) {
    return {
      status: 'FALLBACK_TO_ROAD',
      recommend_mode: MODALITY_CLASS.ROAD,
      fallback_to_road: true,
      short_trip_guard: verification.short_trip_guard_triggered,
      cache_hit: false,
      reason: verification.summary_narration || 'No transit candidate passed strict verification. Falling back to Road mode.',
      itinerary: null,
      validation: {
        source: verification.validation_source,
        rejected_candidates: verification.rejected_candidates,
      },
      meta: { usedPaidRouting, usedLlm: verification.used_llm, sourcesUsed },
    };
  }

  // 5. Self-Updating Memory Loop — persist validated skeleton into H3 Corridor Memory Cache
  if (corridorCache) {
    try {
      await corridorCache.store({
        originLat,
        originLng,
        destLat,
        destLng,
        travelMode: 'multimodal',
        legsSkeleton: chosen.legs,
        gtfsVersion,
      });
    } catch (err) {
      console.warn('Corridor memory cache store warning:', err.message);
    }
  }

  const primaryTransitLeg = chosen.legs.find(
    (l) => l.modality_class !== MODALITY_CLASS.WALK && l.modality_class !== MODALITY_CLASS.ROAD
  ) || chosen.legs[0];

  return {
    status: 'OK',
    recommend_mode: 'MULTIMODAL',
    fallback_to_road: false,
    short_trip_guard: false,
    cache_hit: false,
    cache_source: null,
    gtfs_version: gtfsVersion,
    itinerary: {
      candidate_id: chosen.candidate_id,
      legs: chosen.legs,
      total_duration_sec: chosen.total_duration_sec,
      total_distance_m: chosen.total_distance_m,
      steps: verification.steps,
      summary_narration: verification.summary_narration,
      recommended_alarm_lead_min: recommendAlarmLeadMin(primaryTransitLeg),
    },
    validation: {
      source: verification.validation_source,
      llm_overridden: Boolean(verification.llm_overridden),
      rejected_candidates: verification.rejected_candidates,
      ranking: verification.ranking,
    },
    meta: {
      usedPaidRouting,
      usedLlm: verification.used_llm,
      model: verification.model,
      sourcesUsed,
    },
  };
}
