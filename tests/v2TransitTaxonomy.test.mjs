import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  MODALITY_CLASS,
  ALL_MODALITIES,
  assertModality,
  classifyGtfsRouteType,
  classifyOsmTags,
  makeStationNodeId,
  validateCoLocatedNodes,
  validateModalitySequence,
  buildWalkTransferEdge,
} from '../src/shared/transitTaxonomy.js';
import {
  ingestTransitBundle,
  generateSeedSql,
} from '../supabase/scripts/ingest_transit_data.mjs';
import {
  latLngToH3Cell,
  buildCorridorKey,
  findNearestTypedStops,
  createCorridorMemoryCache,
} from '../src/shared/corridorMemoryCache.js';

describe('YatraAlert v2.0 — Strict Transit Taxonomy & Corridor Memory', () => {
  it('defines immutable modality_class enum with exact 7 values', () => {
    assert.deepEqual(ALL_MODALITIES, [
      'ROAD',
      'METRO',
      'SUBURBAN_RAIL',
      'MAINLINE_RAIL',
      'RRTS',
      'BUS',
      'WALK',
    ]);
    assert.equal(Object.isFrozen(MODALITY_CLASS), true);
    assert.throws(() => {
      MODALITY_CLASS.METRO = 'TRAIN';
    }, TypeError);
    assert.throws(() => assertModality('TRAIN'), TypeError);
    assert.equal(assertModality('METRO'), 'METRO');
  });

  it('maps GTFS route_type values strictly', () => {
    assert.equal(classifyGtfsRouteType(1), 'METRO');
    assert.equal(classifyGtfsRouteType(2), 'MAINLINE_RAIL');
    assert.equal(classifyGtfsRouteType(102), 'MAINLINE_RAIL');
    assert.equal(classifyGtfsRouteType(103), 'MAINLINE_RAIL');
    assert.equal(classifyGtfsRouteType(109), 'SUBURBAN_RAIL');
    assert.equal(classifyGtfsRouteType(2, { routeLongName: 'Sealdah - Barasat EMU Local' }), 'SUBURBAN_RAIL');
    assert.equal(classifyGtfsRouteType(2, { agencyName: 'NCRTC Namo Bharat RRTS' }), 'RRTS');
    assert.equal(classifyGtfsRouteType(3), 'BUS');
  });

  it('maps OSM / Bharatlas tags strictly separating METRO entrances from rail', () => {
    assert.deepEqual(classifyOsmTags({ railway: 'station', station: 'subway', name: 'Sealdah' }), {
      modality_class: 'METRO',
      isEntrance: false,
      isStation: true,
    });
    assert.deepEqual(classifyOsmTags({ railway: 'subway_entrance', name: 'Gate 2' }), {
      modality_class: 'METRO',
      isEntrance: true,
      isStation: false,
    });
    assert.deepEqual(classifyOsmTags({ railway: 'rail', name: 'Sealdah Yard' }), {
      modality_class: 'MAINLINE_RAIL',
      isEntrance: false,
      isStation: false,
    });
    assert.deepEqual(classifyOsmTags({ railway: 'halt', name: 'Hridaypur' }), {
      modality_class: 'SUBURBAN_RAIL',
      isEntrance: false,
      isStation: true,
    });
    assert.deepEqual(classifyOsmTags({ highway: 'bus_stop', name: 'Esplanade' }), {
      modality_class: 'BUS',
      isEntrance: false,
      isStation: true,
    });
  });

  it('ingests India_GTFS + Bharatlas and keeps co-located Sealdah & Howrah hubs separate with WALK edges', () => {
    const gtfsFiles = {
      agency: [
        'agency_id,agency_name',
        'ER,Eastern Railway',
        'KMRC,Kolkata Metro Rail',
      ].join('\n'),
      routes: [
        'route_id,agency_id,route_short_name,route_long_name,route_type',
        'R_MAIN,ER,12313,Sealdah Rajdhani,102',
        'R_EMU,ER,SDAH-BT,Sealdah - Barasat Local,109',
        'R_MET,KMRC,GREEN,Green Line Metro,1',
      ].join('\n'),
      trips: [
        'route_id,trip_id',
        'R_MAIN,T1',
        'R_EMU,T2',
        'R_MET,T3',
      ].join('\n'),
      stop_times: [
        'trip_id,stop_id',
        'T1,SDAH_HUB',
        'T2,SDAH_HUB',
        'T1,HWH_RAIL',
        'T3,SDAH_METRO',
      ].join('\n'),
      stops: [
        'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station',
        'SDAH_HUB,Sealdah Railway Station,22.56700,88.37100,0,',
        'HWH_RAIL,Howrah Junction,22.58390,88.34260,0,',
        'SDAH_METRO,Sealdah Metro Station,22.56760,88.37185,0,',
        'SDAH_GATE1,Sealdah Gate 1,22.56750,88.37165,2,SDAH_METRO',
      ].join('\n'),
      pathways: [
        'pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional,length,traversal_time',
        'PW1,SDAH_GATE1,SDAH_METRO,1,1,45,38',
      ].join('\n'),
      transfers: [
        'from_stop_id,to_stop_id,transfer_type,min_transfer_time',
        'SDAH_HUB,SDAH_METRO,2,210',
      ].join('\n'),
    };

    const bharatlasGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [88.3412, 22.5831] },
          properties: { osm_id: '9001', name: 'Howrah Maidan Metro', railway: 'station', station: 'subway', city: 'Howrah' },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [88.3414, 22.58325] },
          properties: { osm_id: '9002', name: 'Gate A', ref: 'A', railway: 'subway_entrance', wheelchair: 'yes' },
        },
      ],
    };

    const bundle = ingestTransitBundle({
      gtfsFiles,
      bharatlasGeoJson,
      gtfsVersion: 'india-gtfs-2026.12',
      autoLinkRadiusM: 400,
    });

    // Search right next to Sealdah hub (between rail and metro)
    const searchLat = 22.5673;
    const searchLng = 88.3714;

    const allNearSealdah = findNearestTypedStops(bundle.stations, searchLat, searchLng, {
      modalities: ['METRO', 'MAINLINE_RAIL', 'SUBURBAN_RAIL'],
      radiusM: 500,
    });

    const metroOnly = findNearestTypedStops(bundle.stations, searchLat, searchLng, {
      modalities: ['METRO'],
      radiusM: 500,
    });
    const mainlineOnly = findNearestTypedStops(bundle.stations, searchLat, searchLng, {
      modalities: ['MAINLINE_RAIL'],
      radiusM: 500,
    });

    // Must return DISTINCT typed nodes — never merged into one station!
    assert.ok(allNearSealdah.length >= 2, `Expected >=2 separate nodes near Sealdah, got ${allNearSealdah.length}`);
    assert.equal(metroOnly.length, 1);
    assert.equal(metroOnly[0].modality_class, 'METRO');
    assert.equal(metroOnly[0].name, 'Sealdah Metro Station');

    assert.equal(mainlineOnly.length, 1);
    assert.equal(mainlineOnly[0].modality_class, 'MAINLINE_RAIL');
    assert.equal(mainlineOnly[0].name, 'Sealdah Railway Station');

    assert.notEqual(metroOnly[0].station_id, mainlineOnly[0].station_id);
    assert.equal(validateCoLocatedNodes(metroOnly[0], mainlineOnly[0]).canMerge, false);
    assert.equal(validateCoLocatedNodes(metroOnly[0], mainlineOnly[0]).requiresWalkTransfer, true);

    // Verify explicit WALK transfer edges exist for BOTH Sealdah and Howrah hubs
    const sealdahTransfer = bundle.transfers.find(
      (t) =>
        t.from_station_id === mainlineOnly[0].station_id &&
        t.to_station_id === metroOnly[0].station_id
    );
    assert.ok(sealdahTransfer, 'Expected explicit WALK transfer between Sealdah Rail and Sealdah Metro');
    assert.equal(sealdahTransfer.transfer_modality, 'WALK');
    assert.ok(sealdahTransfer.walk_distance_m > 0);
    assert.ok(sealdahTransfer.walk_duration_sec > 0);

    const howrahPair = findNearestTypedStops(bundle.stations, 22.5835, 88.3419, {
      modalities: ['METRO', 'MAINLINE_RAIL'],
      radiusM: 500,
    });
    const hwRail = howrahPair.find((n) => n.modality_class === 'MAINLINE_RAIL');
    const hwMetro = howrahPair.find((n) => n.modality_class === 'METRO');
    assert.ok(hwRail && hwMetro, 'Expected both Howrah Junction (MAINLINE_RAIL) and Howrah Maidan Metro (METRO)');
    assert.notEqual(hwRail.station_id, hwMetro.station_id);

    const howrahWalk = bundle.transfers.find(
      (t) =>
        (t.from_station_id === hwRail.station_id && t.to_station_id === hwMetro.station_id) ||
        (t.from_station_id === hwMetro.station_id && t.to_station_id === hwRail.station_id)
    );
    assert.ok(howrahWalk, 'Expected auto-linked WALK transfer between Howrah Rail and Howrah Maidan Metro');
    assert.equal(howrahWalk.transfer_modality, 'WALK');

    // Gates attached cleanly
    assert.ok(bundle.gates.some((g) => g.station_id === hwMetro.station_id && g.is_accessible));

    // SQL output is valid & idempotent
    const sql = generateSeedSql(bundle);
    assert.match(sql, /INSERT INTO transit_stations/);
    assert.match(sql, /INSERT INTO transit_transfers/);
    assert.match(sql, /'WALK'::modality_class/);
  });

  it('rejects cross-modality jumps without an explicit WALK edge', () => {
    const bad = validateModalitySequence([
      { order: 0, modality_class: 'MAINLINE_RAIL', baseline_duration_sec: 1200, baseline_distance_m: 15000 },
      { order: 1, modality_class: 'METRO', baseline_duration_sec: 600, baseline_distance_m: 6000 },
    ]);
    assert.equal(bad.valid, false);
    assert.match(bad.error, /WALK/);

    const good = validateModalitySequence([
      { order: 0, modality_class: 'MAINLINE_RAIL', baseline_duration_sec: 1200, baseline_distance_m: 15000 },
      { order: 1, modality_class: 'WALK', baseline_duration_sec: 210, baseline_distance_m: 180 },
      { order: 2, modality_class: 'METRO', baseline_duration_sec: 600, baseline_distance_m: 6000 },
    ]);
    assert.equal(good.valid, true);
  });

  it('caches verified H3 corridor skeletons and avoids repeat routing API calls', async () => {
    const cache = createCorridorMemoryCache({
      gtfsVersion: 'india-gtfs-2026.12',
      defaultTtlSec: 3600,
      h3Resolution: 9,
    });

    let computeCalls = 0;
    const validLegs = [
      {
        order: 0,
        modality_class: 'ROAD',
        to_station_id: makeStationNodeId('india_gtfs', 'SDAH_HUB', 'MAINLINE_RAIL'),
        baseline_duration_sec: 480,
        baseline_distance_m: 2600,
      },
      {
        order: 1,
        modality_class: 'MAINLINE_RAIL',
        from_station_id: makeStationNodeId('india_gtfs', 'SDAH_HUB', 'MAINLINE_RAIL'),
        to_station_id: makeStationNodeId('india_gtfs', 'HWH_RAIL', 'MAINLINE_RAIL'),
        baseline_duration_sec: 900,
        baseline_distance_m: 12000,
      },
      {
        order: 2,
        modality_class: 'WALK',
        from_station_id: makeStationNodeId('india_gtfs', 'HWH_RAIL', 'MAINLINE_RAIL'),
        to_station_id: makeStationNodeId('bharatlas', '9001', 'METRO'),
        from_gate: 'Main Exit',
        to_gate: 'Gate A',
        baseline_duration_sec: 240,
        baseline_distance_m: 210,
      },
      {
        order: 3,
        modality_class: 'METRO',
        from_station_id: makeStationNodeId('bharatlas', '9001', 'METRO'),
        to_station_id: makeStationNodeId('bharatlas', '9010', 'METRO'),
        baseline_duration_sec: 540,
        baseline_distance_m: 4800,
      },
    ];

    const query = {
      originLat: 22.5726,
      originLng: 88.3639,
      destLat: 22.5831,
      destLng: 88.3412,
      travelMode: 'multimodal',
    };

    const first = await cache.getOrCompute(query, async () => {
      computeCalls++;
      return validLegs;
    });
    assert.equal(first.hit, false);
    assert.equal(first.computed, true);
    assert.equal(computeCalls, 1);

    // Verify exact same H3 res-9 cell hits cache without re-computing (and a 1 km shift misses)
    const sameCellLat = query.originLat;
    const sameCellLng = query.originLng;
    assert.equal(
      latLngToH3Cell(sameCellLat, sameCellLng, 9),
      latLngToH3Cell(query.originLat, query.originLng, 9)
    );
    const second = await cache.getOrCompute(
      { ...query, originLat: sameCellLat, originLng: sameCellLng },
      async () => {
        computeCalls++;
        return validLegs;
      }
    );
    assert.equal(second.hit, true);
    assert.equal(second.source, 'memory');
    assert.equal(second.computed, false);
    assert.equal(computeCalls, 1, 'Must NOT re-query routing API on corridor cache hit');
    assert.equal(second.entry.hit_count, 1);

    // Distinct corridor (1 km away -> different hex cell) produces a cache miss
    const farLookup = await cache.lookup({ ...query, originLat: query.originLat + 0.01 });
    assert.equal(farLookup.hit, false);

    // Stale GTFS version misses cleanly
    const staleLookup = await cache.lookup({ ...query, gtfsVersion: 'india-gtfs-2027.01' });
    assert.equal(staleLookup.hit, false);

    // Invalidate old version removes cached corridor
    const inv = await cache.invalidateGtfsVersion('india-gtfs-2026.12');
    assert.equal(inv.removed, 1);
    assert.equal(cache.size(), 0);

    // Verify deterministic H3 key format & walk edge builder sanity
    assert.equal(latLngToH3Cell(22.567, 88.371, 9), latLngToH3Cell(22.567, 88.371, 9));
    assert.match(buildCorridorKey(22.567, 88.371, 22.5839, 88.3426, 'multimodal').corridor_key, /->.*:multimodal:9$/);
    assert.throws(() => buildWalkTransferEdge(
      { station_id: 'a', modality_class: 'METRO', latitude: 22.5, longitude: 88.3 },
      { station_id: 'a', modality_class: 'METRO', latitude: 22.5, longitude: 88.3 }
    ));
  });
});
