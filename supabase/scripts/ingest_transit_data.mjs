#!/usr/bin/env node
/**
 * YatraAlert v2.0 — Open Indian Transit Data Ingestion Loader
 *
 * Parses GTFS feeds (India_GTFS: stops.txt, routes.txt, trips.txt, stop_times.txt,
 * pathways.txt, transfers.txt) and Bharatlas GeoJSON public transport stops layers
 * into strictly typed station nodes, entrance gates, routes, and explicit WALK
 * transfer edges.
 *
 * Usage examples:
 *   node supabase/scripts/ingest_transit_data.mjs \
 *     --gtfs-dir ./data/india_gtfs \
 *     --bharatlas ./data/bharatlas_stops.geojson \
 *     --gtfs-version india-gtfs-2026.12 \
 *     --emit-sql ./out/v2_transit_seed.sql
 *
 *   node supabase/scripts/ingest_transit_data.mjs \
 *     --gtfs-dir ./data/india_gtfs \
 *     --gtfs-version india-gtfs-2026.12 \
 *     --dry-run
 *
 * Optional direct DB upsert (env vars only, NEVER hardcode secrets):
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node supabase/scripts/ingest_transit_data.mjs ...
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MODALITY_CLASS,
  classifyGtfsRouteType,
  classifyOsmTags,
  makeStationNodeId,
  buildWalkTransferEdge,
  validateCoLocatedNodes,
} from '../../src/shared/transitTaxonomy.js';
import { distanceM } from '../../src/utils/haversine.js';

/** Minimal RFC-4180 CSV parser handling quoted commas and CRLF/LF line endings. */
export function parseCsv(text) {
  if (!text) return [];
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim());
  return rows.slice(1).map((vals) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? '';
    });
    return obj;
  });
}

function sqlStr(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sqlJson(val) {
  return `${sqlStr(JSON.stringify(val ?? {}))}::jsonb`;
}

/**
 * Pure in-memory ingestion pipeline: transforms GTFS CSV strings and/or Bharatlas
 * GeoJSON into strictly separated station nodes, gates, routes, and WALK transfers.
 */
export function ingestTransitBundle({
  gtfsFiles = {},
  bharatlasGeoJson = null,
  gtfsVersion = 'unversioned',
  autoLinkRadiusM = 400,
} = {}) {
  const stationsById = new Map();
  const gatesById = new Map();
  const routesById = new Map();
  const transfersByKey = new Map();
  const stopModalities = new Map(); // raw stop_id -> Set<modality_class>

  const addTransfer = (edge) => {
    const key = `${edge.from_station_id}=>${edge.to_station_id}:${edge.source}`;
    if (!transfersByKey.has(key)) {
      transfersByKey.set(key, edge);
    }
  };

  // 1. Parse GTFS agency.txt (optional name lookup)
  const agencyMap = new Map();
  if (gtfsFiles.agency) {
    for (const row of parseCsv(gtfsFiles.agency)) {
      if (row.agency_id) agencyMap.set(row.agency_id, row.agency_name || '');
    }
  }

  // 2. Parse GTFS routes.txt -> strict modality_class
  const rawRouteModality = new Map();
  if (gtfsFiles.routes) {
    for (const r of parseCsv(gtfsFiles.routes)) {
      const agencyName = agencyMap.get(r.agency_id) || r.agency_id || '';
      const modality = classifyGtfsRouteType(r.route_type, {
        agencyName,
        routeShortName: r.route_short_name,
        routeLongName: r.route_long_name,
        routeDesc: r.route_desc,
      });
      if (!modality || modality === MODALITY_CLASS.ROAD || modality === MODALITY_CLASS.WALK) continue;

      const routeId = makeStationNodeId('india_gtfs', r.route_id, modality);
      rawRouteModality.set(r.route_id, modality);
      routesById.set(routeId, {
        route_id: routeId,
        source: 'india_gtfs',
        source_route_id: r.route_id,
        agency_name: agencyName || null,
        short_name: r.route_short_name || null,
        long_name: r.route_long_name || null,
        gtfs_route_type: Number.isNaN(Number(r.route_type)) ? null : Number(r.route_type),
        modality_class: modality,
        gtfs_version: gtfsVersion,
        metadata: { route_color: r.route_color || null },
      });
    }
  }

  // 3. Optional trip -> stop modality inference via trips.txt + stop_times.txt
  const tripModality = new Map();
  if (gtfsFiles.trips) {
    for (const t of parseCsv(gtfsFiles.trips)) {
      const mod = rawRouteModality.get(t.route_id);
      if (t.trip_id && mod) tripModality.set(t.trip_id, mod);
    }
  }
  if (gtfsFiles.stop_times && tripModality.size > 0) {
    for (const st of parseCsv(gtfsFiles.stop_times)) {
      const mod = tripModality.get(st.trip_id);
      if (!st.stop_id || !mod) continue;
      if (!stopModalities.has(st.stop_id)) stopModalities.set(st.stop_id, new Set());
      stopModalities.get(st.stop_id).add(mod);
    }
  }

  // 4. Parse GTFS stops.txt -> separate station nodes per modality + entrance gates
  const rawStopToNodeIds = new Map();
  const rawStops = gtfsFiles.stops ? parseCsv(gtfsFiles.stops) : [];

  for (const s of rawStops) {
    const lat = parseFloat(s.stop_lat);
    const lng = parseFloat(s.stop_lon);
    if (!s.stop_id || Number.isNaN(lat) || Number.isNaN(lng)) continue;

    const locationType = Number(s.location_type || 0);
    // location_type === 2 -> GTFS entrance/exit gate node (handled in pathways pass below)
    if (locationType === 2) continue;

    const inferredSet = stopModalities.get(s.stop_id);
    const explicitTags = classifyOsmTags({ name: s.stop_name, station: s.vehicle_type });
    const modalities = inferredSet && inferredSet.size > 0
      ? Array.from(inferredSet)
      : [explicitTags?.modality_class || MODALITY_CLASS.MAINLINE_RAIL];

    // CRITICAL: If a single GTFS stop_id somehow serves BOTH Metro & Rail routes,
    // emit SEPARATE station nodes with distinct modality-scoped station_ids.
    const nodeIds = [];
    for (const mod of modalities) {
      if (mod === MODALITY_CLASS.ROAD || mod === MODALITY_CLASS.WALK) continue;
      const nodeId = makeStationNodeId('india_gtfs', s.stop_id, mod);
      stationsById.set(nodeId, {
        station_id: nodeId,
        name: s.stop_name || s.stop_id,
        code: s.stop_code || null,
        modality_class: mod,
        source: 'india_gtfs',
        source_stop_id: s.stop_id,
        gtfs_version: gtfsVersion,
        parent_station_id: s.parent_station ? makeStationNodeId('india_gtfs', s.parent_station, mod) : null,
        city: s.stop_desc || null,
        latitude: lat,
        longitude: lng,
        is_verified: true,
        metadata: {
          location_type: locationType,
          wheelchair_boarding: s.wheelchair_boarding ? Number(s.wheelchair_boarding) : null,
        },
      });
      nodeIds.push(nodeId);
    }
    rawStopToNodeIds.set(s.stop_id, nodeIds);
  }

  // Register GTFS entrance/exit stops (location_type = 2) as station gates
  const rawStopCoords = new Map(
    rawStops
      .map((s) => [s.stop_id, { lat: parseFloat(s.stop_lat), lng: parseFloat(s.stop_lon), name: s.stop_name, parent: s.parent_station }])
      .filter(([, v]) => !Number.isNaN(v.lat) && !Number.isNaN(v.lng))
  );

  for (const s of rawStops) {
    if (Number(s.location_type || 0) !== 2) continue;
    const lat = parseFloat(s.stop_lat);
    const lng = parseFloat(s.stop_lon);
    if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
    const parentNodeIds = rawStopToNodeIds.get(s.parent_station) || [];
    for (const parentId of parentNodeIds) {
      const gateId = `gate:india_gtfs:${s.stop_id}:${parentId}`;
      gatesById.set(gateId, {
        gate_id: gateId,
        station_id: parentId,
        name: s.stop_name || s.stop_id,
        code: s.stop_code || null,
        pathway_mode: 1,
        walk_distance_m: null,
        walk_duration_sec: null,
        is_accessible: s.wheelchair_boarding === '1',
        latitude: lat,
        longitude: lng,
        metadata: { source: 'india_gtfs' },
      });
    }
  }

  // 5. Parse GTFS pathways.txt (station-exit walking times/lengths)
  if (gtfsFiles.pathways) {
    for (const p of parseCsv(gtfsFiles.pathways)) {
      const fromNodes = rawStopToNodeIds.get(p.from_stop_id) || [];
      const toNodes = rawStopToNodeIds.get(p.to_stop_id) || [];
      const traversalSec = p.traversal_time !== '' ? Number(p.traversal_time) : null;
      const lengthM = p.length !== '' ? Number(p.length) : null;
      const mode = p.pathway_mode !== '' ? Number(p.pathway_mode) : 1;

      // Update gate metadata if one endpoint is an entrance stop
      const fromMeta = rawStopCoords.get(p.from_stop_id);
      const toMeta = rawStopCoords.get(p.to_stop_id);
      for (const targetStationId of [...fromNodes, ...toNodes]) {
        const gateKeyA = `gate:india_gtfs:${p.from_stop_id}:${targetStationId}`;
        const gateKeyB = `gate:india_gtfs:${p.to_stop_id}:${targetStationId}`;
        if (gatesById.has(gateKeyA)) {
          gatesById.set(gateKeyA, {
            ...gatesById.get(gateKeyA),
            pathway_mode: mode,
            walk_distance_m: lengthM ?? gatesById.get(gateKeyA).walk_distance_m,
            walk_duration_sec: traversalSec ?? gatesById.get(gateKeyA).walk_duration_sec,
          });
        }
        if (gatesById.has(gateKeyB)) {
          gatesById.set(gateKeyB, {
            ...gatesById.get(gateKeyB),
            pathway_mode: mode,
            walk_distance_m: lengthM ?? gatesById.get(gateKeyB).walk_distance_m,
            walk_duration_sec: traversalSec ?? gatesById.get(gateKeyB).walk_duration_sec,
          });
        }
      }

      // If pathway connects two different station nodes, store explicit WALK transfer edge
      for (const fid of fromNodes) {
        for (const tid of toNodes) {
          if (fid === tid) continue;
          const fromNode = stationsById.get(fid);
          const toNode = stationsById.get(tid);
          if (!fromNode || !toNode) continue;
          addTransfer(
            buildWalkTransferEdge(fromNode, toNode, {
              walk_distance_m: lengthM,
              walk_duration_sec: traversalSec,
              is_bidirectional: p.is_bidirectional !== '0',
              source: 'gtfs_pathways',
            })
          );
        }
      }

      // Avoid unused warning for raw metadata lookup
      void fromMeta;
      void toMeta;
    }
  }

  // 6. Parse GTFS transfers.txt -> explicit WALK transfer edges
  if (gtfsFiles.transfers) {
    for (const tr of parseCsv(gtfsFiles.transfers)) {
      const fromIds = rawStopToNodeIds.get(tr.from_stop_id) || [];
      const toIds = rawStopToNodeIds.get(tr.to_stop_id) || [];
      const minTransferSec = tr.min_transfer_time !== '' ? Number(tr.min_transfer_time) : null;
      const transferType = tr.transfer_type !== '' ? Number(tr.transfer_type) : 2;

      for (const fid of fromIds) {
        for (const tid of toIds) {
          if (fid === tid) continue;
          const fromNode = stationsById.get(fid);
          const toNode = stationsById.get(tid);
          if (!fromNode || !toNode) continue;
          addTransfer(
            buildWalkTransferEdge(fromNode, toNode, {
              walk_duration_sec: minTransferSec,
              transfer_type: transferType,
              source: 'gtfs_transfers',
            })
          );
        }
      }
    }
  }

  // 7. Parse Bharatlas GeoJSON public transport stops layer (OSM/GTFS tagged)
  if (bharatlasGeoJson && Array.isArray(bharatlasGeoJson.features)) {
    const pendingEntrances = [];

    for (const f of bharatlasGeoJson.features) {
      const coords = f.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const [lng, lat] = coords;
      if (Number.isNaN(lat) || Number.isNaN(lng)) continue;

      const props = f.properties || {};
      const cls = classifyOsmTags(props);
      if (!cls || cls.modality_class === MODALITY_CLASS.WALK || cls.modality_class === MODALITY_CLASS.ROAD) {
        continue;
      }

      const rawId = String(props.id || props.osm_id || props.stop_id || `${lat.toFixed(5)}_${lng.toFixed(5)}`);
      if (cls.isEntrance) {
        pendingEntrances.push({ rawId, lat, lng, props, modality: cls.modality_class });
        continue;
      }

      const nodeId = makeStationNodeId('bharatlas', rawId, cls.modality_class);
      stationsById.set(nodeId, {
        station_id: nodeId,
        name: props.name || props.stop_name || `Station ${rawId}`,
        code: props.ref || props.code || null,
        modality_class: cls.modality_class,
        source: 'bharatlas',
        source_stop_id: rawId,
        gtfs_version: gtfsVersion,
        parent_station_id: null,
        city: props.city || props['addr:city'] || null,
        latitude: lat,
        longitude: lng,
        is_verified: true,
        metadata: {
          network: props.network || null,
          operator: props.operator || null,
          station_tag: props.station || null,
          railway_tag: props.railway || null,
        },
      });
    }

    // Attach subway_entrance gates to the closest METRO station within 350m
    const metroStations = Array.from(stationsById.values()).filter(
      (s) => s.modality_class === MODALITY_CLASS.METRO
    );
    for (const ent of pendingEntrances) {
      let best = null;
      let bestDist = Infinity;
      for (const ms of metroStations) {
        const d = distanceM(ent.lat, ent.lng, ms.latitude, ms.longitude);
        if (d < bestDist && d <= 350) {
          bestDist = d;
          best = ms;
        }
      }
      if (!best) continue;
      const gateId = `gate:bharatlas:${ent.rawId}`;
      gatesById.set(gateId, {
        gate_id: gateId,
        station_id: best.station_id,
        name: ent.props.name || ent.props.ref || `Gate ${ent.rawId}`,
        code: ent.props.ref || null,
        pathway_mode: 1,
        walk_distance_m: Math.round(bestDist),
        walk_duration_sec: Math.max(30, Math.round(bestDist / 1.25)),
        is_accessible: String(ent.props.wheelchair || '').toLowerCase() === 'yes',
        latitude: ent.lat,
        longitude: ent.lng,
        metadata: { railway: 'subway_entrance', source: 'bharatlas' },
      });
    }
  }

  // 8. Auto-link co-located DIFFERENT-modality hubs within autoLinkRadiusM
  //    using EXPLICIT WALK transfer edges (never merging nodes!).
  const allStations = Array.from(stationsById.values());
  for (let i = 0; i < allStations.length; i++) {
    for (let j = i + 1; j < allStations.length; j++) {
      const a = allStations[i];
      const b = allStations[j];
      const check = validateCoLocatedNodes(a, b);
      if (!check.requiresWalkTransfer) continue;

      const d = distanceM(a.latitude, a.longitude, b.latitude, b.longitude);
      if (d <= autoLinkRadiusM) {
        addTransfer(
          buildWalkTransferEdge(a, b, {
            source: 'auto_colocated_walk_link',
            is_bidirectional: true,
          })
        );
      }
    }
  }

  return {
    gtfs_version: gtfsVersion,
    stations: allStations,
    gates: Array.from(gatesById.values()),
    routes: Array.from(routesById.values()),
    transfers: Array.from(transfersByKey.values()),
  };
}

/** Generates idempotent SQL UPSERT statements compatible with Supabase / PostGIS. */
export function generateSeedSql(bundle) {
  const lines = [
    `-- YatraAlert v2.0 Transit Seed (${bundle.gtfs_version})`,
    'BEGIN;',
    `INSERT INTO transit_gtfs_versions (version_tag, source_name, station_count, transfer_count) VALUES (${sqlStr(bundle.gtfs_version)}, 'india_gtfs+bharatlas', ${bundle.stations.length}, ${bundle.transfers.length}) ON CONFLICT (version_tag) DO UPDATE SET station_count = EXCLUDED.station_count, transfer_count = EXCLUDED.transfer_count, ingested_at = now();`,
  ];

  for (const s of bundle.stations) {
    lines.push(
      `INSERT INTO transit_stations (station_id, name, code, modality_class, source, source_stop_id, gtfs_version, parent_station_id, city, latitude, longitude, geom, is_verified, metadata) VALUES (${sqlStr(s.station_id)}, ${sqlStr(s.name)}, ${sqlStr(s.code)}, ${sqlStr(s.modality_class)}::modality_class, ${sqlStr(s.source)}, ${sqlStr(s.source_stop_id)}, ${sqlStr(s.gtfs_version)}, ${sqlStr(s.parent_station_id)}, ${sqlStr(s.city)}, ${s.latitude}, ${s.longitude}, ST_SetSRID(ST_MakePoint(${s.longitude}, ${s.latitude}), 4326), ${s.is_verified ? 'true' : 'false'}, ${sqlJson(s.metadata)}) ON CONFLICT (station_id) DO UPDATE SET name = EXCLUDED.name, latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, geom = EXCLUDED.geom, gtfs_version = EXCLUDED.gtfs_version, metadata = EXCLUDED.metadata, updated_at = now();`
    );
  }

  for (const g of bundle.gates) {
    lines.push(
      `INSERT INTO transit_station_gates (gate_id, station_id, name, code, pathway_mode, walk_distance_m, walk_duration_sec, is_accessible, latitude, longitude, geom, metadata) VALUES (${sqlStr(g.gate_id)}, ${sqlStr(g.station_id)}, ${sqlStr(g.name)}, ${sqlStr(g.code)}, ${g.pathway_mode ?? 'NULL'}, ${g.walk_distance_m ?? 'NULL'}, ${g.walk_duration_sec ?? 'NULL'}, ${g.is_accessible ? 'true' : 'false'}, ${g.latitude}, ${g.longitude}, ST_SetSRID(ST_MakePoint(${g.longitude}, ${g.latitude}), 4326), ${sqlJson(g.metadata)}) ON CONFLICT (gate_id) DO UPDATE SET name = EXCLUDED.name, walk_distance_m = EXCLUDED.walk_distance_m, walk_duration_sec = EXCLUDED.walk_duration_sec, metadata = EXCLUDED.metadata;`
    );
  }

  for (const r of bundle.routes) {
    lines.push(
      `INSERT INTO transit_routes (route_id, source, source_route_id, agency_name, short_name, long_name, gtfs_route_type, modality_class, gtfs_version, metadata) VALUES (${sqlStr(r.route_id)}, ${sqlStr(r.source)}, ${sqlStr(r.source_route_id)}, ${sqlStr(r.agency_name)}, ${sqlStr(r.short_name)}, ${sqlStr(r.long_name)}, ${r.gtfs_route_type ?? 'NULL'}, ${sqlStr(r.modality_class)}::modality_class, ${sqlStr(r.gtfs_version)}, ${sqlJson(r.metadata)}) ON CONFLICT (route_id) DO UPDATE SET long_name = EXCLUDED.long_name, modality_class = EXCLUDED.modality_class, gtfs_version = EXCLUDED.gtfs_version;`
    );
  }

  for (const t of bundle.transfers) {
    lines.push(
      `INSERT INTO transit_transfers (from_station_id, to_station_id, from_modality, to_modality, transfer_modality, walk_distance_m, walk_duration_sec, from_gate_id, to_gate_id, transfer_type, is_bidirectional, source) VALUES (${sqlStr(t.from_station_id)}, ${sqlStr(t.to_station_id)}, ${sqlStr(t.from_modality)}::modality_class, ${sqlStr(t.to_modality)}::modality_class, 'WALK'::modality_class, ${t.walk_distance_m}, ${t.walk_duration_sec}, ${sqlStr(t.from_gate_id)}, ${sqlStr(t.to_gate_id)}, ${t.transfer_type}, ${t.is_bidirectional ? 'true' : 'false'}, ${sqlStr(t.source)}) ON CONFLICT (from_station_id, to_station_id, source) DO UPDATE SET walk_distance_m = EXCLUDED.walk_distance_m, walk_duration_sec = EXCLUDED.walk_duration_sec;`
    );
  }

  lines.push('COMMIT;');
  return lines.join('\n') + '\n';
}

function readOptionalFile(dir, name) {
  const full = path.join(dir, name);
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dry-run') args.dryRun = true;
    else if (token.startsWith('--') && argv[i + 1]) {
      args[token.slice(2)] = argv[++i];
    }
  }
  return args;
}

async function runCli() {
  const args = parseArgs(process.argv.slice(2));
  if (!args['gtfs-dir'] && !args.bharatlas) {
    console.error('Usage: node ingest_transit_data.mjs [--gtfs-dir <dir>] [--bharatlas <file|url>] [--gtfs-version <tag>] [--emit-sql <out.sql>] [--dry-run]');
    process.exit(1);
  }

  const gtfsFiles = {};
  if (args['gtfs-dir']) {
    for (const key of ['agency', 'routes', 'trips', 'stop_times', 'stops', 'pathways', 'transfers']) {
      const content = readOptionalFile(args['gtfs-dir'], `${key}.txt`);
      if (content) gtfsFiles[key] = content;
    }
  }

  let bharatlasGeoJson = null;
  if (args.bharatlas) {
    if (/^https?:\/\//i.test(args.bharatlas)) {
      const res = await fetch(args.bharatlas);
      if (!res.ok) throw new Error(`Failed to fetch Bharatlas layer: HTTP ${res.status}`);
      bharatlasGeoJson = await res.json();
    } else {
      bharatlasGeoJson = JSON.parse(fs.readFileSync(args.bharatlas, 'utf8'));
    }
  }

  const bundle = ingestTransitBundle({
    gtfsFiles,
    bharatlasGeoJson,
    gtfsVersion: args['gtfs-version'] || `v2-${new Date().toISOString().slice(0, 10)}`,
  });

  console.log(
    JSON.stringify(
      {
        gtfs_version: bundle.gtfs_version,
        stations: bundle.stations.length,
        gates: bundle.gates.length,
        routes: bundle.routes.length,
        transfers: bundle.transfers.length,
      },
      null,
      2
    )
  );

  if (args['emit-sql']) {
    fs.mkdirSync(path.dirname(args['emit-sql']), { recursive: true });
    fs.writeFileSync(args['emit-sql'], generateSeedSql(bundle), 'utf8');
    console.log(`SQL seed written to ${args['emit-sql']}`);
  }

  if (!args.dryRun && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const base = process.env.SUPABASE_URL.replace(/\/$/, '');
    const headers = {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    };
    const upsertBatch = async (table, rows, batchSize = 250) => {
      for (let i = 0; i < rows.length; i += batchSize) {
        const chunk = rows.slice(i, i + batchSize);
        const res = await fetch(`${base}/rest/v1/${table}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(chunk),
        });
        if (!res.ok) {
          throw new Error(`Upsert ${table} failed (HTTP ${res.status}): ${await res.text()}`);
        }
      }
    };
    await upsertBatch('transit_routes', bundle.routes);
    await upsertBatch(
      'transit_stations',
      bundle.stations.map((s) => ({
        ...s,
        geom: `SRID=4326;POINT(${s.longitude} ${s.latitude})`,
      }))
    );
    await upsertBatch(
      'transit_station_gates',
      bundle.gates.map((g) => ({
        ...g,
        geom: `SRID=4326;POINT(${g.longitude} ${g.latitude})`,
      }))
    );
    await upsertBatch('transit_transfers', bundle.transfers);
    console.log('Uploaded bundle to Supabase PostGIS successfully.');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
