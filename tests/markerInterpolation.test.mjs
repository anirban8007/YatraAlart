import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAnimationPlan,
  interpolateLatLng,
  SNAP_DISTANCE_M,
  SNAP_GAP_MS,
  MIN_DURATION_MS,
  MAX_DURATION_MS,
} from '../src/utils/markerInterpolation.js';
import { distanceM } from '../src/utils/haversine.js';

const base = { lat: 22.5726, lng: 88.3639 };

test('first fix snaps immediately', () => {
  const plan = computeAnimationPlan(null, base, 0, false);
  assert.equal(plan.mode, 'snap');
  assert.equal(plan.durationMs, 0);
});

test('sub-0.5m wobble is skipped', () => {
  const tiny = { lat: base.lat + 0.000001, lng: base.lng }; // ~0.11m
  const plan = computeAnimationPlan(base, tiny, 1000, true);
  assert.equal(plan.mode, 'skip');
  assert.ok(plan.distanceM < 0.5);
});

test('high-speed train streaming fixes (108 km/h @ 1Hz) use smooth linear glide', () => {
  // ~30m north (~108 km/h over 1s)
  const next = { lat: base.lat + 0.00027, lng: base.lng };
  const d = distanceM(base.lat, base.lng, next.lat, next.lng);
  assert.ok(d > 28 && d < 32, `Expected ~30m, got ${d}`);

  const plan = computeAnimationPlan(base, next, 1000, true);
  assert.equal(plan.mode, 'animate');
  assert.equal(plan.easing, 'linear');
  assert.equal(plan.durationMs, 960);

  const mid = interpolateLatLng(base, next, 0.5, plan.easing);
  assert.ok(Math.abs(mid.lat - (base.lat + next.lat) / 2) < 1e-9);
  assert.equal(mid.lng, base.lng);
});

test('slow/intermittent fix (>1.8s interval) uses cubic ease-out glide', () => {
  const next = { lat: base.lat + 0.0001, lng: base.lng }; // ~11m
  const plan = computeAnimationPlan(base, next, 3000, true);
  assert.equal(plan.mode, 'animate');
  assert.equal(plan.easing, 'easeOut');
  assert.ok(plan.durationMs >= 450 && plan.durationMs <= 950);

  const mid = interpolateLatLng(base, next, 0.5, 'easeOut');
  // easeOutCubic(0.5) = 0.875
  assert.ok(Math.abs(mid.lat - (base.lat + (next.lat - base.lat) * 0.875)) < 1e-9);
});

test('huge jump (>500m) or long gap (>12s) snaps immediately', () => {
  const far = { lat: base.lat + 0.01, lng: base.lng }; // ~1.1km
  assert.ok(distanceM(base.lat, base.lng, far.lat, far.lng) > SNAP_DISTANCE_M);
  assert.equal(computeAnimationPlan(base, far, 1000, true).mode, 'snap');

  const near = { lat: base.lat + 0.0002, lng: base.lng };
  assert.equal(computeAnimationPlan(base, near, SNAP_GAP_MS + 1000, true).mode, 'snap');
});

test('duration stays clamped within bounds for fast/borderline intervals', () => {
  const next = { lat: base.lat + 0.0001, lng: base.lng };
  assert.equal(computeAnimationPlan(base, next, 100, true).durationMs, MIN_DURATION_MS);
  assert.ok(computeAnimationPlan(base, next, 1800, true).durationMs <= MAX_DURATION_MS);
});

test('interpolateLatLng clamps out-of-range progress cleanly', () => {
  const next = { lat: base.lat + 0.001, lng: base.lng + 0.002 };
  assert.deepEqual(interpolateLatLng(base, next, -0.5, 'linear'), base);
  assert.deepEqual(interpolateLatLng(base, next, 1.5, 'linear'), next);
});
