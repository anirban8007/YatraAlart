-- ============================================================================
-- YatraAlert v2.0 — Strict Transit Taxonomy, Transfer Graph & H3 Corridor Cache
-- ============================================================================
-- Non-destructive migration: leaves all v1.0 tables (sos_alerts, guardian_pairings,
-- app_feedback, railway_features) and RPCs (check_railway_proximity) intact.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;

-- 1. Strict Immutable Modality Enum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'modality_class') THEN
    CREATE TYPE modality_class AS ENUM (
      'ROAD',
      'METRO',
      'SUBURBAN_RAIL',
      'MAINLINE_RAIL',
      'RRTS',
      'BUS',
      'WALK'
    );
  END IF;
END $$;

-- 2. Dataset Version Registry (for GTFS-versioned corridor cache invalidation)
CREATE TABLE IF NOT EXISTS transit_gtfs_versions (
  version_tag     TEXT PRIMARY KEY,
  source_name     TEXT NOT NULL, -- 'india_gtfs', 'bharatlas', 'osm', etc.
  release_date    DATE,
  expires_at      TIMESTAMPTZ,
  station_count   INTEGER DEFAULT 0,
  transfer_count  INTEGER DEFAULT 0,
  notes           TEXT,
  ingested_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Strictly Typed Transit Station Nodes
-- Hard invariant: Co-located Metro & Rail hubs (e.g. Sealdah Rail vs Sealdah Metro)
-- MUST be stored as distinct rows with modality-scoped station_id values.
CREATE TABLE IF NOT EXISTS transit_stations (
  station_id        TEXT PRIMARY KEY, -- e.g. 'metro:bharatlas:SDAH_M' vs 'mainline_rail:india_gtfs:SDAH'
  name              TEXT NOT NULL,
  code              TEXT,
  modality_class    modality_class NOT NULL,
  source            TEXT NOT NULL,
  source_stop_id    TEXT NOT NULL,
  gtfs_version      TEXT NOT NULL,
  parent_station_id TEXT,
  city              TEXT,
  latitude          DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude         DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  geom              geometry(Point, 4326) NOT NULL,
  is_verified       BOOLEAN NOT NULL DEFAULT true,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_transit_station_source_modality UNIQUE (source, source_stop_id, modality_class),
  CONSTRAINT chk_station_node_modality CHECK (modality_class <> 'ROAD' AND modality_class <> 'WALK')
);

CREATE INDEX IF NOT EXISTS idx_transit_stations_geom
  ON transit_stations USING GIST (geom);

CREATE INDEX IF NOT EXISTS idx_transit_stations_modality_verified
  ON transit_stations (modality_class, is_verified);

CREATE INDEX IF NOT EXISTS idx_transit_stations_metro_geom
  ON transit_stations USING GIST (geom) WHERE modality_class = 'METRO' AND is_verified = true;

CREATE INDEX IF NOT EXISTS idx_transit_stations_rail_geom
  ON transit_stations USING GIST (geom)
  WHERE modality_class IN ('SUBURBAN_RAIL', 'MAINLINE_RAIL', 'RRTS') AND is_verified = true;

-- 4. Station Entrance Gates & Pathways (from pathways.txt / OSM railway=subway_entrance)
CREATE TABLE IF NOT EXISTS transit_station_gates (
  gate_id            TEXT PRIMARY KEY,
  station_id         TEXT NOT NULL REFERENCES transit_stations(station_id) ON DELETE CASCADE,
  name               TEXT NOT NULL,
  code               TEXT,
  pathway_mode       SMALLINT, -- GTFS pathway_mode (1=walkway, 2=stairs, 4=escalator, 5=elevator, etc.)
  walk_distance_m    DOUBLE PRECISION CHECK (walk_distance_m IS NULL OR walk_distance_m >= 0),
  walk_duration_sec  INTEGER CHECK (walk_duration_sec IS NULL OR walk_duration_sec >= 0),
  is_accessible      BOOLEAN NOT NULL DEFAULT false,
  latitude           DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude          DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  geom               geometry(Point, 4326) NOT NULL,
  metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_transit_station_gates_station
  ON transit_station_gates (station_id);

CREATE INDEX IF NOT EXISTS idx_transit_station_gates_geom
  ON transit_station_gates USING GIST (geom);

-- 5. Strictly Typed Transit Routes
CREATE TABLE IF NOT EXISTS transit_routes (
  route_id         TEXT PRIMARY KEY,
  source           TEXT NOT NULL,
  source_route_id  TEXT NOT NULL,
  agency_name      TEXT,
  short_name       TEXT,
  long_name        TEXT,
  gtfs_route_type  INTEGER,
  modality_class   modality_class NOT NULL,
  gtfs_version     TEXT NOT NULL,
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_transit_route_source_modality UNIQUE (source, source_route_id, modality_class)
);

CREATE INDEX IF NOT EXISTS idx_transit_routes_modality
  ON transit_routes (modality_class);

-- 6. Explicit Inter-Station WALK Transfer Edges (from transfers.txt / pathways.txt / hub linking)
CREATE TABLE IF NOT EXISTS transit_transfers (
  transfer_id       BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  from_station_id   TEXT NOT NULL REFERENCES transit_stations(station_id) ON DELETE CASCADE,
  to_station_id     TEXT NOT NULL REFERENCES transit_stations(station_id) ON DELETE CASCADE,
  from_modality     modality_class NOT NULL,
  to_modality       modality_class NOT NULL,
  transfer_modality modality_class NOT NULL DEFAULT 'WALK',
  walk_distance_m   INTEGER NOT NULL CHECK (walk_distance_m >= 0),
  walk_duration_sec INTEGER NOT NULL CHECK (walk_duration_sec >= 0),
  from_gate_id      TEXT REFERENCES transit_station_gates(gate_id) ON DELETE SET NULL,
  to_gate_id        TEXT REFERENCES transit_station_gates(gate_id) ON DELETE SET NULL,
  transfer_type     SMALLINT NOT NULL DEFAULT 2, -- GTFS transfers.transfer_type
  is_bidirectional  BOOLEAN NOT NULL DEFAULT true,
  source            TEXT NOT NULL DEFAULT 'gtfs_transfers',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_transfer_not_self CHECK (from_station_id <> to_station_id),
  CONSTRAINT chk_transfer_must_be_walk CHECK (transfer_modality = 'WALK'),
  CONSTRAINT uq_transit_transfer_pair UNIQUE (from_station_id, to_station_id, source)
);

CREATE INDEX IF NOT EXISTS idx_transit_transfers_from
  ON transit_transfers (from_station_id);

CREATE INDEX IF NOT EXISTS idx_transit_transfers_to
  ON transit_transfers (to_station_id);

-- Guard trigger: ensure transfer from_modality/to_modality always match real node rows
-- and cross-modality transfers always carry positive walking time/distance.
CREATE OR REPLACE FUNCTION enforce_transit_transfer_integrity()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_from_mod modality_class;
  v_to_mod   modality_class;
BEGIN
  SELECT modality_class INTO v_from_mod FROM transit_stations WHERE station_id = NEW.from_station_id;
  SELECT modality_class INTO v_to_mod   FROM transit_stations WHERE station_id = NEW.to_station_id;

  IF v_from_mod IS NULL OR v_to_mod IS NULL THEN
    RAISE EXCEPTION 'Transfer references missing station node(s): % -> %', NEW.from_station_id, NEW.to_station_id;
  END IF;

  NEW.from_modality := v_from_mod;
  NEW.to_modality := v_to_mod;
  NEW.transfer_modality := 'WALK';

  IF v_from_mod <> v_to_mod AND (NEW.walk_distance_m <= 0 OR NEW.walk_duration_sec <= 0) THEN
    RAISE EXCEPTION 'Cross-modality transfer (% -> %) requires positive walk_distance_m and walk_duration_sec.',
      v_from_mod, v_to_mod;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_transit_transfer_integrity ON transit_transfers;
CREATE TRIGGER trg_transit_transfer_integrity
  BEFORE INSERT OR UPDATE ON transit_transfers
  FOR EACH ROW EXECUTE FUNCTION enforce_transit_transfer_integrity();

-- 7. Persistent H3 Corridor Memory Cache ("From Where to Where" Memory)
CREATE TABLE IF NOT EXISTS corridor_memory_cache (
  corridor_key                TEXT PRIMARY KEY, -- '<origin_h3>-><dest_h3>:<travel_mode>:<h3_res>'
  origin_h3                   TEXT NOT NULL,
  dest_h3                     TEXT NOT NULL,
  h3_resolution               SMALLINT NOT NULL DEFAULT 9 CHECK (h3_resolution BETWEEN 4 AND 12),
  travel_mode                 TEXT NOT NULL,
  legs_skeleton               JSONB NOT NULL, -- ordered legs: modality_class, station_id, gate info, baseline durations
  total_baseline_duration_sec INTEGER NOT NULL CHECK (total_baseline_duration_sec >= 0),
  total_baseline_distance_m   INTEGER NOT NULL CHECK (total_baseline_distance_m >= 0),
  gtfs_version                TEXT NOT NULL,
  hit_count                   BIGINT NOT NULL DEFAULT 0,
  last_hit_at                 TIMESTAMPTZ,
  expires_at                  TIMESTAMPTZ NOT NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_corridor_cache_lookup
  ON corridor_memory_cache (origin_h3, dest_h3, travel_mode, h3_resolution);

CREATE INDEX IF NOT EXISTS idx_corridor_cache_expires
  ON corridor_memory_cache (expires_at);

CREATE INDEX IF NOT EXISTS idx_corridor_cache_gtfs_version
  ON corridor_memory_cache (gtfs_version);

-- 8. Strictly Typed Nearest-Stop PostGIS RPC
CREATE OR REPLACE FUNCTION find_nearest_transit_stops(
  user_lat           DOUBLE PRECISION,
  user_lng           DOUBLE PRECISION,
  allowed_modalities modality_class[],
  radius_m           DOUBLE PRECISION DEFAULT 2000,
  max_results        INTEGER DEFAULT 10,
  require_verified   BOOLEAN DEFAULT true
)
RETURNS TABLE (
  station_id      TEXT,
  name            TEXT,
  code            TEXT,
  modality_class  modality_class,
  source          TEXT,
  source_stop_id  TEXT,
  city            TEXT,
  latitude        DOUBLE PRECISION,
  longitude       DOUBLE PRECISION,
  is_verified     BOOLEAN,
  distance_meters DOUBLE PRECISION,
  metadata        JSONB
)
LANGUAGE sql STABLE AS $$
  SELECT
    s.station_id,
    s.name,
    s.code,
    s.modality_class,
    s.source,
    s.source_stop_id,
    s.city,
    s.latitude,
    s.longitude,
    s.is_verified,
    ST_Distance(
      s.geom::geography,
      ST_SetSRID(ST_MakePoint(user_lng, user_lat), 4326)::geography
    ) AS distance_meters,
    s.metadata
  FROM transit_stations s
  WHERE s.modality_class = ANY(allowed_modalities)
    AND (NOT require_verified OR s.is_verified = true)
    AND ST_DWithin(
      s.geom::geography,
      ST_SetSRID(ST_MakePoint(user_lng, user_lat), 4326)::geography,
      radius_m
    )
  ORDER BY distance_meters ASC
  LIMIT GREATEST(1, LEAST(max_results, 100));
$$;

-- 9. H3 Corridor Memory Lookup RPC (skips expired / stale GTFS entries)
CREATE OR REPLACE FUNCTION lookup_corridor_memory(
  p_origin_h3     TEXT,
  p_dest_h3       TEXT,
  p_travel_mode   TEXT,
  p_gtfs_version  TEXT DEFAULT NULL,
  p_h3_resolution SMALLINT DEFAULT 9
)
RETURNS SETOF corridor_memory_cache
LANGUAGE plpgsql AS $$
DECLARE
  v_key TEXT := p_origin_h3 || '->' || p_dest_h3 || ':' || p_travel_mode || ':' || p_h3_resolution::TEXT;
BEGIN
  RETURN QUERY
  UPDATE corridor_memory_cache
  SET
    hit_count = hit_count + 1,
    last_hit_at = now()
  WHERE corridor_key = v_key
    AND expires_at > now()
    AND (p_gtfs_version IS NULL OR gtfs_version = p_gtfs_version)
  RETURNING *;
END $$;

-- 10. Row Level Security (public read for transit graph, service-role writes)
ALTER TABLE transit_gtfs_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transit_stations      ENABLE ROW LEVEL SECURITY;
ALTER TABLE transit_station_gates ENABLE ROW LEVEL SECURITY;
ALTER TABLE transit_routes        ENABLE ROW LEVEL SECURITY;
ALTER TABLE transit_transfers     ENABLE ROW LEVEL SECURITY;
ALTER TABLE corridor_memory_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read gtfs versions" ON transit_gtfs_versions;
CREATE POLICY "Public read gtfs versions" ON transit_gtfs_versions FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public read transit stations" ON transit_stations;
CREATE POLICY "Public read transit stations" ON transit_stations FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public read station gates" ON transit_station_gates;
CREATE POLICY "Public read station gates" ON transit_station_gates FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public read transit routes" ON transit_routes;
CREATE POLICY "Public read transit routes" ON transit_routes FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public read transit transfers" ON transit_transfers;
CREATE POLICY "Public read transit transfers" ON transit_transfers FOR SELECT USING (true);

DROP POLICY IF EXISTS "Public read corridor cache" ON corridor_memory_cache;
CREATE POLICY "Public read corridor cache" ON corridor_memory_cache FOR SELECT USING (true);
