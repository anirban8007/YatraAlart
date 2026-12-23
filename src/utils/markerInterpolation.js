import { distanceM } from './haversine.js';

export const SNAP_DISTANCE_M = 500;
export const SNAP_GAP_MS = 12000;
export const MIN_MOVE_M = 0.5;
export const MIN_DURATION_MS = 250;
export const MAX_DURATION_MS = 1200;
export const LINEAR_GAP_THRESHOLD_MS = 1800;

export function easeOutCubic(t) {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - (1 - clamped) ** 3;
}

/**
 * Decides how the Leaflet user-location blue dot should move from its current
 * rendered position to a newly received GPS fix.
 *
 * - First fix or huge jump (>500m / >12s gap): snap immediately.
 * - Sub-0.5m micro-delta: skip redundant animation frames.
 * - Regular streaming fixes (<=1.8s interval, e.g. cars/trains): linear lerp
 *   matched to ~96% of the fix interval for constant-velocity gliding.
 * - Slower/intermittent fixes (>1.8s interval): smooth cubic ease-out glide.
 */
export function computeAnimationPlan(
  from,
  to,
  fixIntervalMs = 0,
  hasExistingFix = false,
  distFn = distanceM
) {
  if (!to || !Number.isFinite(to.lat) || !Number.isFinite(to.lng)) {
    return { mode: 'skip', durationMs: 0, easing: 'linear', distanceM: 0 };
  }

  if (!hasExistingFix || !from || !Number.isFinite(from.lat) || !Number.isFinite(from.lng)) {
    return { mode: 'snap', durationMs: 0, easing: 'linear', distanceM: 0 };
  }

  const dist = distFn(from.lat, from.lng, to.lat, to.lng);
  if (!Number.isFinite(dist) || dist < MIN_MOVE_M) {
    return { mode: 'skip', durationMs: 0, easing: 'linear', distanceM: Number.isFinite(dist) ? dist : 0 };
  }

  const safeGap = typeof fixIntervalMs === 'number' && Number.isFinite(fixIntervalMs) && fixIntervalMs > 0
    ? fixIntervalMs
    : 0;

  if (dist > SNAP_DISTANCE_M || (safeGap > 0 && safeGap > SNAP_GAP_MS)) {
    return { mode: 'snap', durationMs: 0, easing: 'linear', distanceM: dist };
  }

  if (safeGap > 0 && safeGap <= LINEAR_GAP_THRESHOLD_MS) {
    return {
      mode: 'animate',
      durationMs: Math.min(MAX_DURATION_MS, Math.max(MIN_DURATION_MS, Math.round(safeGap * 0.96))),
      easing: 'linear',
      distanceM: dist,
    };
  }

  return {
    mode: 'animate',
    durationMs: Math.min(950, Math.max(450, Math.round((safeGap || 700) * 0.5))),
    easing: 'easeOut',
    distanceM: dist,
  };
}

export function interpolateLatLng(from, to, progress, easing = 'linear') {
  const clamped = Math.max(0, Math.min(1, progress));
  const k = easing === 'easeOut' ? easeOutCubic(clamped) : clamped;
  return {
    lat: from.lat + (to.lat - from.lat) * k,
    lng: from.lng + (to.lng - from.lng) * k,
  };
}
