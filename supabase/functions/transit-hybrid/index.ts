// YatraAlert v2.0 — Hybrid Neuro-Symbolic Multi-Modal Transit API Endpoint
// Secrets MUST be set via `supabase secrets set` (never hardcoded):
//   GEMINI_API_KEY, GOOGLE_ROUTES_API_KEY (optional), OTP2_BASE_URL (optional),
//   OSRM_BASE_URL (optional), GTFS_VERSION (optional)

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.108.2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MODALITY_SET = new Set([
  "ROAD",
  "METRO",
  "SUBURBAN_RAIL",
  "MAINLINE_RAIL",
  "RRTS",
  "BUS",
  "WALK",
]);

const TRANSIT_SET = new Set([
  "METRO",
  "SUBURBAN_RAIL",
  "MAINLINE_RAIL",
  "RRTS",
  "BUS",
]);

const MIXED_RE =
  /\b(metro|subway)\b.*\b(express|rajdhani|shatabdi|emu|local\s*train|indian\s*railways|mainline)\b|\b(express|rajdhani|shatabdi|emu|local\s*train|indian\s*railways|mainline)\b.*\b(metro|subway)\b/i;

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function latLngToHexCell(lat: number, lng: number, res = 9): string {
  const edgeM = 174;
  const earthR = 6371000;
  const x = (lng * Math.PI) / 180 * earthR * Math.cos(22.5 * (Math.PI / 180));
  const y = (lat * Math.PI) / 180 * earthR;
  const qf = ((2 / 3) * x) / edgeM;
  const rf = ((-1 / 3) * x + (Math.sqrt(3) / 3) * y) / edgeM;
  const sf = -qf - rf;
  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);
  if (Math.abs(q - qf) > Math.abs(r - rf) && Math.abs(q - qf) > Math.abs(s - sf)) q = -r - s;
  else if (Math.abs(r - rf) > Math.abs(s - sf)) r = -q - s;
  return `hex_r${res}_${q}_${r}`;
}

function validateLegs(legs: any[], verifiedMap: Map<string, any>): string[] {
  const errors: string[] = [];
  if (!Array.isArray(legs) || legs.length === 0) return ["Candidate has no legs."];
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (!MODALITY_SET.has(leg.modality_class)) {
      errors.push(`Leg ${i}: invalid modality_class ${leg.modality_class}`);
      continue;
    }
    if (leg.mixed_modalities === true) errors.push(`Leg ${i}: mixed METRO+TRAIN forbidden`);
    const label = [leg.line_name, leg.vehicle_type].filter(Boolean).join(" ");
    if (MIXED_RE.test(label)) errors.push(`Leg ${i}: mixes METRO and TRAIN labels`);
    if (i > 0) {
      const prev = legs[i - 1];
      if (
        TRANSIT_SET.has(prev.modality_class) &&
        TRANSIT_SET.has(leg.modality_class) &&
        prev.modality_class !== leg.modality_class
      ) {
        errors.push(`Missing explicit WALK transfer between ${prev.modality_class} and ${leg.modality_class}`);
      }
    }
    if (TRANSIT_SET.has(leg.modality_class)) {
      const fs = verifiedMap.get(leg.from_station_id);
      const ts = verifiedMap.get(leg.to_station_id);
      if (!fs || !ts) errors.push(`Leg ${i}: unverified boarding/alighting station_id`);
      else if (fs.modality_class !== leg.modality_class || ts.modality_class !== leg.modality_class) {
        errors.push(`Leg ${i}: station modality mismatch`);
      }
    }
  }
  return errors;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders, status: 200 });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const { originLat, originLng, destLat, destLng, gtfsVersion: reqVersion } = await req.json();
    if ([originLat, originLng, destLat, destLng].some((v) => typeof v !== "number")) {
      return new Response(JSON.stringify({ error: "originLat, originLng, destLat, destLng must be numbers" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const geminiApiKey = Deno.env.get("GEMINI_API_KEY") || "";
    const googleRoutesKey = Deno.env.get("GOOGLE_ROUTES_API_KEY") || "";
    const otp2BaseUrl = (Deno.env.get("OTP2_BASE_URL") || "").replace(/\/$/, "");
    const gtfsVersion = reqVersion || Deno.env.get("GTFS_VERSION") || "v2-initial";
    const supabase = createClient(supabaseUrl, supabaseKey);

    // 1. 2.5 km Short-Trip Guard
    const straightM = haversineM(originLat, originLng, destLat, destLng);
    if (straightM < 2500) {
      return new Response(
        JSON.stringify({
          status: "SHORT_TRIP_GUARD",
          recommend_mode: "ROAD",
          fallback_to_road: true,
          short_trip_guard: true,
          cache_hit: false,
          reason: `Trip is only ${(straightM / 1000).toFixed(1)} km (< 2.5 km Short-Trip Guard). Direct Road mode recommended.`,
          itinerary: null,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. Cache-First lookup (H3 Corridor Memory Cache)
    const originH3 = latLngToHexCell(originLat, originLng, 9);
    const destH3 = latLngToHexCell(destLat, destLng, 9);
    const { data: cachedRows } = await supabase.rpc("lookup_corridor_memory", {
      p_origin_h3: originH3,
      p_dest_h3: destH3,
      p_travel_mode: "multimodal",
      p_gtfs_version: gtfsVersion,
      p_h3_resolution: 9,
    });
    const cached = Array.isArray(cachedRows) ? cachedRows[0] : null;
    if (cached) {
      console.info(
        "[TELEMETRY]",
        JSON.stringify({
          event: "corridor_cache_hit",
          corridor_cache_hit: 1,
          external_api_fallback: 0,
          corridor_key: cached.corridor_key,
          gtfs_version: cached.gtfs_version,
        })
      );
      return new Response(
        JSON.stringify({
          status: "OK",
          recommend_mode: "MULTIMODAL",
          fallback_to_road: false,
          short_trip_guard: false,
          cache_hit: true,
          gtfs_version: cached.gtfs_version,
          itinerary: {
            candidate_id: `cached:${cached.corridor_key}`,
            legs: cached.legs_skeleton,
            total_duration_sec: cached.total_baseline_duration_sec,
            total_distance_m: cached.total_baseline_distance_m,
          },
          meta: { usedPaidRouting: false, usedLlm: false, corridor_key: cached.corridor_key },
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 3. Deterministic lookup from PostGIS v2.0 strictly typed stations
    const { data: origStops } = await supabase.rpc("find_nearest_transit_stops", {
      user_lat: originLat,
      user_lng: originLng,
      allowed_modalities: ["METRO", "SUBURBAN_RAIL", "MAINLINE_RAIL", "RRTS"],
      radius_m: 12000,
      max_results: 4,
    });
    const { data: destStops } = await supabase.rpc("find_nearest_transit_stops", {
      user_lat: destLat,
      user_lng: destLng,
      allowed_modalities: ["METRO", "SUBURBAN_RAIL", "MAINLINE_RAIL", "RRTS"],
      radius_m: 12000,
      max_results: 4,
    });

    const verifiedMap = new Map<string, any>();
    [...(origStops || []), ...(destStops || [])].forEach((s: any) => verifiedMap.set(s.station_id, s));

    const candidates: any[] = [];
    for (const mod of ["METRO", "SUBURBAN_RAIL", "MAINLINE_RAIL", "RRTS"]) {
      const o = (origStops || []).find((s: any) => s.modality_class === mod);
      const d = (destStops || []).find((s: any) => s.modality_class === mod);
      if (!o || !d || o.station_id === d.station_id) continue;
      if (haversineM(o.latitude, o.longitude, d.latitude, d.longitude) < 2500) continue;

      const accM = haversineM(originLat, originLng, o.latitude, o.longitude);
      const egrM = haversineM(d.latitude, d.longitude, destLat, destLng);
      const trM = haversineM(o.latitude, o.longitude, d.latitude, d.longitude) * (mod === "METRO" ? 1.15 : 1.2);
      const legs = [
        {
          order: 1,
          modality_class: accM <= 800 ? "WALK" : "ROAD",
          to_station_id: o.station_id,
          to_station_name: o.name,
          baseline_distance_m: Math.round(accM * 1.25),
          baseline_duration_sec: Math.round((accM * 1.25) / (accM <= 800 ? 1.25 : 6.94)),
        },
        {
          order: 2,
          modality_class: mod,
          from_station_id: o.station_id,
          to_station_id: d.station_id,
          from_station_name: o.name,
          to_station_name: d.name,
          line_name: o.metadata?.line_name || null,
          baseline_distance_m: Math.round(trM),
          baseline_duration_sec: Math.max(180, Math.round(trM / (mod === "METRO" ? 9.5 : 15))),
        },
        {
          order: 3,
          modality_class: egrM <= 1200 ? "WALK" : "ROAD",
          from_station_id: d.station_id,
          from_station_name: d.name,
          to_name: "destination",
          baseline_distance_m: Math.round(egrM * 1.25),
          baseline_duration_sec: Math.round((egrM * 1.25) / (egrM <= 1200 ? 1.25 : 6.94)),
        },
      ];
      candidates.push({
        candidate_id: `pg_${mod.toLowerCase()}`,
        legs,
        total_duration_sec: legs.reduce((s, l) => s + l.baseline_duration_sec, 0),
        total_distance_m: legs.reduce((s, l) => s + l.baseline_distance_m, 0),
      });
    }

    // OpenTripPlanner 2 (India_GTFS) query before paid fallback
    if (otp2BaseUrl) {
      try {
        const otpUrl = `${otp2BaseUrl}/otp/routers/default/plan?fromPlace=${originLat},${originLng}&toPlace=${destLat},${destLng}&mode=TRANSIT,WALK&numItineraries=3`;
        const oRes = await fetch(otpUrl);
        if (oRes.ok) {
          const oData = await oRes.json();
          const itins = oData?.plan?.itineraries || [];
          itins.forEach((it: any, ri: number) => {
            const legs = (it.legs || []).map((l: any, li: number) => {
              const modeUpper = String(l.mode || "").toUpperCase();
              const mod = modeUpper === "SUBWAY" || modeUpper === "METRO"
                ? "METRO"
                : modeUpper === "RAIL"
                  ? "MAINLINE_RAIL"
                  : modeUpper === "BUS"
                    ? "BUS"
                    : modeUpper === "CAR"
                      ? "ROAD"
                      : "WALK";
              let fromId: string | null = null;
              let toId: string | null = null;
              if (TRANSIT_SET.has(mod)) {
                fromId = `${mod.toLowerCase()}:otp2:${l.from?.stopId || `f_${ri}_${li}`}`;
                toId = `${mod.toLowerCase()}:otp2:${l.to?.stopId || `t_${ri}_${li}`}`;
                verifiedMap.set(fromId, { station_id: fromId, name: l.from?.name || "Origin", modality_class: mod });
                verifiedMap.set(toId, { station_id: toId, name: l.to?.name || "Stop", modality_class: mod });
              }
              return {
                order: li + 1,
                modality_class: mod,
                from_station_id: fromId,
                to_station_id: toId,
                from_station_name: l.from?.name || null,
                to_station_name: l.to?.name || null,
                line_name: l.routeLongName || l.routeShortName || null,
                line_color: l.routeColor ? `#${String(l.routeColor).replace("#", "")}` : null,
                stops_count: Array.isArray(l.intermediateStops) ? l.intermediateStops.length + 1 : null,
                baseline_distance_m: Math.round(l.distance || 0),
                baseline_duration_sec: Math.round(l.duration || 0),
              };
            });
            candidates.push({
              candidate_id: `otp2_${ri + 1}`,
              legs,
              total_duration_sec: Math.round(it.duration || legs.reduce((s: number, x: any) => s + x.baseline_duration_sec, 0)),
              total_distance_m: Math.round(legs.reduce((s: number, x: any) => s + x.baseline_distance_m, 0)),
            });
          });
          if (itins.length > 0) {
            console.info("[TELEMETRY]", JSON.stringify({ event: "open_routing_success", provider: "otp2", count: itins.length }));
          }
        }
      } catch (otpErr) {
        console.warn("OTP2 query skipped:", otpErr);
      }
    }

    // Google Routes API TRANSIT fallback ONLY when local GTFS / OTP2 returns nothing
    let usedPaidRouting = false;
    if (candidates.length === 0 && googleRoutesKey) {
      const gRes = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": googleRoutesKey,
          "X-Goog-FieldMask":
            "routes.duration,routes.distanceMeters,routes.legs.steps.travelMode,routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration,routes.legs.steps.transitDetails.stopDetails,routes.legs.steps.transitDetails.stopCount,routes.legs.steps.transitDetails.transitLine",
        },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: originLat, longitude: originLng } } },
          destination: { location: { latLng: { latitude: destLat, longitude: destLng } } },
          travelMode: "TRANSIT",
          computeAlternativeRoutes: true,
        }),
      });
      if (gRes.ok) {
        const gData = await gRes.json();
        (gData.routes || []).forEach((rt: any, ri: number) => {
          const legs = (rt.legs?.[0]?.steps || []).map((st: any, si: number) => {
            const durSec = parseInt(String(st.staticDuration || "0s").replace("s", ""), 10) || 0;
            const distM = Number(st.distanceMeters) || 0;
            if (st.travelMode === "TRANSIT" && st.transitDetails) {
              const vt = String(st.transitDetails.transitLine?.vehicle?.type || "RAIL").toUpperCase();
              const mod = vt === "SUBWAY" || vt === "METRO_RAIL" ? "METRO" : vt === "COMMUTER_TRAIN" ? "SUBURBAN_RAIL" : vt === "BUS" ? "BUS" : "MAINLINE_RAIL";
              const dep = st.transitDetails.stopDetails?.departureStop;
              const arr = st.transitDetails.stopDetails?.arrivalStop;
              const depId = `${mod.toLowerCase()}:google_routes:${dep?.name || si}`;
              const arrId = `${mod.toLowerCase()}:google_routes:${arr?.name || si}`;
              verifiedMap.set(depId, { station_id: depId, name: dep?.name, modality_class: mod });
              verifiedMap.set(arrId, { station_id: arrId, name: arr?.name, modality_class: mod });
              return {
                order: si + 1,
                modality_class: mod,
                vehicle_type: vt,
                from_station_id: depId,
                to_station_id: arrId,
                from_station_name: dep?.name,
                to_station_name: arr?.name,
                line_name: st.transitDetails.transitLine?.nameShort || st.transitDetails.transitLine?.name || null,
                stops_count: st.transitDetails.stopCount ?? null,
                baseline_distance_m: distM,
                baseline_duration_sec: durSec,
              };
            }
            return {
              order: si + 1,
              modality_class: st.travelMode === "DRIVE" ? "ROAD" : "WALK",
              baseline_distance_m: distM,
              baseline_duration_sec: durSec,
            };
          });
          candidates.push({
            candidate_id: `google_${ri + 1}`,
            legs,
            total_duration_sec: legs.reduce((s: number, l: any) => s + l.baseline_duration_sec, 0),
            total_distance_m: legs.reduce((s: number, l: any) => s + l.baseline_distance_m, 0),
          });
        });
        if (candidates.length > 0) {
          usedPaidRouting = true;
          console.info(
            "[TELEMETRY]",
            JSON.stringify({
              event: "external_api_fallback",
              provider: "google_routes_transit",
              corridor_cache_hit: 0,
              external_api_fallback: 1,
              origin_h3: originH3,
              dest_h3: destH3,
            })
          );
        }
      }
    }

    // Hard validation gate
    const valid = candidates.filter((c) => validateLegs(c.legs, verifiedMap).length === 0);
    if (valid.length === 0) {
      return new Response(
        JSON.stringify({
          status: "FALLBACK_TO_ROAD",
          recommend_mode: "ROAD",
          fallback_to_road: true,
          short_trip_guard: false,
          cache_hit: false,
          reason: "No verified strictly typed transit itinerary available. Falling back to Road mode.",
          itinerary: null,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let chosen = valid.sort((a, b) => a.total_duration_sec - b.total_duration_sec)[0];
    let usedLlm = false;
    let summaryNarration = chosen.legs
      .map((l: any, i: number) => `${i + 1}. ${l.modality_class}: ${l.to_station_name || l.to_name || "stop"}`)
      .join(" -> ");

    // Optional Gemini 2.5 Flash-Lite verification & narration (strict JSON)
    if (geminiApiKey) {
      const gRes = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": geminiApiKey },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: "Validate station_ids, reject mixed METRO+TRAIN legs, rank for Indian commuters, and narrate step-by-step using ONLY supplied JSON." }],
            },
            contents: [{ role: "user", parts: [{ text: JSON.stringify({ verified_stations: Array.from(verifiedMap.values()), candidates }) }] }],
            generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
          }),
        }
      );
      if (gRes.ok) {
        const gJson = await gRes.json();
        const raw = gJson?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (raw) {
          const parsed = JSON.parse(raw);
          const llmMatch = valid.find((c) => c.candidate_id === parsed.selected_candidate_id);
          if (llmMatch) {
            chosen = llmMatch;
            usedLlm = true;
            if (parsed.summary_narration) summaryNarration = parsed.summary_narration;
          }
        }
      }
    }

    // 4. Write validated skeleton back to persistent H3 Corridor Memory Cache
    const corridorKey = `${originH3}->${destH3}:multimodal:9`;
    await supabase.from("corridor_memory_cache").upsert(
      [
        {
          corridor_key: corridorKey,
          origin_h3: originH3,
          dest_h3: destH3,
          h3_resolution: 9,
          travel_mode: "multimodal",
          legs_skeleton: chosen.legs,
          total_baseline_duration_sec: chosen.total_duration_sec,
          total_baseline_distance_m: chosen.total_distance_m,
          gtfs_version: gtfsVersion,
          expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
        },
      ],
      { onConflict: "corridor_key" }
    );

    return new Response(
      JSON.stringify({
        status: "OK",
        recommend_mode: "MULTIMODAL",
        fallback_to_road: false,
        short_trip_guard: false,
        cache_hit: false,
        gtfs_version: gtfsVersion,
        itinerary: {
          ...chosen,
          summary_narration: summaryNarration,
        },
        meta: { usedPaidRouting, usedLlm, corridor_key: corridorKey },
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({
        status: "FALLBACK_TO_ROAD",
        recommend_mode: "ROAD",
        fallback_to_road: true,
        error: error.message,
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
