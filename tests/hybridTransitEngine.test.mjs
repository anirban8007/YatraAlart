import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { MODALITY_CLASS, makeStationNodeId } from '../src/shared/transitTaxonomy.js';
import { createCorridorMemoryCache } from '../src/shared/corridorMemoryCache.js';
import {
  deterministicHardValidate,
  rankValidCandidates,
  verifyAndNarrateWithGemini,
} from '../src/shared/geminiTransitVerifier.js';
import { planHybridTransitRoute } from '../src/shared/hybridTransitEngine.js';

const VERIFIED_STATIONS = [
  {
    station_id: makeStationNodeId('india_gtfs', 'DUM_METRO', MODALITY_CLASS.METRO),
    name: 'Dum Dum Metro',
    modality_class: MODALITY_CLASS.METRO,
    latitude: 22.6407,
    longitude: 88.3931,
    is_verified: true,
    metadata: { line_name: 'Blue Line', line_color: '#0057B8' },
  },
  {
    station_id: makeStationNodeId('india_gtfs', 'ESP_METRO', MODALITY_CLASS.METRO),
    name: 'Esplanade Metro',
    modality_class: MODALITY_CLASS.METRO,
    latitude: 22.5646,
    longitude: 88.3516,
    is_verified: true,
    metadata: { line_name: 'Blue Line', line_color: '#0057B8' },
  },
  {
    station_id: makeStationNodeId('india_gtfs', 'SDAH_RAIL', MODALITY_CLASS.MAINLINE_RAIL),
    name: 'Sealdah Railway Station',
    modality_class: MODALITY_CLASS.MAINLINE_RAIL,
    latitude: 22.5670,
    longitude: 88.3710,
    is_verified: true,
  },
  {
    station_id: makeStationNodeId('india_gtfs', 'SDAH_METRO', MODALITY_CLASS.METRO),
    name: 'Sealdah Metro',
    modality_class: MODALITY_CLASS.METRO,
    latitude: 22.5676,
    longitude: 88.3719,
    is_verified: true,
    metadata: { line_name: 'Green Line', line_color: '#009E49' },
  },
  {
    station_id: makeStationNodeId('india_gtfs', 'BT_SUB', MODALITY_CLASS.SUBURBAN_RAIL),
    name: 'Barasat Junction',
    modality_class: MODALITY_CLASS.SUBURBAN_RAIL,
    latitude: 22.7242,
    longitude: 88.4834,
    is_verified: true,
  },
  {
    station_id: makeStationNodeId('india_gtfs', 'SDAH_SUB', MODALITY_CLASS.SUBURBAN_RAIL),
    name: 'Sealdah Local',
    modality_class: MODALITY_CLASS.SUBURBAN_RAIL,
    latitude: 22.5671,
    longitude: 88.3711,
    is_verified: true,
  },
];

const VERIFIED_GATES = [
  {
    gate_id: 'gate:esp:4',
    station_id: VERIFIED_STATIONS[1].station_id,
    name: 'Gate 4',
    code: '4',
    latitude: 22.5651,
    longitude: 88.3522,
  },
];

const VERIFIED_TRANSFERS = [
  {
    from_station_id: VERIFIED_STATIONS[5].station_id, // Sealdah Local (SUBURBAN_RAIL)
    to_station_id: VERIFIED_STATIONS[3].station_id, // Sealdah Metro (METRO)
    from_modality: MODALITY_CLASS.SUBURBAN_RAIL,
    to_modality: MODALITY_CLASS.METRO,
    transfer_modality: MODALITY_CLASS.WALK,
    walk_distance_m: 180,
    walk_duration_sec: 190,
    from_gate_id: 'Platform 1 Exit',
    to_gate_id: 'Green Line Gate 1',
    source: 'gtfs_transfers',
  },
];

describe('Hybrid Neuro-Symbolic Transit Engine (v2.0)', () => {
  it('hard-rejects merged METRO+TRAIN legs, modality mismatches, missing WALK transfers, and fake station IDs', () => {
    const candidates = [
      // 1. Invalid: explicitly merged METRO + TRAIN flag
      {
        candidate_id: 'bad_merged_flag',
        legs: [
          {
            order: 1,
            modality_class: 'METRO',
            mixed_modalities: true,
            from_station_id: VERIFIED_STATIONS[0].station_id,
            to_station_id: VERIFIED_STATIONS[1].station_id,
            baseline_duration_sec: 900,
            baseline_distance_m: 9000,
          },
        ],
      },
      // 2. Invalid: METRO leg using MAINLINE_RAIL station node
      {
        candidate_id: 'bad_station_modality',
        legs: [
          {
            order: 1,
            modality_class: 'METRO',
            from_station_id: VERIFIED_STATIONS[2].station_id, // Sealdah RAIL!
            to_station_id: VERIFIED_STATIONS[1].station_id,
            baseline_duration_sec: 600,
            baseline_distance_m: 4000,
          },
        ],
      },
      // 3. Invalid: conflicting vehicle_type ("HEAVY_RAIL" on METRO leg)
      {
        candidate_id: 'bad_vehicle_conflict',
        legs: [
          {
            order: 1,
            modality_class: 'METRO',
            vehicle_type: 'HEAVY_RAIL',
            from_station_id: VERIFIED_STATIONS[0].station_id,
            to_station_id: VERIFIED_STATIONS[1].station_id,
            baseline_duration_sec: 900,
            baseline_distance_m: 9000,
          },
        ],
      },
      // 4. Invalid: jumps SUBURBAN_RAIL -> METRO without explicit WALK transfer
      {
        candidate_id: 'bad_missing_walk',
        legs: [
          {
            order: 1,
            modality_class: 'SUBURBAN_RAIL',
            from_station_id: VERIFIED_STATIONS[4].station_id,
            to_station_id: VERIFIED_STATIONS[5].station_id,
            baseline_duration_sec: 1800,
            baseline_distance_m: 22000,
          },
          {
            order: 2,
            modality_class: 'METRO',
            from_station_id: VERIFIED_STATIONS[3].station_id,
            to_station_id: VERIFIED_STATIONS[1].station_id,
            baseline_duration_sec: 600,
            baseline_distance_m: 4000,
          },
        ],
      },
      // 5. Invalid: hallucinated station_id not in DB
      {
        candidate_id: 'bad_fake_station',
        legs: [
          {
            order: 1,
            modality_class: 'METRO',
            from_station_id: 'metro:hallucinated:FAKE_999',
            to_station_id: VERIFIED_STATIONS[1].station_id,
            baseline_duration_sec: 900,
            baseline_distance_m: 9000,
          },
        ],
      },
      // 6. VALID strictly typed itinerary
      {
        candidate_id: 'good_metro_trip',
        legs: [
          { order: 1, modality_class: 'ROAD', to_station_id: VERIFIED_STATIONS[0].station_id, to_station_name: 'Dum Dum Metro', baseline_duration_sec: 480, baseline_distance_m: 3800 },
          { order: 2, modality_class: 'METRO', from_station_id: VERIFIED_STATIONS[0].station_id, to_station_id: VERIFIED_STATIONS[1].station_id, from_station_name: 'Dum Dum Metro', to_station_name: 'Esplanade Metro', line_name: 'Blue Line', stops_count: 5, baseline_duration_sec: 900, baseline_distance_m: 9500 },
          { order: 3, modality_class: 'WALK', from_station_id: VERIFIED_STATIONS[1].station_id, from_gate: 'Gate 4', to_name: 'destination', baseline_duration_sec: 360, baseline_distance_m: 450 },
        ],
        total_duration_sec: 1740,
        total_distance_m: 13750,
      },
    ];

    const res = deterministicHardValidate(candidates, VERIFIED_STATIONS);
    assert.equal(res.valid.length, 1);
    assert.equal(res.valid[0].candidate_id, 'good_metro_trip');
    assert.equal(res.rejected.length, 5);
    assert.deepEqual(
      res.rejected.map((r) => r.candidate_id).sort(),
      ['bad_fake_station', 'bad_merged_flag', 'bad_missing_walk', 'bad_station_modality', 'bad_vehicle_conflict']
    );
  });

  it('overrides Gemini if the LLM erroneously picks an invalid/merged METRO+TRAIN candidate', async () => {
    let capturedUrl = '';
    let capturedApiKeyHeader = '';
    let capturedSchemaMime = '';

    const mockFetch = async (url, opts) => {
      capturedUrl = url;
      capturedApiKeyHeader = opts.headers['x-goog-api-key'];
      const parsedBody = JSON.parse(opts.body);
      capturedSchemaMime = parsedBody.generationConfig.responseMimeType;

      return {
        ok: true,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        selected_candidate_id: 'bad_merged', // LLM wrongly picked invalid!
                        short_trip_guard_triggered: false,
                        rejected_candidates: [],
                        ranking: [{ candidate_id: 'bad_merged', score: 99, reason: 'Oops' }],
                        steps: [{ order: 1, modality_class: 'METRO', instruction: 'Bad', recommended_alarm_lead_min: 5 }],
                        summary_narration: 'Bad merged route',
                      }),
                    },
                  ],
                },
              },
            ],
          };
        },
      };
    };

    const result = await verifyAndNarrateWithGemini({
      apiKey: 'TEST_KEY_NOT_REAL',
      fetchImpl: mockFetch,
      verifiedStations: VERIFIED_STATIONS,
      candidates: [
        {
          candidate_id: 'bad_merged',
          legs: [
            {
              order: 1,
              modality_class: 'METRO',
              line_name: 'Blue Line Metro & Rajdhani Express',
              from_station_id: VERIFIED_STATIONS[0].station_id,
              to_station_id: VERIFIED_STATIONS[1].station_id,
              baseline_duration_sec: 500,
              baseline_distance_m: 9000,
            },
          ],
          total_duration_sec: 500,
        },
        {
          candidate_id: 'valid_blue',
          legs: [
            { order: 1, modality_class: 'METRO', line_name: 'Blue Line', from_station_id: VERIFIED_STATIONS[0].station_id, to_station_id: VERIFIED_STATIONS[1].station_id, from_station_name: 'Dum Dum Metro', to_station_name: 'Esplanade Metro', stops_count: 5, baseline_duration_sec: 900, baseline_distance_m: 9500 },
          ],
          total_duration_sec: 900,
        },
      ],
    });

    assert.match(capturedUrl, /gemini-2\.5-flash-lite:generateContent$/);
    assert.equal(capturedApiKeyHeader, 'TEST_KEY_NOT_REAL');
    assert.equal(capturedSchemaMime, 'application/json');
    assert.equal(result.llm_overridden, true);
    assert.equal(result.selected_candidate_id, 'valid_blue');
    assert.equal(result.validation_source, 'deterministic_override');
    assert.ok(result.rejected_candidates.some((r) => r.candidate_id === 'bad_merged'));
  });

  it('penalizes unnecessary multi-transfer hops saving negligible time', () => {
    const ranked = rankValidCandidates([
      {
        candidate_id: 'multi_transfer',
        total_duration_sec: 1740, // 29 min (only 1 min faster)
        legs: [
          { modality_class: 'SUBURBAN_RAIL' },
          { modality_class: 'WALK' },
          { modality_class: 'METRO' },
        ],
      },
      {
        candidate_id: 'direct_metro',
        total_duration_sec: 1800, // 30 min (direct)
        legs: [{ modality_class: 'METRO' }],
      },
    ]);
    assert.equal(ranked[0].candidate_id, 'direct_metro');
  });

  it('enforces 2.5 km Short-Trip Guard and recommends direct Road mode', async () => {
    const res = await planHybridTransitRoute({
      originLat: 22.5670,
      originLng: 88.3710,
      destLat: 22.5730,
      destLng: 88.3780, // ~0.98 km
      stations: VERIFIED_STATIONS,
    });
    assert.equal(res.status, 'SHORT_TRIP_GUARD');
    assert.equal(res.short_trip_guard, true);
    assert.equal(res.recommend_mode, 'ROAD');
    assert.equal(res.fallback_to_road, true);
  });

  it('runs cache-first flow, skips paid routing & LLM on hit, and refreshes only live Road ETA', async () => {
    const cache = createCorridorMemoryCache({ gtfsVersion: 'gtfs-2026.12' });
    let llmCalls = 0;
    let googleCalls = 0;

    const mockFetch = async (url) => {
      if (url.includes('routes.googleapis.com')) googleCalls++;
      if (url.includes('generativelanguage.googleapis.com')) {
        llmCalls++;
        return {
          ok: true,
          async json() {
            return {
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          selected_candidate_id: 'direct_metro',
                          short_trip_guard_triggered: false,
                          rejected_candidates: [],
                          ranking: [{ candidate_id: 'direct_metro', score: 92, reason: 'Best direct Metro option.' }],
                          steps: [
                            { order: 1, modality_class: 'ROAD', instruction: '1. Take an auto/cab 3.8 km to Dum Dum Metro', recommended_alarm_lead_min: 5 },
                            { order: 2, modality_class: 'METRO', instruction: '2. Board Blue Line Metro (to Esplanade Metro)', recommended_alarm_lead_min: 4 },
                            { order: 3, modality_class: 'WALK', instruction: '3. Exit Gate 4 and walk to destination', recommended_alarm_lead_min: 0 },
                          ],
                          summary_narration: '1. Take an auto/cab to Dum Dum Metro -> 2. Blue Line Metro -> 3. Exit Gate 4 & walk',
                        }),
                      },
                    ],
                  },
                },
              ],
            };
          },
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const reqParams = {
      originLat: 22.6650,
      originLng: 88.4150, // ~3.5 km from Dum Dum Metro -> ROAD Leg 1
      destLat: 22.5675,
      destLng: 88.3545, // ~400 m from Esplanade Metro Gate 4 -> WALK Leg 3
      corridorCache: cache,
      gtfsVersion: 'gtfs-2026.12',
      stations: VERIFIED_STATIONS,
      transfers: VERIFIED_TRANSFERS,
      gates: VERIFIED_GATES,
      googleRoutesApiKey: 'SHOULD_NOT_BE_CALLED',
      geminiApiKey: 'MOCK_KEY',
      fetchImpl: mockFetch,
    };

    // First call: MISS -> builds local GTFS candidate (NO Google call!), calls Gemini once, writes cache
    const first = await planHybridTransitRoute(reqParams);
    assert.equal(first.status, 'OK');
    assert.equal(first.cache_hit, false);
    assert.equal(googleCalls, 0, 'Google Routes fallback must NOT run when local GTFS exists');
    assert.equal(llmCalls, 1);
    assert.equal(first.itinerary.legs[0].modality_class, 'ROAD');
    assert.equal(first.itinerary.legs[1].modality_class, 'METRO');
    assert.equal(first.itinerary.legs[2].modality_class, 'WALK');
    assert.equal(first.itinerary.legs[2].from_gate, 'Gate 4');

    // Second call: HIT -> skips Gemini & Google, refreshes live Road ETA only!
    let etaRefreshCalled = 0;
    const second = await planHybridTransitRoute({
      ...reqParams,
      refreshLiveRoadEtaFn: async () => {
        etaRefreshCalled++;
        return { duration_sec: 999, distance_m: 3900 };
      },
    });
    assert.equal(second.status, 'OK');
    assert.equal(second.cache_hit, true);
    assert.equal(second.meta.usedLlm, false);
    assert.equal(second.meta.usedPaidRouting, false);
    assert.equal(llmCalls, 1, 'LLM must NOT be called on corridor cache hit');
    assert.equal(googleCalls, 0);
    assert.equal(etaRefreshCalled, 1);
    assert.equal(second.itinerary.legs[0].live_duration_sec, 999);
  });

  it('falls back to Google Routes API ONLY when local GTFS data is missing', async () => {
    let googleCalled = 0;
    const mockFetch = async (url) => {
      if (url.includes('routes.googleapis.com')) {
        googleCalled++;
        return {
          ok: true,
          async json() {
            return {
              routes: [
                {
                  duration: '1200s',
                  distanceMeters: 11000,
                  legs: [
                    {
                      steps: [
                        { travelMode: 'WALK', distanceMeters: 300, staticDuration: '240s' },
                        {
                          travelMode: 'TRANSIT',
                          distanceMeters: 10400,
                          staticDuration: '720s',
                          transitDetails: {
                            stopCount: 6,
                            stopDetails: {
                              departureStop: { name: 'MG Road', location: { latLng: { latitude: 12.9756, longitude: 77.6066 } } },
                              arrivalStop: { name: 'Indiranagar', location: { latLng: { latitude: 12.9784, longitude: 77.6408 } } },
                            },
                            transitLine: {
                              nameShort: 'Purple Line',
                              color: '#800080',
                              vehicle: { type: 'SUBWAY' },
                            },
                          },
                        },
                        { travelMode: 'WALK', distanceMeters: 300, staticDuration: '240s' },
                      ],
                    },
                  ],
                },
              ],
            };
          },
        };
      }
      throw new Error(`Unexpected call: ${url}`);
    };

    const res = await planHybridTransitRoute({
      originLat: 12.9750,
      originLng: 77.6040,
      destLat: 12.9790,
      destLng: 77.6420,
      stations: [], // NO local GTFS!
      googleRoutesApiKey: 'MOCK_GOOGLE_KEY',
      fetchImpl: mockFetch,
    });

    assert.equal(googleCalled, 1);
    assert.equal(res.status, 'OK');
    assert.equal(res.meta.usedPaidRouting, true);
    assert.equal(res.itinerary.legs[1].modality_class, 'METRO');
    assert.equal(res.itinerary.legs[1].line_name, 'Purple Line');
    assert.equal(res.itinerary.legs[1].stops_count, 6);
  });

  it('returns clear FALLBACK_TO_ROAD when all candidates are invalid', async () => {
    const res = await planHybridTransitRoute({
      originLat: 22.6650,
      originLng: 88.4150,
      destLat: 22.5675,
      destLng: 88.3545,
      extraCandidates: [
        {
          candidate_id: 'only_invalid',
          legs: [
            {
              order: 1,
              modality_class: 'METRO',
              mixed_modalities: true,
              from_station_id: 'fake:1',
              to_station_id: 'fake:2',
              baseline_duration_sec: 500,
              baseline_distance_m: 4000,
            },
          ],
        },
      ],
    });
    assert.equal(res.status, 'FALLBACK_TO_ROAD');
    assert.equal(res.recommend_mode, 'ROAD');
    assert.equal(res.fallback_to_road, true);
  });
});
