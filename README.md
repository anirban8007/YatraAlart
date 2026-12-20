# YatraAlert — Web Version (Deployable on Vercel & Render)

Converted from the Android/Expo repository (`YatraAlert_app_version/` kept intact inside this folder) with **exact UI/UX, business logic, and backend parity**.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

## Production Build

```bash
npm run build
npm run preview
```

Output is generated in `dist/`.

## Deploy to Vercel

1. Push this folder (root containing `package.json`, `vercel.json`, `vite.config.js`, `src/`, `public/`) to GitHub.
2. Import the repository on [Vercel](https://vercel.com).
3. Framework preset: **Vite** (auto-detected).
4. Build command: `npm run build` | Output directory: `dist`.
5. Optional environment variables:
   - `VITE_CLERK_PUBLISHABLE_KEY` (defaults to the project's configured Clerk publishable key)
   - `VITE_MAPBOX_ACCESS_TOKEN` (optional — uses OpenStreetMap tiles automatically when unset)
6. Deploy. SPA routing rewrites are preconfigured in `vercel.json`.

## Deploy to Render

1. Push this folder to GitHub.
2. On [Render](https://render.com), choose **New → Blueprint** (uses `render.yaml`) or **New → Static Site**.
3. Build command: `npm install && npm run build`
4. Publish directory: `dist`
5. Rewrite rule: `/*` → `/index.html` (preconfigured in `render.yaml`).

## Security Note

The original Android repository hardcoded a Supabase `service_role` JWT inside `src/utils/api.js` (named `SUPABASE_ANON_KEY`). To keep exact backend parity without altering logic, the same configuration is preserved here — **recommended before wide public launch**: rotate that key in Supabase and replace it with the public `anon` key while enforcing proper Row Level Security policies.
