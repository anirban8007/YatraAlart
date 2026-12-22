/**
 * YatraAlert v2.0 — Strict Transit Modality Taxonomy
 *
 * Immutable classification layer separating Road, Metro, Suburban Rail,
 * Mainline Rail, RRTS, Bus, and Walking nodes/edges.
 *
 * Hard modeling invariant:
 *   Co-located hubs of different modalities (e.g. Sealdah Rail vs Sealdah Metro,
 *   Howrah Junction vs Howrah Maidan Metro) MUST remain separate station nodes
 *   with distinct modality-scoped IDs, connected ONLY by an explicit WALK edge.
 */

import { distanceM } from '../utils/haversine.js';

export const MODALITY_CLASS = Object.freeze({
  ROAD: 'ROAD',
  METRO: 'METRO',
  SUBURBAN_RAIL: 'SUBURBAN_RAIL',
  MAINLINE_RAIL: 'MAINLINE_RAIL',
  RRTS: 'RRTS',
  BUS: 'BUS',
  WALK: 'WALK',
});

export const ALL_MODALITIES = Object.freeze(Object.values(MODALITY_CLASS));

export const TRANSIT_STATION_MODALITIES = Object.freeze([
  MODALITY_CLASS.METRO,
  MODALITY_CLASS.SUBURBAN_RAIL,
  MODALITY_CLASS.MAINLINE_RAIL,
  MODALITY_CLASS.RRTS,
  MODALITY_CLASS.BUS,
]);

export const GTFS_ROUTE_TYPE_MAP = Object.freeze({
  1: MODALITY_CLASS.METRO, // Subway / Metro
  2: MODALITY_CLASS.MAINLINE_RAIL, // Rail (overridden to SUBURBAN_RAIL/RRTS when context indicates)
  3: MODALITY_CLASS.BUS, // Bus
  100: MODALITY_CLASS.MAINLINE_RAIL, // Railway Service
  101: MODALITY_CLASS.MAINLINE_RAIL, // High Speed Rail
  102: MODALITY_CLASS.MAINLINE_RAIL, // Long Distance Trains
  103: MODALITY_CLASS.MAINLINE_RAIL, // Inter Regional Rail
  106: MODALITY_CLASS.MAINLINE_RAIL, // Regional Rail
  109: MODALITY_CLASS.SUBURBAN_RAIL, // Suburban Railway (EMU / Local)
  400: MODALITY_CLASS.METRO, // Urban Railway Service
  401: MODALITY_CLASS.METRO, // Metro Service
  402: MODALITY_CLASS.METRO, // Underground Service
  405: MODALITY_CLASS.METRO, // Monorail (urban rapid transit)
  700: MODALITY_CLASS.BUS, // Bus Service
  701: MODALITY_CLASS.BUS, // Regional Bus
  702: MODALITY_CLASS.BUS, // Express Bus
  704: MODALITY_CLASS.BUS, // Local Bus
});

const SUBURBAN_HINT_RE = /\b(suburban|emu|local|mrts|mmts|memu|circular rail|commuter)\b/i;
const RRTS_HINT_RE = /\b(rrts|ncrtc|namo\s*bharat|rapid\s*rail|rapidx)\b/i;
const METRO_HINT_RE = /\b(metro|subway|underground|kmrc|dmrc|bmrcl|cmrl|hmrl|mmrc)\b/i;

export function isValidModality(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MODALITY_CLASS, value);
}

export function assertModality(value, label = 'modality_class') {
  if (!isValidModality(value)) {
    throw new TypeError(
      `Invalid ${label}: "${String(value)}". Expected one of ${ALL_MODALITIES.join(', ')}.`
    );
  }
  return value;
}

/**
 * Maps a GTFS route_type (standard or extended HVT) to a strict modality_class.
 * Supports agency/route name hints to distinguish RRTS and SUBURBAN_RAIL from MAINLINE_RAIL.
 */
export function classifyGtfsRouteType(routeType, context = {}) {
  const numeric = Number(routeType);
  const textHint = [
    context.agencyName,
    context.routeShortName,
    context.routeLongName,
    context.routeDesc,
    context.stopName,
  ]
    .filter(Boolean)
    .join(' ');

  if (Number.isNaN(numeric)) {
    if (RRTS_HINT_RE.test(textHint)) return MODALITY_CLASS.RRTS;
    if (METRO_HINT_RE.test(textHint)) return MODALITY_CLASS.METRO;
    if (SUBURBAN_HINT_RE.test(textHint)) return MODALITY_CLASS.SUBURBAN_RAIL;
    return null;
  }

  // RRTS / Namo Bharat feeds often publish under route_type 2, 100, 106, or 109
  if ([2, 100, 103, 106, 109, 400].includes(numeric) && RRTS_HINT_RE.test(textHint)) {
    return MODALITY_CLASS.RRTS;
  }

  if (numeric === 1 || (numeric >= 400 && numeric <= 405)) {
    return MODALITY_CLASS.METRO;
  }

  if (numeric === 109) {
    return MODALITY_CLASS.SUBURBAN_RAIL;
  }

  if (numeric === 2 || numeric === 100 || numeric === 101 || numeric === 102 || numeric === 103 || numeric === 106) {
    if (METRO_HINT_RE.test(textHint)) return MODALITY_CLASS.METRO;
    if (SUBURBAN_HINT_RE.test(textHint)) return MODALITY_CLASS.SUBURBAN_RAIL;
    return MODALITY_CLASS.MAINLINE_RAIL;
  }

  if (numeric === 3 || (numeric >= 700 && numeric <= 799)) {
    return MODALITY_CLASS.BUS;
  }

  return GTFS_ROUTE_TYPE_MAP[numeric] || null;
}

/**
 * Maps OpenStreetMap / Bharatlas tags to a strict modality_class plus entrance metadata.
 * Strict separation:
 *   station=subway | railway=subway | railway=subway_entrance -> METRO
 *   railway=rail | (railway=station|halt without subway tag) -> MAINLINE_RAIL / SUBURBAN_RAIL
 */
export function classifyOsmTags(tags = {}) {
  const station = String(tags.station || '').toLowerCase();
  const railway = String(tags.railway || '').toLowerCase();
  const subway = String(tags.subway || '').toLowerCase();
  const network = String(tags.network || '').toLowerCase();
  const operator = String(tags.operator || '').toLowerCase();
  const name = String(tags.name || '');
  const highway = String(tags.highway || '').toLowerCase();
  const amenity = String(tags.amenity || '').toLowerCase();
  const publicTransport = String(tags.public_transport || '').toLowerCase();
  const bus = String(tags.bus || '').toLowerCase();
  const combinedText = `${network} ${operator} ${name}`;

  // 1. Explicit METRO / Subway tags always take strict precedence over generic railway=station
  if (
    station === 'subway' ||
    railway === 'subway' ||
    railway === 'subway_entrance' ||
    subway === 'yes' ||
    (railway === 'station' && (station === 'metro' || METRO_HINT_RE.test(network)))
  ) {
    return {
      modality_class: MODALITY_CLASS.METRO,
      isEntrance: railway === 'subway_entrance',
      isStation: railway !== 'subway_entrance',
    };
  }

  // 2. RRTS (Namo Bharat / NCRTC Rapid Rail)
  if (
    (railway === 'station' || railway === 'rail' || railway === 'light_rail' || railway === 'halt') &&
    RRTS_HINT_RE.test(combinedText)
  ) {
    return {
      modality_class: MODALITY_CLASS.RRTS,
      isEntrance: false,
      isStation: railway !== 'rail',
    };
  }

  // 3. Suburban / Mainline Rail
  if (
    railway === 'rail' ||
    railway === 'station' ||
    railway === 'halt' ||
    station === 'rail' ||
    station === 'train'
  ) {
    const isSuburban =
      railway === 'halt' ||
      station === 'suburban' ||
      SUBURBAN_HINT_RE.test(combinedText) ||
      String(tags.service || '').toLowerCase() === 'suburban';

    return {
      modality_class: isSuburban ? MODALITY_CLASS.SUBURBAN_RAIL : MODALITY_CLASS.MAINLINE_RAIL,
      isEntrance: false,
      isStation: railway !== 'rail',
    };
  }

  // 4. Bus stops & terminals
  if (
    highway === 'bus_stop' ||
    amenity === 'bus_station' ||
    (publicTransport === 'platform' && bus === 'yes') ||
    (publicTransport === 'station' && bus === 'yes')
  ) {
    return {
      modality_class: MODALITY_CLASS.BUS,
      isEntrance: false,
      isStation: true,
    };
  }

  // 5. Pedestrian / walking pathways
  if (['footway', 'pedestrian', 'path', 'steps', 'corridor'].includes(highway)) {
    return {
      modality_class: MODALITY_CLASS.WALK,
      isEntrance: false,
      isStation: false,
    };
  }

  return null;
}

/**
 * Generates a collision-proof, modality-scoped station node ID.
 * Guarantees that co-located Metro and Rail stations sharing a hub name
 * or even the same upstream ID are ALWAYS stored as separate nodes.
 */
export function makeStationNodeId(source, rawId, modalityClass) {
  const safeModality = assertModality(modalityClass).toLowerCase();
  const safeSource = String(source || 'unknown').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const safeId = String(rawId || '').trim().replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!safeId) {
    throw new Error('rawId is required to generate a station node ID.');
  }
  return `${safeModality}:${safeSource}:${safeId}`;
}

/**
 * Hard rule: Never merge two station nodes with different modality_class values.
 */
export function validateCoLocatedNodes(nodeA, nodeB) {
  assertModality(nodeA?.modality_class, 'nodeA.modality_class');
  assertModality(nodeB?.modality_class, 'nodeB.modality_class');

  if (nodeA.modality_class !== nodeB.modality_class) {
    return {
      canMerge: false,
      requiresWalkTransfer: true,
      reason: `Co-located nodes have distinct modalities (${nodeA.modality_class} vs ${nodeB.modality_class}) and must stay separate, linked only by an explicit WALK transfer edge.`,
    };
  }

  return {
    canMerge: nodeA.station_id === nodeB.station_id,
    requiresWalkTransfer: false,
    reason: nodeA.station_id === nodeB.station_id ? 'Identical node.' : 'Same modality, distinct station IDs.',
  };
}

/**
 * Constructs an explicit WALK transfer edge between two distinct station nodes.
 * Uses measured pathway/transfer data when provided, otherwise derives realistic
 * pedestrian distance (1.25x straight-line curvature) at 1.25 m/s (~4.5 km/h).
 */
export function buildWalkTransferEdge(fromNode, toNode, overrides = {}) {
  if (!fromNode?.station_id || !toNode?.station_id) {
    throw new Error('Both fromNode.station_id and toNode.station_id are required.');
  }
  if (fromNode.station_id === toNode.station_id) {
    throw new Error('Cannot create a self-transfer edge on the same station node.');
  }

  assertModality(fromNode.modality_class, 'fromNode.modality_class');
  assertModality(toNode.modality_class, 'toNode.modality_class');

  const rawStraightM = distanceM(
    fromNode.latitude,
    fromNode.longitude,
    toNode.latitude,
    toNode.longitude
  );

  const walkDistanceM = overrides.walk_distance_m != null
    ? Math.max(0, Math.round(Number(overrides.walk_distance_m)))
    : Math.max(15, Math.round(rawStraightM * 1.25));

  const walkSpeedMps = 1.25; // 4.5 km/h realistic urban station walking pace
  const walkDurationSec = overrides.walk_duration_sec != null
    ? Math.max(0, Math.round(Number(overrides.walk_duration_sec)))
    : Math.max(60, Math.round(walkDistanceM / walkSpeedMps));

  return Object.freeze({
    from_station_id: fromNode.station_id,
    to_station_id: toNode.station_id,
    from_modality: fromNode.modality_class,
    to_modality: toNode.modality_class,
    transfer_modality: MODALITY_CLASS.WALK,
    walk_distance_m: walkDistanceM,
    walk_duration_sec: walkDurationSec,
    from_gate_id: overrides.from_gate_id || null,
    to_gate_id: overrides.to_gate_id || null,
    transfer_type: overrides.transfer_type ?? 2, // GTFS minimum transfer time required
    is_bidirectional: overrides.is_bidirectional !== false,
    source: overrides.source || 'computed_walk_edge',
  });
}

/**
 * Ensures any leg transition between two distinct transit modalities
 * (e.g., MAINLINE_RAIL -> METRO) goes through an explicit WALK edge.
 */
export function validateModalitySequence(legs = []) {
  if (!Array.isArray(legs) || legs.length === 0) {
    return { valid: false, error: 'Legs skeleton must be a non-empty array.' };
  }

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (!isValidModality(leg?.modality_class)) {
      return { valid: false, error: `Leg ${i} has invalid modality_class: "${leg?.modality_class}".` };
    }
    if (i > 0) {
      const prev = legs[i - 1];
      const bothTransit =
        prev.modality_class !== MODALITY_CLASS.WALK &&
        prev.modality_class !== MODALITY_CLASS.ROAD &&
        leg.modality_class !== MODALITY_CLASS.WALK &&
        leg.modality_class !== MODALITY_CLASS.ROAD;
      if (bothTransit && prev.modality_class !== leg.modality_class) {
        return {
          valid: false,
          error: `Missing explicit WALK transfer edge between ${prev.modality_class} (leg ${i - 1}) and ${leg.modality_class} (leg ${i}).`,
        };
      }
    }
  }

  return { valid: true, error: null };
}
