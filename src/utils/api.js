import { createClient } from '@supabase/supabase-js';
import { storageService } from '../platform/platformAdapter';
import { recordTelemetry } from '../shared/telemetry.js';
import { classifyStationModality } from '../shared/transitGraph.js';

// Read backend configuration from Vite environment variables.
// Never embed a Supabase service_role JWT in frontend code — always use the public anon key.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://yiuyqrmnvifjlqwbylrb.supabase.co';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

const safeStorage = storageService.getLocalStorageRef();

// Use a placeholder anon key only when unconfigured so the UI boots cleanly
// and surfaces an actionable error on database calls instead of crashing at import time.
export const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY || 'missing-supabase-anon-key',
  {
    auth: {
      storage: safeStorage,
      autoRefreshToken: Boolean(safeStorage),
      persistSession: Boolean(safeStorage),
      detectSessionInUrl: Boolean(safeStorage),
    },
  }
);

function assertSupabaseConfigured() {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase is not configured. Set VITE_SUPABASE_ANON_KEY (public anon key) in your deployment environment variables.'
    );
  }
}

const OLA_API_KEY = import.meta.env.VITE_OLA_API_KEY || '';
const OSRM_BASE_URL = (import.meta.env.VITE_OSRM_BASE_URL || 'https://router.project-osrm.org').replace(/\/$/, '');
const VALHALLA_BASE_URL = (import.meta.env.VITE_VALHALLA_BASE_URL || '').replace(/\/$/, '');

function decodePolyline(encoded) {
  const points = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = (result & 1) ? ~(result >> 1) : (result >> 1);
    lng += dlng;

    points.push([lng / 1e5, lat / 1e5]);
  }
  return points;
}

function parseOlaDirections(data) {
  if (!data?.routes || data.routes.length === 0) return null;
  const route = data.routes[0];
  const leg = route.legs?.[0] || route;
  const distance_meters = leg.distance || route.distance || 0;
  const duration_seconds = leg.duration || route.duration || 0;

  const distance_km = (distance_meters / 1000).toFixed(1);
  const duration_min = Math.round(duration_seconds / 60);
  const time_str = duration_min >= 60
    ? `${Math.floor(duration_min / 60)}h ${duration_min % 60}min`
    : `${duration_min} min`;

  let geometry = route.geometry;
  if (!geometry && route.overview_polyline) {
    const coords = typeof route.overview_polyline === 'string'
      ? decodePolyline(route.overview_polyline)
      : route.overview_polyline;
    geometry = { type: 'LineString', coordinates: coords };
  } else if (typeof geometry === 'string') {
    const coords = decodePolyline(geometry);
    geometry = { type: 'LineString', coordinates: coords };
  }

  return {
    distance_km,
    time_str,
    duration_min,
    geometry,
    source: 'olamaps',
  };
}

function formatTimeStr(durationMin) {
  return durationMin >= 60
    ? `${Math.floor(durationMin / 60)}h ${durationMin % 60}min`
    : `${durationMin} min`;
}

/**
 * Cost-optimized Hybrid Road/Walk Routing Priority:
 *   1. Self-hosted / configured Valhalla (if VITE_VALHALLA_BASE_URL is set)
 *   2. Open / self-hosted OSRM (default: https://router.project-osrm.org)
 *   3. Optional Ola Maps fallback (VITE_OLA_API_KEY — Indian data residency)
 */
export async function getDirections(origLat, origLng, destLat, destLng, mode = 'driving') {
  const isWalk = mode === 'walking' || mode === 'foot' || mode === 'pedestrian';

  // 1. Optional Valhalla primary (when configured)
  if (VALHALLA_BASE_URL) {
    try {
      const costing = isWalk ? 'pedestrian' : 'auto';
      const valUrl = `${VALHALLA_BASE_URL}/route`;
      const res = await fetch(valUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          locations: [
            { lat: origLat, lon: origLng },
            { lat: destLat, lon: destLng },
          ],
          costing,
          directions_options: { units: 'kilometers' },
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const summary = data?.trip?.summary;
        const shape = data?.trip?.legs?.[0]?.shape;
        if (summary && shape) {
          // Valhalla encodes polyline with precision 1e6
          const coords = [];
          let index = 0;
          let lat = 0;
          let lng = 0;
          while (index < shape.length) {
            let b; let shift = 0; let result = 0;
            do { b = shape.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
            lat += (result & 1) ? ~(result >> 1) : (result >> 1);
            shift = 0; result = 0;
            do { b = shape.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
            lng += (result & 1) ? ~(result >> 1) : (result >> 1);
            coords.push([lng / 1e6, lat / 1e6]);
          }
          const distance_km = Number(summary.length || 0).toFixed(1);
          const duration_min = Math.round((summary.time || 0) / 60);
          recordTelemetry('open_routing_success', { provider: 'valhalla', mode });
          return {
            distance_km,
            time_str: formatTimeStr(duration_min),
            duration_min,
            geometry: { type: 'LineString', coordinates: coords },
            source: 'valhalla',
          };
        }
      }
    } catch (e) {
      console.warn('Valhalla routing failed, trying OSRM:', e);
    }
  }

  // 2. Primary Open-Source Engine: OSRM (self-hosted or public open instance)
  try {
    const profile = isWalk ? 'foot' : 'driving';
    const osrmUrl = `${OSRM_BASE_URL}/route/v1/${profile}/${origLng},${origLat};${destLng},${destLat}?overview=full&geometries=geojson`;
    const res = await fetch(osrmUrl);
    if (res.ok) {
      const data = await res.json();
      if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const distance_km = (route.distance / 1000).toFixed(1);
        const duration_min = Math.round(route.duration / 60);
        recordTelemetry('open_routing_success', { provider: 'osrm', mode: profile });

        return {
          distance_km,
          time_str: formatTimeStr(duration_min),
          duration_min,
          geometry: route.geometry,
          source: 'osrm',
        };
      }
    }
  } catch (e) {
    console.warn('OSRM primary routing failed, trying optional Ola fallback:', e);
  }

  // 3. Optional Secondary Fallback: Ola Maps (Indian data residency when key configured)
  if (OLA_API_KEY) {
    try {
      const olaUrl = `https://api.olamaps.io/routing/v1/directions?origin=${origLat},${origLng}&destination=${destLat},${destLng}&api_key=${OLA_API_KEY}`;
      const res = await fetch(olaUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      if (res.ok) {
        const parsed = parseOlaDirections(await res.json());
        if (parsed) {
          recordTelemetry('external_api_fallback', { provider: 'olamaps_directions', mode });
          return parsed;
        }
      } else {
        const getRes = await fetch(olaUrl);
        if (getRes.ok) {
          const parsed = parseOlaDirections(await getRes.json());
          if (parsed) {
            recordTelemetry('external_api_fallback', { provider: 'olamaps_directions', mode });
            return parsed;
          }
        }
      }
    } catch (e) {
      console.warn('Optional Ola Maps directions fallback failed:', e);
    }
  }

  throw new Error('Could not fetch route from OSRM/Valhalla or Ola Maps fallback.');
}

export async function getWalkDirections(origLat, origLng, destLat, destLng) {
  return getDirections(origLat, origLng, destLat, destLng, 'walking');
}

export async function sendSos(lat, lng, travelerId) {
  assertSupabaseConfigured();

  let lastError = null;

  // 1. Direct insert to sos_alerts table (fast, reliable, triggers Supabase Realtime)
  try {
    const { data, error } = await supabase
      .from('sos_alerts')
      .insert([
        {
          traveler_id: travelerId,
          latitude: lat,
          longitude: lng,
          status: 'active',
        },
      ])
      .select();

    if (!error && data && data.length > 0) {
      return data[0];
    }
    if (error) {
      lastError = error.message;
      console.warn('Direct sos_alerts insert error:', error.message);
    }
  } catch (err) {
    lastError = err.message || String(err);
    console.warn('Direct sos_alerts insert exception:', err);
  }

  // 2. Fallback to Edge function
  try {
    const { data, error } = await supabase.functions.invoke('sos-dispatch', {
      body: { latitude: lat, longitude: lng, traveler_id: travelerId },
    });
    if (!error && data) return data;
    if (error) {
      lastError = error.message;
      console.warn('Edge function sos-dispatch returned error:', error.message);
    }
  } catch (err) {
    lastError = err.message || lastError || String(err);
    console.warn('Edge function sos-dispatch invocation failed:', err);
  }

  // Never falsely report success when both dispatch paths failed
  throw new Error(lastError || 'Failed to dispatch SOS alert to Supabase.');
}

// ── Direct Database Calls (Railway Detection) ──────────────────────

export async function checkRailways(lat, lng, radiusMeters = 400) {
  if (!isSupabaseConfigured) {
    return { found: false, tracks: [], stations: [], closest: null };
  }

  // 1. Primary RPC that exists in the Supabase migration: check_railway_proximity
  try {
    const { data, error } = await supabase.rpc('check_railway_proximity', {
      user_lat: lat,
      user_lng: lng,
      radius_meters: radiusMeters,
    });

    if (!error && Array.isArray(data)) {
      const normalized = data.map((row) => ({
        id: row.feature_id ?? row.id,
        name: row.feature_name ?? row.name ?? 'Railway Feature',
        geometry_type:
          row.geometry_type ||
          (String(row.feature_type || '').toLowerCase().includes('station') ? 'Point' : 'LineString'),
        distance: row.distance_meters ?? row.distance ?? 0,
        lat: row.lat ?? null,
        lng: row.lng ?? null,
      }));

      const tracks = normalized.filter((r) => r.geometry_type === 'LineString');
      const stations = normalized.filter((r) => r.geometry_type === 'Point');
      const closest = normalized.length > 0
        ? normalized.reduce((prev, curr) => (prev.distance < curr.distance ? prev : curr))
        : null;

      return {
        found: normalized.length > 0,
        total: normalized.length,
        tracks: tracks.slice(0, 5),
        stations: stations.slice(0, 5),
        closest,
      };
    }
  } catch (e) {
    console.warn('check_railway_proximity RPC warning:', e);
  }

  // 2. Fallback RPC for deployments that created find_nearby_railways
  try {
    const { data, error } = await supabase.rpc('find_nearby_railways', {
      user_lat: lat,
      user_lng: lng,
      radius_m: radiusMeters,
    });

    if (!error && Array.isArray(data)) {
      const tracks = data.filter((r) => r.geometry_type === 'LineString');
      const stations = data.filter((r) => r.geometry_type === 'Point');

      return {
        found: data.length > 0,
        total: data.length,
        tracks: tracks.slice(0, 5),
        stations: stations.slice(0, 5),
        closest: data.length > 0 ? data.reduce((prev, curr) => (prev.distance < curr.distance ? prev : curr)) : null,
      };
    }
  } catch (e) {
    console.warn('find_nearby_railways RPC warning:', e);
  }

  return { found: false, tracks: [], stations: [], closest: null };
}

// ── Nearby Railway Stations (Browser-safe, CORS-enabled) ──────────

export async function searchNearbyRailwayStations(lat, lng, radiusMeters = 10000) {
  if (!lat || !lng) return [];
  const results = [];

  if (OLA_API_KEY) {
    // 1. Ola Maps Nearby Search for railway_station POIs
    try {
      const nearbyUrl = `https://api.olamaps.io/places/v1/nearbysearch?layers=venue&types=railway_station&location=${lat},${lng}&radius=${radiusMeters}&api_key=${OLA_API_KEY}`;
      const res = await fetch(nearbyUrl, { headers: { 'Accept-Language': 'en' } });
      if (res.ok) {
        const data = await res.json();
        const preds = data?.predictions || data?.results || [];
        preds.forEach((p) => {
          const loc = p.geometry?.location || p.location;
          const sLat = parseFloat(loc?.lat ?? p.lat);
          const sLng = parseFloat(loc?.lng ?? p.lng);
          if (Number.isNaN(sLat) || Number.isNaN(sLng)) return;
          const rawName = p.structured_formatting?.main_text || p.name || p.description?.split(',')?.[0] || 'Railway Station';
          const city = p.structured_formatting?.secondary_text || p.description || 'Indian Railways';
          results.push({
            id: String(p.place_id || p.reference || `${sLat},${sLng}`),
            name: rawName,
            city,
            lat: sLat,
            lng: sLng,
            modality_class: classifyStationModality(rawName, { city, description: p.description }),
          });
        });
      }
    } catch (e) {
      console.warn('Ola nearbysearch railway stations failed:', e);
    }

    // 2. Ola Maps strictbounds autocomplete for broader coverage
    try {
      const autoUrl = `https://api.olamaps.io/places/v1/autocomplete?input=railway+station&location=${lat},${lng}&radius=${radiusMeters}&strictbounds=true&api_key=${OLA_API_KEY}`;
      const res = await fetch(autoUrl);
      if (res.ok) {
        const data = await res.json();
        const preds = data?.predictions || [];
        preds.forEach((p) => {
          const loc = p.geometry?.location || p.location;
          const sLat = parseFloat(loc?.lat ?? p.lat);
          const sLng = parseFloat(loc?.lng ?? p.lng);
          if (Number.isNaN(sLat) || Number.isNaN(sLng)) return;
          const rawName = p.structured_formatting?.main_text || p.name || p.description?.split(',')?.[0] || 'Railway Station';
          const city = p.structured_formatting?.secondary_text || p.description || 'Indian Railways';
          results.push({
            id: String(p.place_id || p.reference || `${sLat},${sLng}`),
            name: rawName,
            city,
            lat: sLat,
            lng: sLng,
            modality_class: classifyStationModality(rawName, { city, description: p.description }),
          });
        });
      }
    } catch (e) {
      console.warn('Ola autocomplete railway stations failed:', e);
    }
  }

  return results;
}

// ── Search & Geocoding (Direct API Calls) ──────────────────────

function parseOlaSuggestions(data) {
  const predictions = data?.predictions || data?.features || data?.result;
  if (!predictions || predictions.length === 0) return [];
  return predictions.map((p) => {
    const label = p.description || p.structured_formatting?.main_text || p.name || p.terms?.map((t) => t.value).join(', ');
    const location = p.geometry?.location || p.location;
    const latVal = location?.lat ?? p.lat;
    const lngVal = location?.lng ?? p.lng;
    const isTrain = (p.types || []).some((t) => String(t).includes('station') || String(t).includes('railway') || String(t).includes('transit'));

    if (label && latVal != null && lngVal != null) {
      return {
        label,
        lat: parseFloat(latVal),
        lng: parseFloat(lngVal),
        icon: isTrain ? 'train' : 'place',
      };
    }
    return null;
  }).filter(Boolean);
}

async function searchLocalTransitIndex(query, limit = 5) {
  if (!isSupabaseConfigured || !query || query.trim().length < 2) return [];
  try {
    const clean = query.trim().replace(/[%,]/g, '');
    const { data, error } = await supabase
      .from('transit_stations')
      .select('station_id, name, city, latitude, longitude, modality_class')
      .ilike('name', `%${clean}%`)
      .eq('is_verified', true)
      .limit(limit);

    if (error || !Array.isArray(data) || data.length === 0) return [];
    recordTelemetry('local_station_index_hit', { provider: 'supabase_transit_stations', count: data.length });
    return data.map((s) => ({
      station_id: s.station_id,
      modality_class: s.modality_class,
      label: [s.name, s.modality_class === 'METRO' ? 'Metro' : s.modality_class.replace('_', ' '), s.city]
        .filter(Boolean)
        .join(', '),
      lat: Number(s.latitude),
      lng: Number(s.longitude),
      icon: 'train',
      source: 'local_station_index',
    }));
  } catch (_e) {
    return [];
  }
}

export async function getSuggestions(query, lat, lng) {
  const encQuery = encodeURIComponent(query);

  // Tier 0: Local Bharatlas / India_GTFS station index FIRST (zero external API cost)
  const localMatches = await searchLocalTransitIndex(query, 5);
  if (localMatches.length >= 5) {
    return localMatches;
  }

  // Tier 1: Open Photon geocoder
  try {
    let photonUrl = `https://photon.komoot.io/api/?q=${encQuery}&limit=8&lang=en`;
    if (lat && lng) photonUrl += `&lat=${lat}&lon=${lng}`;

    const res = await fetch(photonUrl);
    if (res.ok) {
      const data = await res.json();
      if (data?.features && data.features.length > 0) {
        const photonResults = data.features.map((f) => {
          const props = f.properties;
          const coords = f.geometry.coordinates;
          const parts = [props.name, props.district, props.state, props.country].filter(Boolean);
          const isTrain = props.osm_key === 'railway' || ['station', 'halt', 'stop'].includes(props.osm_value);

          return {
            label: parts.join(', '),
            lat: coords[1],
            lng: coords[0],
            icon: isTrain ? 'train' : 'place',
          };
        });
        recordTelemetry('open_routing_success', { provider: 'photon_search', count: photonResults.length });
        return [...localMatches, ...photonResults].slice(0, 8);
      }
    }
  } catch (e) {
    console.warn('Tier 1 (Photon) failed:', e);
  }

  // Tier 2: Optional Ola Maps Autocomplete (Indian data residency when key configured)
  if (OLA_API_KEY) {
    try {
      let olaUrl = `https://api.olamaps.io/places/v1/autocomplete?input=${encQuery}&api_key=${OLA_API_KEY}`;
      if (lat && lng) olaUrl += `&location=${lat},${lng}`;

      const res = await fetch(olaUrl);
      if (res.ok) {
        const results = parseOlaSuggestions(await res.json());
        if (results.length > 0) {
          recordTelemetry('external_api_fallback', { provider: 'olamaps_autocomplete', count: results.length });
          return [...localMatches, ...results].slice(0, 8);
        }
      }
    } catch (e) {
      console.warn('Tier 2 (Ola Maps) failed, falling back:', e);
    }
  }

  // Tier 3: Nominatim Global fallback (may return 403 in browsers due to OSM policy)
  try {
    const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encQuery}&format=json&limit=8&countrycodes=in`;
    const res = await fetch(nomUrl);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        recordTelemetry('external_api_fallback', { provider: 'nominatim_search', count: data.length });
        const nomResults = data.map((d) => {
          const isTrain = d.type === 'station' || d.type === 'halt';
          return {
            label: d.display_name,
            lat: parseFloat(d.lat),
            lng: parseFloat(d.lon),
            icon: isTrain ? 'train' : 'place',
          };
        });
        return [...localMatches, ...nomResults].slice(0, 8);
      }
    }
  } catch (e) {
    console.warn('Tier 3 (Nominatim) failed:', e);
  }

  return localMatches;
}

export async function geocode(query) {
  // Tier 0: Local Bharatlas / India_GTFS station index FIRST
  const local = await searchLocalTransitIndex(query, 1);
  if (local.length > 0) {
    return {
      label: local[0].label,
      lat: local[0].lat,
      lng: local[0].lng,
    };
  }

  const fullQuery = `${query}, India`;

  // Tier 1: Open Photon geocoder (browser-safe, zero paid cost)
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(fullQuery)}&limit=1&lang=en`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      const f = data?.features?.[0];
      if (f?.geometry?.coordinates) {
        const props = f.properties || {};
        const parts = [props.name, props.city, props.state, props.country].filter(Boolean);
        recordTelemetry('open_routing_success', { provider: 'photon_geocode' });
        return {
          label: parts.join(', ') || query,
          lat: f.geometry.coordinates[1],
          lng: f.geometry.coordinates[0],
        };
      }
    }
  } catch (e) {
    console.warn('Photon geocode failed, trying optional Ola/Nominatim:', e);
  }

  // Tier 2: Optional Ola Maps Autocomplete fallback
  if (OLA_API_KEY) {
    try {
      const url = `https://api.olamaps.io/places/v1/autocomplete?input=${encodeURIComponent(fullQuery)}&api_key=${OLA_API_KEY}`;
      const res = await fetch(url);
      if (res.ok) {
        const results = parseOlaSuggestions(await res.json());
        if (results.length > 0) {
          recordTelemetry('external_api_fallback', { provider: 'olamaps_geocode' });
          return {
            label: results[0].label,
            lat: results[0].lat,
            lng: results[0].lng,
          };
        }
      }
    } catch (e) {
      console.warn('Ola geocode fallback failed:', e);
    }
  }

  // Tier 2: Nominatim fallback
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(fullQuery)}&format=json&limit=1&countrycodes=in`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        return {
          label: data[0].display_name,
          lat: parseFloat(data[0].lat),
          lng: parseFloat(data[0].lon),
        };
      }
    }
  } catch (_e) {
    // fall through to error below
  }

  throw new Error('Geocoding failed — location not found');
}

// ── SOS Verification ───────────────────────────────────────────

export async function verifySosCode(code) {
  assertSupabaseConfigured();
  const { data, error } = await supabase.functions.invoke('yatra-api', {
    body: {
      action: 'sos/verify',
      payload: { code },
    },
  });
  if (error) return { error: error.message };
  return data;
}

// ── v2.0 Hybrid Neuro-Symbolic Multi-Modal Transit API ─────────

export async function fetchHybridTransitPlan({
  originLat,
  originLng,
  destLat,
  destLng,
  destName,
  selectedOriginStationId,
  gtfsVersion,
}) {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase.functions.invoke('transit-hybrid', {
      body: {
        originLat,
        originLng,
        destLat,
        destLng,
        ...(destName ? { destName } : {}),
        ...(selectedOriginStationId ? { selectedOriginStationId } : {}),
        ...(gtfsVersion ? { gtfsVersion } : {}),
      },
    });
    if (error || !data) {
      if (error) console.warn('transit-hybrid API warning:', error.message);
      return null;
    }
    if (data.status === 'FALLBACK_TO_ROAD' || data.status === 'ERROR') {
      console.warn('transit-hybrid returned fallback:', data.reason || data.error || data.status);
    }
    if (data.cache_hit) {
      recordTelemetry('corridor_cache_hit', { provider: 'transit_hybrid_edge' });
    } else if (data.meta?.usedPaidRouting) {
      recordTelemetry('external_api_fallback', { provider: 'google_routes_transit' });
    } else if (data.status === 'OK') {
      recordTelemetry('open_routing_success', { provider: 'local_gtfs_or_otp2' });
    }
    return data;
  } catch (err) {
    console.warn('transit-hybrid invocation failed:', err.message || err);
    return null;
  }
}
