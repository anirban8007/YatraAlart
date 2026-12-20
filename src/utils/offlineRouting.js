import { setJSON } from './storage';

/**
 * Stores route bounding box metadata for offline awareness on web.
 * (Replaces native @rnmapbox/maps offlineManager which is Android/iOS only.)
 */
export const downloadRouteTiles = async (routeId, bounds) => {
  try {
    await setJSON('offline_route_bounds', {
      routeId,
      bounds,
      savedAt: Date.now(),
    });
  } catch (err) {
    console.warn('Web offline bounds cache skipped:', err);
  }
};
