import { createClient } from '@supabase/supabase-js';

// Read backend configuration from Vite environment variables.
// Never embed a Supabase service_role JWT in frontend code — always use the public anon key.
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://yiuyqrmnvifjlqwbylrb.supabase.co';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

const safeStorage =
  typeof window !== 'undefined' && window.localStorage
    ? window.localStorage
    : undefined;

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

export async function getDirections(origLat, origLng, destLat, destLng) {
  // 1. Direct Ola Maps Directions API Call (when configured)
  if (OLA_API_KEY) {
    try {
      const olaUrl = `https://api.olamaps.io/routing/v1/directions?origin=${origLat},${origLng}&destination=${destLat},${destLng}&api_key=${OLA_API_KEY}`;
      const res = await fetch(olaUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });

      if (res.ok) {
        const parsed = parseOlaDirections(await res.json());
        if (parsed) return parsed;
      } else {
        const getRes = await fetch(olaUrl);
        if (getRes.ok) {
          const parsed = parseOlaDirections(await getRes.json());
          if (parsed) return parsed;
        }
      }
    } catch (e) {
      console.warn('Direct Ola Maps directions failed, trying OSRM fallback:', e);
    }
  }

  // 2. Fallback: OSRM Routing Engine
  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origLng},${origLat};${destLng},${destLat}?overview=full&geometries=geojson`;
    const res = await fetch(osrmUrl);
    if (res.ok) {
      const data = await res.json();
      if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const distance_km = (route.distance / 1000).toFixed(1);
        const duration_min = Math.round(route.duration / 60);
        const time_str = duration_min >= 60
          ? `${Math.floor(duration_min / 60)}h ${duration_min % 60}min`
          : `${duration_min} min`;

        return {
          distance_km,
          time_str,
          duration_min,
          geometry: route.geometry,
          source: 'osrm',
        };
      }
    }
  } catch (e) {
    console.error('OSRM fallback failed:', e);
  }

  throw new Error('Could not fetch route from Ola Maps or OSRM fallback.');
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

export async function getSuggestions(query, lat, lng) {
  const encQuery = encodeURIComponent(query);

  // Tier 0: Ola Maps Autocomplete (when configured)
  if (OLA_API_KEY) {
    try {
      let olaUrl = `https://api.olamaps.io/places/v1/autocomplete?input=${encQuery}&api_key=${OLA_API_KEY}`;
      if (lat && lng) olaUrl += `&location=${lat},${lng}`;

      const res = await fetch(olaUrl);
      if (res.ok) {
        const results = parseOlaSuggestions(await res.json());
        if (results.length > 0) return results;
      }
    } catch (e) {
      console.warn('Tier 0 (Ola Maps) failed, falling back:', e);
    }
  }

  // Tier 1: Photon
  try {
    let photonUrl = `https://photon.komoot.io/api/?q=${encQuery}&limit=8&lang=en`;
    if (lat && lng) photonUrl += `&lat=${lat}&lon=${lng}`;

    const res = await fetch(photonUrl);
    if (res.ok) {
      const data = await res.json();
      if (data?.features && data.features.length > 0) {
        return data.features.map((f) => {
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
      }
    }
  } catch (e) {
    console.warn('Tier 1 (Photon) failed:', e);
  }

  // Tier 2: Nominatim Global (fallback — may return 403 in browsers due to OSM policy)
  try {
    const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encQuery}&format=json&limit=8&countrycodes=in`;
    const res = await fetch(nomUrl);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        return data.map((d) => {
          const isTrain = d.type === 'station' || d.type === 'halt';
          return {
            label: d.display_name,
            lat: parseFloat(d.lat),
            lng: parseFloat(d.lon),
            icon: isTrain ? 'train' : 'place',
          };
        });
      }
    }
  } catch (e) {
    console.warn('Tier 2 (Nominatim) failed:', e);
  }

  return [];
}

export async function geocode(query) {
  const fullQuery = `${query}, India`;

  // Tier 0: Ola Maps Autocomplete (browser-safe, CORS enabled)
  if (OLA_API_KEY) {
    try {
      const url = `https://api.olamaps.io/places/v1/autocomplete?input=${encodeURIComponent(fullQuery)}&api_key=${OLA_API_KEY}`;
      const res = await fetch(url);
      if (res.ok) {
        const results = parseOlaSuggestions(await res.json());
        if (results.length > 0) {
          return {
            label: results[0].label,
            lat: results[0].lat,
            lng: results[0].lng,
          };
        }
      }
    } catch (e) {
      console.warn('Ola geocode failed, trying Photon:', e);
    }
  }

  // Tier 1: Photon (browser-safe, CORS enabled)
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(fullQuery)}&limit=1&lang=en`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      const f = data?.features?.[0];
      if (f?.geometry?.coordinates) {
        const props = f.properties || {};
        const parts = [props.name, props.city, props.state, props.country].filter(Boolean);
        return {
          label: parts.join(', ') || query,
          lat: f.geometry.coordinates[1],
          lng: f.geometry.coordinates[0],
        };
      }
    }
  } catch (e) {
    console.warn('Photon geocode failed, trying Nominatim:', e);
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
