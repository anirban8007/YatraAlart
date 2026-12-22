/**
 * YatraAlert — Usage Telemetry Guard
 *
 * Tracks cache hits (`corridor_cache_hit`, `local_station_index_hit`),
 * zero-cost open routing (`open_routing_success`), and paid/external fallbacks
 * (`external_api_fallback`) so API spend per active user is easy to monitor.
 */

const counters = {
  corridor_cache_hit: 0,
  local_station_index_hit: 0,
  open_routing_success: 0,
  external_api_fallback: 0,
};

export function recordTelemetry(event, meta = {}) {
  if (Object.prototype.hasOwnProperty.call(counters, event)) {
    counters[event] += 1;
  }

  const hits = counters.corridor_cache_hit + counters.local_station_index_hit;
  const external = counters.external_api_fallback;
  const totalEvaluated = hits + external;
  const cacheHitRatePct = totalEvaluated > 0
    ? Math.round((hits / totalEvaluated) * 1000) / 10
    : 0;

  const entry = {
    ts: new Date().toISOString(),
    event,
    corridor_cache_hit: counters.corridor_cache_hit,
    local_station_index_hit: counters.local_station_index_hit,
    open_routing_success: counters.open_routing_success,
    external_api_fallback: counters.external_api_fallback,
    cache_hit_rate_pct: cacheHitRatePct,
    ...meta,
  };

  // Structured log line for backend/log-aggregator monitoring
  if (typeof console !== 'undefined' && typeof console.info === 'function') {
    console.info('[TELEMETRY]', JSON.stringify(entry));
  }

  return entry;
}

export function getTelemetrySnapshot() {
  const hits = counters.corridor_cache_hit + counters.local_station_index_hit;
  const totalEvaluated = hits + counters.external_api_fallback;
  return {
    ...counters,
    cache_hit_rate_pct: totalEvaluated > 0
      ? Math.round((hits / totalEvaluated) * 1000) / 10
      : 0,
  };
}

export function resetTelemetry() {
  counters.corridor_cache_hit = 0;
  counters.local_station_index_hit = 0;
  counters.open_routing_success = 0;
  counters.external_api_fallback = 0;
}
