# YatraAlert — Web Version (v2.0)

AI-powered dynamic destination alarm, multi-modal travel radar (**Road / Metro / Suburban Rail / Mainline Rail / RRTS / Walk**), real-time Guardian SOS safety companion, **WorkSafe B2B** night-shift console, and **India DPDP Rules 2025** privacy controls.

## Live URLs

- **Main App (Traveler / Guardian):** https://yatraalert.vercel.app
- **WorkSafe B2B HR Console (Night-Shift Safety):** https://yatraalert.vercel.app/worksafe

### How to Open WorkSafe from the Main Website
1. Open https://yatraalert.vercel.app (sign in or tap **Skip for now**).
2. Tap the **Settings** tab (bottom-right gear icon).
3. Scroll to the **Privacy & DPDP Rules 2025** card.
4. Tap **Open WorkSafe B2B HR Console →** (or visit `/worksafe` directly).

## What's New in v2.0

- **Left-Side Sliding Trip Drawer:** Flush-left drawer (≤ 50% width on desktop/tablet, 85% max on mobile) with drag/click handle, independent vertical scrolling, and responsive map fit-bounds padding.
- **Strict Transit Taxonomy & H3 Corridor Memory Cache:** Immutable `modality_class` enum (`ROAD`, `METRO`, `SUBURBAN_RAIL`, `MAINLINE_RAIL`, `RRTS`, `BUS`, `WALK`) separating co-located Metro and Rail hubs with explicit `WALK` transfer edges, plus PostGIS migration and `India_GTFS` / `Bharatlas` ingestion script.
- **Hybrid Neuro-Symbolic Transit Engine:** Cache-first H3 lookup → local GTFS / OTP2 → Google Routes fallback, verified by `gemini-2.5-flash-lite` with mandatory deterministic hard validation.
- **Distinct Multi-Modal Map & Multi-Leg Alarm Cascade:** Official-color Metro lines (`M` badge), dashed amber-orange Rail, dotted teal Walk footpaths, solid slate-blue Road, Leg 1/2/3 cascading alerts, Coach-Polite 30s escalation, and Missed Stop reverse route helper.
- **Hybrid Open-Source Map Stack & Telemetry:** Light/Dark synced OSM & CartoDB Dark Matter tiles, OSRM/Valhalla primary routing (optional Ola Maps fallback), local-index-first search, and structured `[TELEMETRY]` hit-rate logging.
- **Platform Adapter (`src/platform/platformAdapter.js`):** Clean web-compatible wrappers for Geolocation, Wake Lock, Audio/Speech/Vibration, Notifications, and Storage—ready for Capacitor Android later.
- **WorkSafe B2B Console (`/worksafe`) & India DPDP Rules 2025:** Live fleet map, HR seat management (`₹99 / ₹129 / ₹149` per employee/month), CSV/PDF statutory night-shift audit export, itemized English/Hindi/Bengali consent screen, auto-purge of completed trip GPS traces, 48h inactivity erasure hook, 1-year access audit logs, and under-18 parental guardian consent gate.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

## Production Build & Tests

```bash
npm run build
npm run preview
node --test tests/v2TransitTaxonomy.test.mjs tests/hybridTransitEngine.test.mjs
```

Output is generated in `dist/`.

## Deploy to Vercel / Render

- **Vercel:** Connected to `main` (`vercel.json` preconfigured for SPA routing).
- **Render:** Blueprint preconfigured in `render.yaml` (`runtime: static`).
- Copy `.env.example` values into your hosting dashboard environment variables.

## Security Note

Frontend code reads only public `VITE_*` variables (never hardcode a Supabase `service_role` JWT in client code). Server-side secrets (`GEMINI_API_KEY`, `GOOGLE_ROUTES_API_KEY`, `OTP2_BASE_URL`, etc.) belong exclusively in Supabase Edge Function secrets (`supabase secrets set`).
