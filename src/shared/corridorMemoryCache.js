/**
 * YatraAlert v2.0 — Persistent H3 Corridor Memory Cache ("From Where to Where")
 *
 * Caches verified multi-leg route skeletons keyed by:
 *   <origin_h3>-><dest_h3>:<travel_mode>:<h3_resolution>
 *
 * Tiered storage hierarchy:
 *   L1: Bounded in-memory LRU/TTL Map (zero external dependency fallback)
 *   L2: Optional Redis client (get/setEx/del compatible)
 *   L3: Optional PostgreSQL/Supabase client (corridor_memory_cache table + RPC)
 *
 * Spatial indexing:
 *   Uses real h3-js `latLngToCell` when registered via registerH3Encoder(),
 *   otherwise falls back to a deterministic flat-top hexagonal axial grid cell
 *   ID with matching H3 edge-length scale (~174 m edge at resolution 9).
 */

import { distanceM } from '../utils/haversine.js';
import {
  ALL_MODALITIES,
  assertModality,
  validateModalitySequence,
} from './transitTaxonomy.js';

const H3_EDGE_METERS = Object.freeze({
  6: 3229,
  7: 1221,
  8: 461,
  9: 174,
  10: 66,
  11: 25,
});

let externalH3Encoder = null;

/**
 * Optionally plug in `h3-js`'s `latLngToCell` once installed.
 */
export function registerH3Encoder(fn) {
  externalH3Encoder = typeof fn === 'function' ? fn : null;
}

/**
 * Deterministic flat-top hexagonal axial-coordinate cell ID (zero-dependency
 * H3-scale grid fallback when h3-js is not installed).
 */
export function latLngToH3Cell(lat, lng, resolution = 9) {
  if (typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
    throw new TypeError(`Invalid coordinates for H3 cell: (${lat}, ${lng})`);
  }

  if (externalH3Encoder) {
    return String(externalH3Encoder(lat, lng, resolution));
  }

  const edgeM = H3_EDGE_METERS[resolution] || H3_EDGE_METERS[9];
  const earthR = 6371000;
  const x = (lng * Math.PI) / 180 * earthR * Math.cos(22.5 * (Math.PI / 180));
  const y = (lat * Math.PI) / 180 * earthR;

  // Flat-top axial hex projection
  const qf = ((2 / 3) * x) / edgeM;
  const rf = ((-1 / 3) * x + (Math.sqrt(3) / 3) * y) / edgeM;
  const sf = -qf - rf;

  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);

  const qDiff = Math.abs(q - qf);
  const rDiff = Math.abs(r - rf);
  const sDiff = Math.abs(s - sf);

  if (qDiff > rDiff && qDiff > sDiff) q = -r - s;
  else if (rDiff > sDiff) r = -q - s;

  return `hex_r${resolution}_${q}_${r}`;
}

export function buildCorridorKey(originLat, originLng, destLat, destLng, travelMode = 'multimodal', h3Resolution = 9) {
  const originH3 = latLngToH3Cell(originLat, originLng, h3Resolution);
  const destH3 = latLngToH3Cell(destLat, destLng, h3Resolution);
  const mode = String(travelMode || 'multimodal').toLowerCase();
  return {
    origin_h3: originH3,
    dest_h3: destH3,
    travel_mode: mode,
    h3_resolution: h3Resolution,
    corridor_key: `${originH3}->${destH3}:${mode}:${h3Resolution}`,
  };
}

/**
 * Pure spatial nearest-stop query mirroring PostGIS `find_nearest_transit_stops`.
 * Strictly filters by modality_class and NEVER merges co-located hubs.
 */
export function findNearestTypedStops(
  stationNodes = [],
  lat,
  lng,
  {
    modalities = ALL_MODALITIES,
    radiusM = 2000,
    limit = 10,
    requireVerified = true,
  } = {}
) {
  if (!Array.isArray(stationNodes)) return [];
  const allowedSet = new Set(modalities.map((m) => assertModality(m)));

  return stationNodes
    .filter((node) => {
      if (!node || !allowedSet.has(node.modality_class)) return false;
      if (requireVerified && node.is_verified === false) return false;
      return true;
    })
    .map((node) => {
      const dist = distanceM(lat, lng, node.latitude, node.longitude);
      return { ...node, distance_meters: Math.round(dist) };
    })
    .filter((node) => node.distance_meters <= radiusM)
    .sort((a, b) => a.distance_meters - b.distance_meters)
    .slice(0, Math.max(1, limit));
}

export function createCorridorMemoryCache({
  postgresClient = null,
  redisClient = null,
  gtfsVersion = 'v2-initial',
  defaultTtlSec = 7 * 24 * 3600, // 7 days default GTFS TTL
  h3Resolution = 9,
  maxMemoryEntries = 1000,
} = {}) {
  const memoryStore = new Map();

  const evictIfNeeded = () => {
    while (memoryStore.size >= maxMemoryEntries) {
      const oldestKey = memoryStore.keys().next().value;
      memoryStore.delete(oldestKey);
    }
  };

  const isFresh = (entry, requiredVersion) => {
    if (!entry) return false;
    const expiresMs = Date.parse(entry.expires_at);
    if (Number.isNaN(expiresMs) || expiresMs <= Date.now()) return false;
    if (requiredVersion && entry.gtfs_version !== requiredVersion) return false;
    return true;
  };

  const setMemory = (entry) => {
    if (memoryStore.has(entry.corridor_key)) {
      memoryStore.delete(entry.corridor_key);
    } else {
      evictIfNeeded();
    }
    memoryStore.set(entry.corridor_key, entry);
  };

  async function lookup({
    originLat,
    originLng,
    destLat,
    destLng,
    travelMode = 'multimodal',
    gtfsVersion: expectedVersion = gtfsVersion,
  }) {
    const keyInfo = buildCorridorKey(originLat, originLng, destLat, destLng, travelMode, h3Resolution);
    const { corridor_key, origin_h3, dest_h3, travel_mode } = keyInfo;

    // L1: In-memory cache
    const mem = memoryStore.get(corridor_key);
    if (isFresh(mem, expectedVersion)) {
      mem.hit_count = (mem.hit_count || 0) + 1;
      mem.last_hit_at = new Date().toISOString();
      setMemory(mem); // refresh LRU position
      return { hit: true, source: 'memory', entry: mem };
    }
    if (mem && !isFresh(mem, null)) {
      // Only evict if actually TTL-expired (don't drop valid entries on version-mismatch queries)
      memoryStore.delete(corridor_key);
    }

    // L2: Optional Redis cache
    if (redisClient && typeof redisClient.get === 'function') {
      try {
        const raw = await redisClient.get(`corridor:${corridor_key}`);
        if (raw) {
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (isFresh(parsed, expectedVersion)) {
            parsed.hit_count = (parsed.hit_count || 0) + 1;
            setMemory(parsed);
            return { hit: true, source: 'redis', entry: parsed };
          }
        }
      } catch (err) {
        console.warn('Redis corridor cache read skipped:', err.message);
      }
    }

    // L3: Optional PostgreSQL / Supabase corridor_memory_cache RPC
    if (postgresClient && typeof postgresClient.rpc === 'function') {
      try {
        const { data, error } = await postgresClient.rpc('lookup_corridor_memory', {
          p_origin_h3: origin_h3,
          p_dest_h3: dest_h3,
          p_travel_mode: travel_mode,
          p_gtfs_version: expectedVersion,
          p_h3_resolution: h3Resolution,
        });
        const row = Array.isArray(data) ? data[0] : data;
        if (!error && isFresh(row, expectedVersion)) {
          setMemory(row);
          if (redisClient && typeof redisClient.setEx === 'function') {
            const remSec = Math.max(60, Math.round((Date.parse(row.expires_at) - Date.now()) / 1000));
            redisClient.setEx(`corridor:${corridor_key}`, remSec, JSON.stringify(row)).catch(() => {});
          }
          return { hit: true, source: 'postgres', entry: row };
        }
      } catch (err) {
        console.warn('Postgres corridor cache read skipped:', err.message);
      }
    }

    return { hit: false, source: null, keyInfo, entry: null };
  }

  async function store({
    originLat,
    originLng,
    destLat,
    destLng,
    travelMode = 'multimodal',
    legsSkeleton,
    gtfsVersion: versionTag = gtfsVersion,
    ttlSec = defaultTtlSec,
  }) {
    const validation = validateModalitySequence(legsSkeleton);
    if (!validation.valid) {
      throw new Error(`Refusing to cache invalid corridor skeleton: ${validation.error}`);
    }

    const keyInfo = buildCorridorKey(originLat, originLng, destLat, destLng, travelMode, h3Resolution);
    const totalDuration = legsSkeleton.reduce((sum, l) => sum + (Number(l.baseline_duration_sec) || 0), 0);
    const totalDistance = legsSkeleton.reduce((sum, l) => sum + (Number(l.baseline_distance_m) || 0), 0);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + ttlSec * 1000).toISOString();

    const record = {
      corridor_key: keyInfo.corridor_key,
      origin_h3: keyInfo.origin_h3,
      dest_h3: keyInfo.dest_h3,
      h3_resolution: keyInfo.h3_resolution,
      travel_mode: keyInfo.travel_mode,
      legs_skeleton: legsSkeleton,
      total_baseline_duration_sec: Math.round(totalDuration),
      total_baseline_distance_m: Math.round(totalDistance),
      gtfs_version: versionTag,
      hit_count: 0,
      last_hit_at: null,
      created_at: nowIso,
      updated_at: nowIso,
      expires_at: expiresIso,
    };

    // L1: Memory
    setMemory(record);

    // L2: Optional Redis
    if (redisClient && typeof redisClient.setEx === 'function') {
      try {
        await redisClient.setEx(`corridor:${record.corridor_key}`, ttlSec, JSON.stringify(record));
      } catch (err) {
        console.warn('Redis corridor cache write skipped:', err.message);
      }
    }

    // L3: Optional Postgres
    if (postgresClient && typeof postgresClient.from === 'function') {
      try {
        const { error } = await postgresClient
          .from('corridor_memory_cache')
          .upsert([record], { onConflict: 'corridor_key' });
        if (error) {
          console.warn('Postgres corridor cache write warning:', error.message);
        }
      } catch (err) {
        console.warn('Postgres corridor cache write skipped:', err.message);
      }
    }

    return record;
  }

  /**
   * Cache-aside helper: returns verified cached leg skeleton immediately on hit,
   * otherwise invokes `computeFn()` once and persists the verified skeleton.
   */
  async function getOrCompute(params, computeFn) {
    const cached = await lookup(params);
    if (cached.hit) {
      return { ...cached, computed: false };
    }
    const legsSkeleton = await computeFn(cached.keyInfo);
    const saved = await store({ ...params, legsSkeleton });
    return { hit: false, source: 'computed', entry: saved, computed: true };
  }

  async function invalidateGtfsVersion(staleVersion) {
    let removed = 0;
    for (const [key, entry] of memoryStore.entries()) {
      if (entry.gtfs_version === staleVersion) {
        memoryStore.delete(key);
        removed++;
      }
    }
    return { removed };
  }

  return {
    lookup,
    store,
    getOrCompute,
    invalidateGtfsVersion,
    size: () => memoryStore.size,
  };
}
