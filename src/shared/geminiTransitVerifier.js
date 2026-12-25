/**
 * YatraAlert v2.0 — Gemini 2.5 Flash-Lite Verification, Ranking & Narration Layer
 *
 * Security & Grounding invariants:
 *   1. The API key is passed ONLY via runtime parameter / server env (x-goog-api-key header).
 *      Never hardcode keys or include them in URL query strings.
 *   2. The LLM receives ONLY structured candidate JSON + verified station metadata
 *      from our deterministic engine/database. It may NEVER invent coordinates,
 *      station names, or routes.
 *   3. Post-LLM deterministic hard validation ALWAYS overrides the LLM if a
 *      merged METRO+TRAIN leg, missing WALK transfer, or unknown station_id appears.
 */

import {
  MODALITY_CLASS,
  isValidModality,
  validateModalitySequence,
} from './transitTaxonomy.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash-lite';

export const GEMINI_VERIFIER_RESPONSE_SCHEMA = Object.freeze({
  type: 'OBJECT',
  required: [
    'selected_candidate_id',
    'short_trip_guard_triggered',
    'rejected_candidates',
    'ranking',
    'steps',
    'summary_narration',
  ],
  properties: {
    selected_candidate_id: { type: 'STRING', nullable: true },
    short_trip_guard_triggered: { type: 'BOOLEAN' },
    rejected_candidates: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['candidate_id', 'reason'],
        properties: {
          candidate_id: { type: 'STRING' },
          reason: { type: 'STRING' },
        },
      },
    },
    ranking: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['candidate_id', 'score', 'reason'],
        properties: {
          candidate_id: { type: 'STRING' },
          score: { type: 'NUMBER' },
          transfer_penalty_note: { type: 'STRING', nullable: true },
          reason: { type: 'STRING' },
        },
      },
    },
    steps: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['order', 'modality_class', 'instruction', 'recommended_alarm_lead_min'],
        properties: {
          order: { type: 'INTEGER' },
          modality_class: {
            type: 'STRING',
            enum: ['ROAD', 'METRO', 'SUBURBAN_RAIL', 'MAINLINE_RAIL', 'RRTS', 'BUS', 'WALK'],
          },
          instruction: { type: 'STRING' },
          recommended_alarm_lead_min: { type: 'INTEGER' },
        },
      },
    },
    summary_narration: { type: 'STRING' },
  },
});

const MIXED_RAIL_METRO_RE = /\b(metro|subway)\b.*\b(express|rajdhani|shatabdi|emu|local\s*train|indian\s*railways|mainline)\b|\b(express|rajdhani|shatabdi|emu|local\s*train|indian\s*railways|mainline)\b.*\b(metro|subway)\b/i;

const TRANSIT_MODALITIES = new Set([
  MODALITY_CLASS.METRO,
  MODALITY_CLASS.SUBURBAN_RAIL,
  MODALITY_CLASS.MAINLINE_RAIL,
  MODALITY_CLASS.RRTS,
  MODALITY_CLASS.BUS,
]);

const RAIL_MODALITIES = new Set([
  MODALITY_CLASS.SUBURBAN_RAIL,
  MODALITY_CLASS.MAINLINE_RAIL,
  MODALITY_CLASS.RRTS,
]);

/**
 * Deterministic hard validation gate — checks EVERY candidate leg against
 * verified station nodes and strict modality isolation invariants.
 */
export function deterministicHardValidate(candidates = [], verifiedStations = []) {
  const stationMap = new Map();
  for (const st of verifiedStations) {
    if (st?.station_id) stationMap.set(st.station_id, st);
  }

  const valid = [];
  const rejected = [];

  for (const candidate of candidates) {
    const id = candidate?.candidate_id || 'unknown';
    const legs = candidate?.legs;
    const errors = [];

    if (!Array.isArray(legs) || legs.length === 0) {
      errors.push('Candidate has no legs.');
    } else {
      // 1. Validate cross-modality transition sequence (explicit WALK required)
      const seqCheck = validateModalitySequence(legs);
      if (!seqCheck.valid) {
        errors.push(seqCheck.error);
      }

      // 2. Validate every leg individually
      for (let i = 0; i < legs.length; i++) {
        const leg = legs[i];
        const mod = leg?.modality_class;

        if (!isValidModality(mod)) {
          errors.push(`Leg ${i}: invalid modality_class "${String(mod)}".`);
          continue;
        }

        // Explicitly reject any leg flagged as mixing METRO with TRAIN/RAIL
        if (leg.mixed_modalities === true) {
          errors.push(`Leg ${i}: explicitly flagged as mixed_modalities (METRO + TRAIN forbidden).`);
        }

        const lineText = [leg.line_name, leg.vehicle_type, leg.route_type_label, leg.description]
          .filter(Boolean)
          .join(' ');
        if (MIXED_RAIL_METRO_RE.test(lineText)) {
          errors.push(`Leg ${i}: merges METRO and TRAIN labels ("${lineText}").`);
        }

        // Reject vehicle_type contradicting strict modality_class
        const vType = String(leg.vehicle_type || '').toUpperCase();
        if (mod === MODALITY_CLASS.METRO && ['HEAVY_RAIL', 'COMMUTER_TRAIN', 'RAIL', 'TRAIN', 'INTERCITY_BUS'].includes(vType)) {
          errors.push(`Leg ${i}: METRO leg conflicts with vehicle_type "${vType}".`);
        }
        if (RAIL_MODALITIES.has(mod) && ['SUBWAY', 'METRO', 'METRO_RAIL', 'UNDERGROUND'].includes(vType)) {
          errors.push(`Leg ${i}: ${mod} leg conflicts with vehicle_type "${vType}".`);
        }

        // 3. Every referenced station_id MUST exist in verified database list
        if (leg.from_station_id) {
          const fromNode = stationMap.get(leg.from_station_id);
          if (!fromNode) {
            errors.push(`Leg ${i}: unverified/unknown from_station_id "${leg.from_station_id}".`);
          } else if (TRANSIT_MODALITIES.has(mod) && fromNode.modality_class !== mod) {
            errors.push(
              `Leg ${i}: boarding station "${leg.from_station_id}" has modality ${fromNode.modality_class}, expected ${mod} (cannot mix METRO and TRAIN).`
            );
          }
        }

        if (leg.to_station_id) {
          const toNode = stationMap.get(leg.to_station_id);
          if (!toNode) {
            errors.push(`Leg ${i}: unverified/unknown to_station_id "${leg.to_station_id}".`);
          } else if (TRANSIT_MODALITIES.has(mod) && toNode.modality_class !== mod) {
            errors.push(
              `Leg ${i}: alighting station "${leg.to_station_id}" has modality ${toNode.modality_class}, expected ${mod} (cannot mix METRO and TRAIN).`
            );
          }
        }

        // Require verified boarding & alighting IDs on transit legs
        if (TRANSIT_MODALITIES.has(mod) && (!leg.from_station_id || !leg.to_station_id)) {
          errors.push(`Leg ${i}: ${mod} leg must include verified from_station_id and to_station_id.`);
        }
      }
    }

    if (errors.length > 0) {
      rejected.push({ candidate_id: id, reason: errors.join(' | ') });
    } else {
      valid.push(candidate);
    }
  }

  return { valid, rejected };
}

/**
 * Indian commuter ranking score (higher = better):
 * Favors lower total travel time while penalizing extra transfers that save negligible time.
 */
export function rankValidCandidates(validCandidates = []) {
  if (validCandidates.length === 0) return [];

  const minDurationSec = Math.min(
    ...validCandidates.map((c) => Number(c.total_duration_sec) || Infinity)
  );

  return validCandidates
    .map((c) => {
      const durMin = (Number(c.total_duration_sec) || 0) / 60;
      const walkTransfers = (c.legs || []).filter(
        (l, idx, arr) =>
          l.modality_class === MODALITY_CLASS.WALK &&
          idx > 0 &&
          idx < arr.length - 1 &&
          TRANSIT_MODALITIES.has(arr[idx - 1]?.modality_class) &&
          TRANSIT_MODALITIES.has(arr[idx + 1]?.modality_class)
      ).length;

      // Each transfer adds ~6 min cognitive/comfort penalty for Indian commuters
      const transferPenaltyMin = walkTransfers * 6;
      const timeSavedOverSlowest = Math.max(0, durMin - minDurationSec / 60);
      const effectiveCost = durMin + transferPenaltyMin;
      const score = Math.max(1, Math.round(100 - effectiveCost * 0.8));

      const penaltyNote =
        walkTransfers > 0
          ? `Includes ${walkTransfers} transfer${walkTransfers > 1 ? 's' : ''} (+${transferPenaltyMin}m comfort penalty)`
          : 'Direct transit leg (no transfer)';

      return {
        candidate_id: c.candidate_id,
        score,
        effective_cost_min: Math.round(effectiveCost * 10) / 10,
        transfer_count: walkTransfers,
        transfer_penalty_note: penaltyNote,
        reason:
          walkTransfers === 0
            ? `Direct single-transit option (${Math.round(durMin)} min).`
            : `Total ${Math.round(durMin)} min (+${Math.round(timeSavedOverSlowest)} min vs fastest), ${penaltyNote}.`,
      };
    })
    .sort((a, b) => a.effective_cost_min - b.effective_cost_min);
}

/** Recommended wake-up / alert lead time in minutes per strict modality. */
export function recommendAlarmLeadMin(leg) {
  const durMin = Math.max(1, Math.round((Number(leg.baseline_duration_sec) || 0) / 60));
  switch (leg.modality_class) {
    case MODALITY_CLASS.METRO:
      return Math.max(2, Math.min(5, durMin - 1 || 2));
    case MODALITY_CLASS.SUBURBAN_RAIL:
      return Math.max(3, Math.min(8, Math.round(durMin * 0.25) || 5));
    case MODALITY_CLASS.MAINLINE_RAIL:
      return Math.max(8, Math.min(15, Math.round(durMin * 0.2) || 10));
    case MODALITY_CLASS.RRTS:
      return Math.max(4, Math.min(8, Math.round(durMin * 0.25) || 5));
    case MODALITY_CLASS.BUS:
      return Math.max(3, Math.min(8, Math.round(durMin * 0.25) || 5));
    case MODALITY_CLASS.ROAD:
      return durMin <= 5 ? 2 : Math.min(10, Math.max(3, Math.round(durMin * 0.25)));
    case MODALITY_CLASS.WALK:
    default:
      return 0;
  }
}

function formatKm(meters) {
  const m = Number(meters) || 0;
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function formatMin(seconds) {
  return `${Math.max(1, Math.round((Number(seconds) || 0) / 60))} min`;
}

/**
 * Deterministic step-by-step Indian commuter narration (used directly when LLM is
 * unavailable or as verification baseline).
 */
export function buildDeterministicNarration(candidate) {
  const legs = candidate?.legs || [];
  const steps = legs.map((leg, idx) => {
    const num = idx + 1;
    const dist = formatKm(leg.baseline_distance_m);
    const dur = formatMin(leg.baseline_duration_sec);
    let instruction = '';

    if (leg.modality_class === MODALITY_CLASS.ROAD) {
      const target = leg.to_station_name || leg.to_name || 'destination';
      instruction = `${num}. Take an auto/cab ${dist} (${dur}) to ${target}`;
    } else if (leg.modality_class === MODALITY_CLASS.WALK) {
      const exitGate = leg.from_gate ? `Exit ${leg.from_gate} and walk` : 'Walk';
      const target = leg.to_station_name || leg.to_name || 'destination';
      instruction = `${num}. ${exitGate} ${dist} (${dur}) to ${target}`;
    } else if (leg.modality_class === MODALITY_CLASS.METRO) {
      const line = leg.line_name ? `${leg.line_name} Metro` : 'Metro';
      const stopsText = leg.stops_count ? `${leg.stops_count} stop${leg.stops_count > 1 ? 's' : ''} to ` : 'to ';
      instruction = `${num}. Board ${line} (${stopsText}${leg.to_station_name || 'alighting station'})`;
    } else {
      const lineLabel = leg.line_name
        ? `${leg.line_name} (${leg.modality_class.replace('_', ' ')})`
        : leg.modality_class.replace('_', ' ');
      const stopsText = leg.stops_count ? `${leg.stops_count} stop${leg.stops_count > 1 ? 's' : ''} to ` : 'to ';
      instruction = `${num}. Board ${lineLabel} (${stopsText}${leg.to_station_name || 'destination station'})`;
    }

    return {
      order: num,
      modality_class: leg.modality_class,
      instruction,
      recommended_alarm_lead_min: recommendAlarmLeadMin(leg),
    };
  });

  return {
    steps,
    summary_narration: steps.map((s) => s.instruction).join(' -> '),
  };
}

/**
 * Invokes `gemini-2.5-flash-lite` with strict Structured JSON Output to validate,
 * rank, and narrate ONLY the pre-verified deterministic candidates.
 */
export async function verifyAndNarrateWithGemini({
  candidates = [],
  verifiedStations = [],
  shortTripContext = null,
  apiKey = '',
  model = DEFAULT_GEMINI_MODEL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000,
} = {}) {
  // Always run deterministic hard validation first
  const preCheck = deterministicHardValidate(candidates, verifiedStations);
  const baseRanking = rankValidCandidates(preCheck.valid);

  // Respect 2.5 km Short-Trip Guard deterministically
  if (shortTripContext?.triggered) {
    return {
      used_llm: false,
      model: null,
      selected_candidate_id: null,
      short_trip_guard_triggered: true,
      rejected_candidates: preCheck.rejected,
      ranking: [],
      steps: [
        {
          order: 1,
          modality_class: MODALITY_CLASS.ROAD,
          instruction: shortTripContext.reason,
          recommended_alarm_lead_min: 3,
        },
      ],
      summary_narration: shortTripContext.reason,
      validation_source: 'deterministic_short_trip_guard',
    };
  }

  if (preCheck.valid.length === 0) {
    return {
      used_llm: false,
      model: null,
      selected_candidate_id: null,
      short_trip_guard_triggered: false,
      rejected_candidates: preCheck.rejected,
      ranking: [],
      steps: [],
      summary_narration: 'No valid strictly typed transit itinerary passed hard validation. Use direct Road mode.',
      validation_source: 'deterministic_hard_gate',
    };
  }

  const fallbackCandidate =
    preCheck.valid.find((c) => c.candidate_id === baseRanking[0]?.candidate_id) || preCheck.valid[0];
  const fallbackNarration = buildDeterministicNarration(fallbackCandidate);

  // If no Gemini API key is configured, return deterministically verified + ranked result
  if (!apiKey || typeof fetchImpl !== 'function') {
    return {
      used_llm: false,
      model: null,
      selected_candidate_id: fallbackCandidate.candidate_id,
      short_trip_guard_triggered: false,
      rejected_candidates: preCheck.rejected,
      ranking: baseRanking,
      steps: fallbackNarration.steps,
      summary_narration: fallbackNarration.summary_narration,
      validation_source: 'deterministic_fallback_no_key',
    };
  }

  const systemPrompt = [
    'You are the strict verification, ranking, and narration layer for YatraAlert (an Indian multi-modal transit app).',
    'HARD RULES:',
    '1. NEVER invent coordinates, station names, line names, gates, or new routes. Use ONLY the provided JSON.',
    '2. Confirm every boarding/alighting station_id exists in verified_stations and its modality matches the leg modality_class.',
    '3. Reject any candidate leg that mixes METRO with TRAIN/MAINLINE_RAIL/SUBURBAN_RAIL or skips an explicit WALK transfer between different transit modalities.',
    '4. Rank valid candidates for Indian commuters: penalize unnecessary multi-transfer hops that save negligible time.',
    '5. Write crisp step-by-step instructions like: "1. Take an auto/cab 3.8 km to Dum Dum Metro -> 2. Board Blue Line Metro (5 stops to Esplanade) -> 3. Exit Gate 4 and walk 450 m (6 min) to destination".',
    '6. Provide sensible recommended_alarm_lead_min per leg (0 for WALK).',
  ].join('\n');

  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: JSON.stringify({
              short_trip_guard_context: shortTripContext || { triggered: false },
              verified_stations: verifiedStations.map((s) => ({
                station_id: s.station_id,
                name: s.name,
                modality_class: s.modality_class,
              })),
              candidate_itineraries: candidates,
            }),
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: GEMINI_VERIFIER_RESPONSE_SCHEMA,
    },
  };

  const modelChain = Array.from(new Set([model, 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash']));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    let res = null;
    let activeModel = model;
    let lastHttpError = null;
    for (const candidateModel of modelChain) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent`;
      const attempt = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (attempt.ok) {
        res = attempt;
        activeModel = candidateModel;
        break;
      }
      let errDetail = '';
      try {
        errDetail = typeof attempt.text === 'function' ? (await attempt.text()).slice(0, 240) : '';
      } catch (_e) { /* ignore */ }
      lastHttpError = `Gemini (${candidateModel}) HTTP ${attempt.status}${errDetail ? `: ${errDetail}` : ''}`;
      console.warn(lastHttpError);
      if (attempt.status !== 404 && attempt.status !== 400) break;
    }

    if (!res) {
      throw new Error(lastHttpError || 'Gemini request failed');
    }

    const body = await res.json();
    const rawText = body?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Empty Gemini response text');
    }

    const parsed = JSON.parse(rawText);

    // POST-LLM HARD SAFETY OVERRIDE:
    // Ensure the LLM's selected candidate passed deterministicHardValidate!
    const validIdSet = new Set(preCheck.valid.map((c) => c.candidate_id));
    const llmPickedValid =
      parsed.selected_candidate_id && validIdSet.has(parsed.selected_candidate_id);

    const chosenId = llmPickedValid
      ? parsed.selected_candidate_id
      : fallbackCandidate.candidate_id;

    // Merge rejected lists (deterministic rejections can NEVER be erased by LLM)
    const mergedRejectedMap = new Map();
    for (const r of preCheck.rejected) {
      mergedRejectedMap.set(r.candidate_id, r);
    }
    if (Array.isArray(parsed.rejected_candidates)) {
      for (const r of parsed.rejected_candidates) {
        if (r?.candidate_id && !mergedRejectedMap.has(r.candidate_id) && !validIdSet.has(r.candidate_id)) {
          mergedRejectedMap.set(r.candidate_id, {
            candidate_id: r.candidate_id,
            reason: r.reason || 'Rejected by Gemini verifier.',
          });
        }
      }
    }

    // If the LLM mistakenly picked an invalid candidate, record override and use deterministic narration
    const useLlmNarration = llmPickedValid && Array.isArray(parsed.steps) && parsed.steps.length > 0;

    return {
      used_llm: true,
      model: activeModel,
      llm_overridden: !llmPickedValid && Boolean(parsed.selected_candidate_id),
      selected_candidate_id: chosenId,
      short_trip_guard_triggered: Boolean(parsed.short_trip_guard_triggered),
      rejected_candidates: Array.from(mergedRejectedMap.values()),
      ranking:
        Array.isArray(parsed.ranking) && parsed.ranking.length > 0 && llmPickedValid
          ? parsed.ranking.filter((r) => validIdSet.has(r.candidate_id))
          : baseRanking,
      steps: useLlmNarration ? parsed.steps : fallbackNarration.steps,
      summary_narration:
        useLlmNarration && parsed.summary_narration
          ? parsed.summary_narration
          : fallbackNarration.summary_narration,
      validation_source: llmPickedValid ? 'gemini+deterministic_verified' : 'deterministic_override',
    };
  } catch (err) {
    console.warn('Gemini verification skipped, using deterministic result:', err.message);
    return {
      used_llm: false,
      model,
      selected_candidate_id: fallbackCandidate.candidate_id,
      short_trip_guard_triggered: false,
      rejected_candidates: preCheck.rejected,
      ranking: baseRanking,
      steps: fallbackNarration.steps,
      summary_narration: fallbackNarration.summary_narration,
      validation_source: 'deterministic_fallback_error',
      llm_error: err.message,
    };
  } finally {
    clearTimeout(timer);
  }
}
