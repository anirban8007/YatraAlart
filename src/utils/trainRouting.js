import { checkRailways, getDirections, getWalkDirections, searchNearbyRailwayStations } from './api.js';
import { distanceM } from './haversine.js';
import { MODALITY_CLASS } from '../shared/transitTaxonomy.js';
import {
  STATION_BY_ID,
  buildGraphCandidateItineraries,
  classifyStationModality,
  findNearbyGraphStations,
  isStrictlyValidCandidate,
} from '../shared/transitGraph.js';

export function formatDuration(minutes) {
  if (minutes == null || isNaN(minutes)) return '-- min';
  const min = Math.max(0, Math.round(minutes));
  if (min >= 60) {
    const hrs = Math.floor(min / 60);
    const remMin = min % 60;
    return `${hrs}h ${remMin}min`;
  }
  return `${min} min`;
}

function dedupeStations(list = []) {
  const seen = new Set();
  const out = [];
  for (const s of list) {
    const key = s.station_id || `${String(s.name || '').toLowerCase()}:${s.modality_class}`;
    if (seen.has(key)) continue;
    // Also skip near-identical names at the same spot & modality
    const nearDup = out.some(
      (e) =>
        e.modality_class === s.modality_class &&
        distanceM(e.lat, e.lng, s.lat, s.lng) < 120
    );
    if (nearDup) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/**
 * Returns the top-N nearest verified boarding stations within `maxRadiusKm`.
 * Uses the built-in strict Kolkata/Regional Transit Network Graph first, then falls back
 * to Ola Maps / Supabase / Photon / Nominatim with strict modality classification.
 */
export async function findNearbyOriginStations(lat, lng, maxRadiusKm = 6, limit = 4) {
  if (!lat || !lng) return [];
  const maxMeters = maxRadiusKm * 1000;

  // 1. Primary: verified built-in Kolkata + regional graph (preserves exact line/modality topology)
  const graphHits = findNearbyGraphStations(lat, lng, maxRadiusKm, limit);
  if (graphHits.length > 0) {
    return graphHits;
  }

  const external = [];

  // 2. Ola Maps nearby/autocomplete (strictly typed via classifyStationModality)
  try {
    const olaStations = await searchNearbyRailwayStations(lat, lng, maxMeters);
    for (const st of olaStations) {
      const dist = distanceM(lat, lng, st.lat, st.lng);
      if (dist > maxMeters) continue;
      const mod = st.modality_class || classifyStationModality(st.name, { city: st.city });
      external.push({
        station_id: `${mod.toLowerCase()}:ola:${st.id || `${st.lat.toFixed(4)}_${st.lng.toFixed(4)}`}`,
        name: st.name,
        lat: st.lat,
        lng: st.lng,
        modality_class: mod,
        network_id: mod === MODALITY_CLASS.METRO ? 'EXTERNAL_METRO' : 'EXTERNAL_RAIL',
        distanceMeters: Math.round(dist),
        distanceKm: (dist / 1000).toFixed(1),
      });
    }
  } catch (e) {
    console.warn('Ola nearest station lookup failed:', e);
  }

  // 3. Supabase railway RPC fallback
  if (external.length === 0) {
    try {
      const dbResult = await checkRailways(lat, lng, maxMeters);
      for (const st of dbResult?.stations || []) {
        if (st.lat == null || st.lng == null) continue;
        const dist = Number(st.distance) || distanceM(lat, lng, st.lat, st.lng);
        const mod = classifyStationModality(st.name || 'Railway Station');
        external.push({
          station_id: `${mod.toLowerCase()}:sb:${st.id || `${st.lat.toFixed(4)}_${st.lng.toFixed(4)}`}`,
          name: st.name || 'Railway Station',
          lat: st.lat,
          lng: st.lng,
          modality_class: mod,
          network_id: mod === MODALITY_CLASS.METRO ? 'EXTERNAL_METRO' : 'EXTERNAL_RAIL',
          distanceMeters: Math.round(dist),
          distanceKm: (dist / 1000).toFixed(1),
        });
      }
    } catch (e) {
      console.warn('Supabase railway check failed:', e);
    }
  }

  // 4. Photon open geocoder fallback
  if (external.length === 0) {
    try {
      const photonUrl = `https://photon.komoot.io/api/?q=station&limit=30&lat=${lat}&lon=${lng}&osm_tag=railway:station`;
      const res = await fetch(photonUrl);
      if (res.ok) {
        const data = await res.json();
        for (const f of data?.features || []) {
          if (f.properties?.countrycode && f.properties.countrycode !== 'IN') continue;
          const coords = f.geometry?.coordinates;
          if (!coords || coords.length < 2) continue;
          const cLat = coords[1];
          const cLng = coords[0];
          const dist = distanceM(lat, lng, cLat, cLng);
          if (dist > maxMeters) continue;
          const rawName = f.properties?.name || 'Railway Station';
          const mod = classifyStationModality(rawName, {
            railway: f.properties?.osm_value,
            station: f.properties?.station,
          });
          external.push({
            station_id: `${mod.toLowerCase()}:photon:${cLat.toFixed(4)}_${cLng.toFixed(4)}`,
            name: rawName,
            lat: cLat,
            lng: cLng,
            modality_class: mod,
            network_id: mod === MODALITY_CLASS.METRO ? 'EXTERNAL_METRO' : 'EXTERNAL_RAIL',
            distanceMeters: Math.round(dist),
            distanceKm: (dist / 1000).toFixed(1),
          });
        }
      }
    } catch (e) {
      console.warn('Photon nearest station lookup failed:', e);
    }
  }

  return dedupeStations(external)
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, limit);
}

/** Backward-compatible single nearest station helper (used by useRailwayDetection). */
export async function findNearestStation(lat, lng, radiusKm = 10) {
  const list = await findNearbyOriginStations(lat, lng, radiusKm, 1);
  if (list.length > 0) return list[0];
  if (radiusKm < 60) {
    const expanded = await findNearbyOriginStations(lat, lng, 60, 1);
    return expanded[0] || null;
  }
  return null;
}

function interpolatePoints(start, end, count = 15) {
  const points = [];
  for (let i = 0; i <= count; i++) {
    const fraction = i / count;
    points.push({
      latitude: start.lat + (end.lat - start.lat) * fraction,
      longitude: start.lng + (end.lng - start.lng) * fraction,
    });
  }
  return points;
}

function buildNarrationFromLegs(legs = []) {
  return legs
    .map((l, i) => {
      const n = i + 1;
      const distKm = ((Number(l.baseline_distance_m) || 0) / 1000).toFixed(1);
      const durMin = Math.max(1, Math.round((Number(l.baseline_duration_sec) || 0) / 60));
      const target = l.targetName || l.to_station_name || l.destName || 'destination';

      if (l.modality_class === MODALITY_CLASS.WALK) {
        if (l.is_transfer) {
          const gateNote = l.from_gate ? ` via ${l.from_gate}` : '';
          return `${n}. Walk ${Math.round(l.baseline_distance_m || 0)} m (${durMin} min)${gateNote} to ${target}`;
        }
        return `${n}. Walk ${Math.round(l.baseline_distance_m || 0)} m (${durMin} min) to ${target}`;
      }
      if (l.modality_class === MODALITY_CLASS.ROAD) {
        return `${n}. Auto/Cab ${distKm} km (${durMin} min) to ${target}`;
      }
      if (l.modality_class === MODALITY_CLASS.METRO) {
        const line = l.line_name ? `${l.line_name} Metro` : 'Metro';
        const stops = l.stops_count ? `${l.stops_count} stop${l.stops_count > 1 ? 's' : ''} to ` : 'to ';
        return `${n}. Board ${line} (${stops}${target})`;
      }
      const railLabel = l.line_name || (l.modality_class === MODALITY_CLASS.SUBURBAN_RAIL ? 'Suburban Local Train' : 'Train');
      const stops = l.stops_count ? `${l.stops_count} stop${l.stops_count > 1 ? 's' : ''} to ` : 'to ';
      return `${n}. Board ${railLabel} (${stops}${target})`;
    })
    .join(' → ');
}

function decorateLegForFrontend(leg, idx, total, finalDestLabel) {
  const isFinal = idx === total - 1;
  const distM = Number(leg.baseline_distance_m) || 0;
  const durMin = Math.max(1, Math.round((Number(leg.baseline_duration_sec) || 0) / 60));
  const distKm = (distM / 1000).toFixed(1);
  const toName = isFinal ? (leg.targetName || finalDestLabel) : (leg.to_station_name || leg.targetName || 'Stop');
  const fromName = leg.from_station_name || (idx === 0 ? 'Current Location' : 'Origin');
  const mod = leg.modality_class;

  const title = mod === MODALITY_CLASS.WALK
    ? (leg.is_transfer ? `Interchange Walk: ${fromName} → ${toName}` : `Walk to ${toName}`)
    : mod === MODALITY_CLASS.ROAD
      ? `Auto/Cab to ${toName}`
      : `${fromName} → ${toName}`;

  return {
    ...leg,
    id: leg.id || `graph_leg_${idx + 1}_${String(mod).toLowerCase()}`,
    order: idx + 1,
    type: mod === MODALITY_CLASS.WALK ? 'walk' : mod === MODALITY_CLASS.ROAD ? 'road' : 'train',
    title,
    originName: fromName,
    destName: toName,
    from_station_name: fromName,
    to_station_name: toName,
    targetLat: leg.targetLat ?? leg.to_lat,
    targetLng: leg.targetLng ?? leg.to_lng,
    targetName: toName,
    distanceKm: distKm,
    durationMin: durMin,
    timeStr: formatDuration(durMin),
    coords:
      Array.isArray(leg.coords) && leg.coords.length >= 2
        ? leg.coords
        : interpolatePoints(
            { lat: leg.from_lat, lng: leg.from_lng },
            { lat: leg.to_lat, lng: leg.to_lng },
            mod === MODALITY_CLASS.WALK ? 8 : 16
          ),
  };
}

/** Enrich ROAD / WALK legs of a candidate with real OSRM routing geometries & times (non-blocking). */
async function enrichCandidateWithOsrm(candidate, finalDestLabel) {
  const enrichedLegs = [];
  for (let i = 0; i < candidate.legs.length; i++) {
    const leg = candidate.legs[i];
    if (
      (leg.modality_class === MODALITY_CLASS.ROAD || (leg.modality_class === MODALITY_CLASS.WALK && !leg.is_transfer)) &&
      leg.from_lat != null && leg.from_lng != null && leg.to_lat != null && leg.to_lng != null
    ) {
      const straightM = distanceM(leg.from_lat, leg.from_lng, leg.to_lat, leg.to_lng);
      if (straightM > 400) {
        try {
          const data = leg.modality_class === MODALITY_CLASS.WALK
            ? await getWalkDirections(leg.from_lat, leg.from_lng, leg.to_lat, leg.to_lng)
            : await getDirections(leg.from_lat, leg.from_lng, leg.to_lat, leg.to_lng);
          if (data?.geometry?.coordinates?.length >= 2) {
            const osrmCoords = data.geometry.coordinates.map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
            const osrmDistM = Math.round((parseFloat(data.distance_km) || 0) * 1000);
            const osrmDurSec = Math.max(60, Math.round((data.duration_min || 1) * 60));
            enrichedLegs.push({
              ...leg,
              baseline_distance_m: osrmDistM || leg.baseline_distance_m,
              baseline_duration_sec: osrmDurSec || leg.baseline_duration_sec,
              coords: osrmCoords,
            });
            continue;
          }
        } catch (_e) {
          // keep deterministic graph estimate cleanly
        }
      }
    }
    enrichedLegs.push(leg);
  }

  const decorated = enrichedLegs.map((l, idx) => decorateLegForFrontend(l, idx, enrichedLegs.length, finalDestLabel));
  const totalDurationSec = decorated.reduce((s, l) => s + (Number(l.baseline_duration_sec) || 0), 0);
  const totalDistanceM = decorated.reduce((s, l) => s + (Number(l.baseline_distance_m) || 0), 0);
  const totalDurationMin = Math.max(1, Math.round(totalDurationSec / 60));
  const totalDistanceKm = (totalDistanceM / 1000).toFixed(1);

  return {
    ...candidate,
    legs: decorated,
    total_duration_sec: totalDurationSec,
    total_distance_m: totalDistanceM,
    totalDurationMin,
    totalDistanceKm,
    totalTimeStr: formatDuration(totalDurationMin),
    summary_narration: buildNarrationFromLegs(decorated),
    combinedCoords: decorated.flatMap((l) => l.coords || []),
  };
}

/**
 * Generates strictly valid, ranked multi-modal candidate itineraries and top-N origin stations.
 * Outside Kolkata, enforces strict same-modality pairing (NEVER merges Metro + Rail).
 */
export async function buildMultiModalCandidates({
  originLat,
  originLng,
  destLat,
  destLng,
  destName = '',
  selectedOriginStationId = null,
  enrichOsrm = true,
}) {
  if (!originLat || !originLng || !destLat || !destLng) {
    throw new Error('Valid origin and destination coordinates are required.');
  }

  const finalDestLabel = destName?.split(',')?.[0]?.trim() || 'Destination';
  const nearbyOriginStations = await findNearbyOriginStations(originLat, originLng, 6, 4);

  // If no stations within 6 km, expand gently to 15 km
  const originChoices = nearbyOriginStations.length > 0
    ? nearbyOriginStations
    : await findNearbyOriginStations(originLat, originLng, 15, 3);

  const chosenOrigin = (selectedOriginStationId && originChoices.find((s) => s.station_id === selectedOriginStationId))
    || (selectedOriginStationId && STATION_BY_ID[selectedOriginStationId])
    || originChoices[0]
    || null;

  // 1. Verified Kolkata/Regional Network Graph candidates (hard-validated against cross-modality mixing)
  const graphCandidates = buildGraphCandidateItineraries({
    originLat,
    originLng,
    destLat,
    destLng,
    destName: finalDestLabel,
    selectedOriginStationId: chosenOrigin?.station_id || null,
    maxCandidates: 3,
  });

  if (graphCandidates.length > 0) {
    const finalized = [];
    for (let i = 0; i < graphCandidates.length; i++) {
      const cand = graphCandidates[i];
      if (!isStrictlyValidCandidate(cand.legs)) continue;
      finalized.push(
        enrichOsrm && i === 0
          ? await enrichCandidateWithOsrm(cand, finalDestLabel)
          : {
              ...cand,
              legs: cand.legs.map((l, idx) => decorateLegForFrontend(l, idx, cand.legs.length, finalDestLabel)),
              totalDurationMin: Math.max(1, Math.round(cand.total_duration_sec / 60)),
              totalDistanceKm: (cand.total_distance_m / 1000).toFixed(1),
              totalTimeStr: formatDuration(Math.max(1, Math.round(cand.total_duration_sec / 60))),
              summary_narration: buildNarrationFromLegs(
                cand.legs.map((l, idx) => decorateLegForFrontend(l, idx, cand.legs.length, finalDestLabel))
              ),
              combinedCoords: cand.legs.flatMap((l) => l.coords || []),
            }
      );
    }

    if (finalized.length > 0) {
      return {
        candidates: finalized,
        nearbyOriginStations: originChoices,
        selectedOriginStation: chosenOrigin,
      };
    }
  }

  // 2. Outside built-in graph: enforce STRICT SAME-MODALITY pairing (NEVER merge Metro + Rail!)
  const destCandidates = await findNearbyOriginStations(destLat, destLng, 15, 6);
  const matchingPair = (() => {
    const oPool = chosenOrigin ? [chosenOrigin, ...originChoices.filter((s) => s.station_id !== chosenOrigin.station_id)] : originChoices;
    for (const o of oPool) {
      const sameModDest = destCandidates.find(
        (d) =>
          d.modality_class === o.modality_class &&
          d.station_id !== o.station_id &&
          distanceM(o.lat, o.lng, d.lat, d.lng) >= 2500
      );
      if (sameModDest) return { originStation: o, destStation: sameModDest };
    }
    return null;
  })();

  if (!matchingPair) {
    throw new Error('No same-network rail or metro stations found for both origin and destination. Direct road route recommended.');
  }

  const { originStation, destStation } = matchingPair;
  const interStationDistM = distanceM(originStation.lat, originStation.lng, destStation.lat, destStation.lng);
  const distToOriginM = distanceM(originLat, originLng, originStation.lat, originStation.lng);
  const distStationToDestM = distanceM(destStation.lat, destStation.lng, destLat, destLng);

  const rawLegs = [];
  if (distToOriginM > 150) {
    rawLegs.push({
      modality_class: distToOriginM <= 800 ? MODALITY_CLASS.WALK : MODALITY_CLASS.ROAD,
      from_station_name: 'Current Location',
      to_station_id: originStation.station_id,
      to_station_name: originStation.name,
      from_lat: originLat,
      from_lng: originLng,
      to_lat: originStation.lat,
      to_lng: originStation.lng,
      targetLat: originStation.lat,
      targetLng: originStation.lng,
      targetName: originStation.name,
      baseline_distance_m: Math.round(distToOriginM * 1.25),
      baseline_duration_sec: Math.max(60, Math.round((distToOriginM * 1.25) / (distToOriginM <= 800 ? 1.25 : 7.5))),
    });
  }
  rawLegs.push({
    modality_class: originStation.modality_class,
    from_station_id: originStation.station_id,
    to_station_id: destStation.station_id,
    from_station_name: originStation.name,
    to_station_name: destStation.name,
    from_lat: originStation.lat,
    from_lng: originStation.lng,
    to_lat: destStation.lat,
    to_lng: destStation.lng,
    targetLat: destStation.lat,
    targetLng: destStation.lng,
    targetName: destStation.name,
    line_name: originStation.modality_class === MODALITY_CLASS.METRO ? 'Metro' : null,
    line_color: originStation.modality_class === MODALITY_CLASS.METRO ? '#4F46E5' : null,
    stops_count: Math.max(1, Math.round((interStationDistM / 1000) / 2.8)),
    baseline_distance_m: Math.round(interStationDistM * 1.2),
    baseline_duration_sec: Math.max(300, Math.round((interStationDistM * 1.2) / (originStation.modality_class === MODALITY_CLASS.METRO ? 9.5 : 15))),
  });
  if (distStationToDestM > 150) {
    rawLegs.push({
      modality_class: distStationToDestM <= 1200 ? MODALITY_CLASS.WALK : MODALITY_CLASS.ROAD,
      from_station_id: destStation.station_id,
      from_station_name: destStation.name,
      to_station_name: finalDestLabel,
      from_lat: destStation.lat,
      from_lng: destStation.lng,
      to_lat: destLat,
      to_lng: destLng,
      targetLat: destLat,
      targetLng: destLng,
      targetName: finalDestLabel,
      baseline_distance_m: Math.round(distStationToDestM * 1.25),
      baseline_duration_sec: Math.max(60, Math.round((distStationToDestM * 1.25) / (distStationToDestM <= 1200 ? 1.25 : 7.5))),
    });
  }

  const cand = {
    candidate_id: `ext:${originStation.station_id}:${destStation.station_id}`,
    label: `Direct ${originStation.modality_class === MODALITY_CLASS.METRO ? 'Metro' : 'Train'} via ${destStation.name}`,
    transfer_count: 0,
    legs: rawLegs,
  };
  const enriched = enrichOsrm ? await enrichCandidateWithOsrm(cand, finalDestLabel) : await enrichCandidateWithOsrm(cand, finalDestLabel);

  return {
    candidates: [enriched],
    nearbyOriginStations: originChoices,
    selectedOriginStation: originStation,
  };
}

export async function buildTrainRoute(currentLat, currentLng, destLat, destLng, destName = '', options = {}) {
  const { candidates, nearbyOriginStations, selectedOriginStation } = await buildMultiModalCandidates({
    originLat: currentLat,
    originLng: currentLng,
    destLat,
    destLng,
    destName,
    selectedOriginStationId: options.selectedOriginStationId || null,
    enrichOsrm: options.enrichOsrm !== false,
  });

  const activeCandidate = (options.candidateId && candidates.find((c) => c.candidate_id === options.candidateId)) || candidates[0];
  const transitLegs = activeCandidate.legs.filter((l) =>
    [MODALITY_CLASS.METRO, MODALITY_CLASS.SUBURBAN_RAIL, MODALITY_CLASS.MAINLINE_RAIL, MODALITY_CLASS.RRTS].includes(l.modality_class)
  );
  const firstTransit = transitLegs[0];
  const lastTransit = transitLegs[transitLegs.length - 1];

  const originStation = firstTransit
    ? {
        station_id: firstTransit.from_station_id,
        name: firstTransit.from_station_name,
        lat: firstTransit.from_lat ?? firstTransit.coords?.[0]?.latitude ?? currentLat,
        lng: firstTransit.from_lng ?? firstTransit.coords?.[0]?.longitude ?? currentLng,
        modality_class: firstTransit.modality_class,
      }
    : selectedOriginStation;

  const destStation = lastTransit
    ? {
        station_id: lastTransit.to_station_id,
        name: lastTransit.to_station_name,
        lat: lastTransit.to_lat ?? lastTransit.coords?.[lastTransit.coords.length - 1]?.latitude ?? destLat,
        lng: lastTransit.to_lng ?? lastTransit.coords?.[lastTransit.coords.length - 1]?.longitude ?? destLng,
        modality_class: lastTransit.modality_class,
      }
    : null;

  return {
    mode: 'train_road',
    originStation,
    destStation,
    selectedOriginStation,
    nearbyOriginStations,
    candidates,
    selectedCandidateId: activeCandidate.candidate_id,
    legs: activeCandidate.legs,
    totalDurationMin: activeCandidate.totalDurationMin,
    totalDistanceKm: activeCandidate.totalDistanceKm,
    totalTimeStr: activeCandidate.totalTimeStr,
    summary_narration: activeCandidate.summary_narration,
    combinedCoords: activeCandidate.combinedCoords,
  };
}
