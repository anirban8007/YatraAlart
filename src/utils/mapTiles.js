/**
 * YatraAlert — Cost-Optimized Open-Source Map Tile Configuration
 *
 * Syncs Light and Dark map styles with YatraAlert's existing Light/Dark toggle.
 * Defaults to free open-source raster tiles (OSM Light / CartoDB Dark Matter)
 * and supports self-hosted Protomaps / OSM / Mapbox overrides via env vars.
 */

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN || '';
const LIGHT_TILE_URL = import.meta.env.VITE_MAP_LIGHT_TILE_URL || '';
const DARK_TILE_URL = import.meta.env.VITE_MAP_DARK_TILE_URL || '';
const PROTOMAPS_TILE_URL = import.meta.env.VITE_PROTOMAPS_TILE_URL || '';
const CUSTOM_ATTRIBUTION = import.meta.env.VITE_MAP_ATTRIBUTION || '';

export function getMapTileConfig(isDarkMode = false) {
  // 1. Explicit Light/Dark tile URL env overrides (e.g. self-hosted OSM / Protomaps raster)
  if (isDarkMode && DARK_TILE_URL) {
    return {
      url: DARK_TILE_URL,
      options: {
        maxZoom: 20,
        attribution: CUSTOM_ATTRIBUTION || '© OpenStreetMap contributors',
      },
    };
  }
  if (!isDarkMode && LIGHT_TILE_URL) {
    return {
      url: LIGHT_TILE_URL,
      options: {
        maxZoom: 20,
        attribution: CUSTOM_ATTRIBUTION || '© OpenStreetMap contributors',
      },
    };
  }

  // 2. Optional Mapbox override (when user supplies a Mapbox token)
  if (MAPBOX_TOKEN) {
    const styleId = isDarkMode ? 'dark-v11' : 'streets-v12';
    return {
      url: `https://api.mapbox.com/styles/v1/mapbox/${styleId}/tiles/{z}/{x}/{y}?access_token=${MAPBOX_TOKEN}`,
      options: {
        tileSize: 512,
        zoomOffset: -1,
        maxZoom: 20,
        attribution: '© Mapbox © OpenStreetMap',
      },
    };
  }

  // 3. Optional Protomaps raster endpoint fallback (if configured without separate dark URL)
  if (PROTOMAPS_TILE_URL && !isDarkMode) {
    return {
      url: PROTOMAPS_TILE_URL,
      options: {
        maxZoom: 20,
        attribution: CUSTOM_ATTRIBUTION || '© Protomaps © OpenStreetMap',
      },
    };
  }

  // 4. Default open-source tiles (zero API key required)
  if (isDarkMode) {
    return {
      url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
      options: {
        maxZoom: 20,
        subdomains: 'abcd',
        attribution: '© OpenStreetMap contributors © CARTO',
      },
    };
  }

  return {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    },
  };
}
