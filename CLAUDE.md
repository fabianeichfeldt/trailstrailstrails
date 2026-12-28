# TrailRadar — Claude Code instructions

## Project in one line
Nuxt 4 + Pinia + Supabase + Leaflet app for discovering legal MTB trails. SSG via `nuxt generate`, deployed to GitHub Pages + Cloudflare Workers. PWA for mobile. Target audience: mountainbikers — tech-savvy, expect a polished modern app aesthetic (custom CSS, no component framework).

---

## Features & roles

### User roles

| Role | How assigned | What they can do |
|---|---|---|
| anonymous | no login | browse map, view trail details, view photos |
| registered user | self-signup | + upload photos, like/favorite spots |
| trailcrew | **invite-only by admin** | + access SpotManager for their assigned spots |
| admin | set directly in DB | + SpotManager for all spots, approve new spots, manage embed tokens, assign trailcrew |

**Why trailcrew is invite-only:** trailcrew members are real trail builders with real-world accountability for the accuracy of a spot's data. Self-signup would let anyone corrupt official status, closure rules, or GPS tracks for a live spot. admin assigns spots to trailcrew via the `trailcrew_spots` junction table in Supabase.

**Trail approval** (new spots submitted by any user) is admin-only and currently handled directly in Supabase — there is no approval UI yet.

### SpotManager (`app/spot_manager/`)
The SpotManager is the privileged maintenance interface, visible only to trailcrew and admin. It allows editing all operational fields of a spot:

- **GPX tracks** — upload, reorder, delete trail and tour GPX files; automatic RDP thinning + Fréchet-based tour segment matching (`GpxProcessor.ts`)
- **Spot details** — open/closed status, status hint, affected trails, seasonal dates, access type, donation URL, rules, description, opening hours
- **Rain/night policies** — rain closure window, night riding window
- **Embed tokens** (admin-only) — create and manage iframe embed tokens with host allowlists and trail pickers

The SpotManager is **not a separate app** — it lives inside the same Nuxt project but is guarded at the UI level (`isTrailcrew` / `isAdmin` computed from `stores/auth.ts`) and at the DB level via RLS.

**SpotManager must use the shared `stores/auth.ts` Pinia store.** Never create a second auth store or local auth state inside SpotManager. A second store causes `sub`/`userId` mismatches and silent auth failures.

### Other features
- **Map** — Leaflet markers for trails, bikeparks, dirtparks; filter by type; geolocation FAB
- **Trail detail pages** — full info, photos, GPX elevation profiles, likes
- **Activity feed** — latest community contributions (new spots, photos, GPX routes)
- **Embed widget** — token-scoped iframe embeds served via Cloudflare Worker (`/_embed/[token]`)

### Embedded maps

Two different surfaces, don't conflate them:

- **Spot-detail pages** (`trails/[slug].vue`, trail branch) render their map as an **inline Vue component** (`SpotDetailMiniMap.vue` → `app/map/miniMap.ts`), fed by the data already in `spotPanelStore` (through the `communication/` REST layer, so it's offline-cacheable). No iframe, no token, no worker, no `postMessage`. This reverses the earlier "spot page embeds itself through `/embed/[token]`" decision (the double-Leaflet-bundle cost) — for the spot page only.
- **Region overview pages** (`trails/[slug].vue`, region branch) **and third-party sites** still use the `/embed/[token]` iframe + `/_embed` Cloudflare Worker (`embed.js` snippet, host allowlist, admin token UI). `app/pages/embed/[token].vue` renders through the same `app/map/miniMap.ts` module. The region iframe needs the interim `EMBED_BASE = import.meta.dev ? '' : 'https://trailradar.org'` gate so it resolves in the Capacitor native shell (origin `https://localhost`).

---

## Supabase rules

These facts are not derivable from reading the TypeScript code — get them wrong and writes silently fail or bypass security.

- **Role resolution:** always use the `get_my_role()` SECURITY DEFINER RPC (see `stores/auth.ts`). Never query `user_roles` directly from client code — it requires a fallback only if the RPC fails.
- **Write gate for trailcrew:** `can_edit_spot(spot_id)` is the single Postgres function that authorises trailcrew writes. It returns true if the caller is admin, or if the caller is trailcrew with a matching row in `trailcrew_spots`. Any new INSERT/UPDATE policy on spot-related tables must use this function.
- **DELETE is admin-only** on `spot_gpx_trails`, `spot_gpx_tours`. Trailcrew can insert and update but not delete.
- **RLS is enforced on all write tables.** The anon key is embedded in client JS — all write protection is in Postgres, not in application code.
- **Paid features are gated by an edge function, never by the client alone.** The function checks the JWT and calls `has_min_tier(level)` as the caller; the client's gate (`app/entitlements/gatedFetch.ts`) only decides what to render and whether to ask. A new paid fetch is one `GatedAdapter` in `communication/` (endpoint + freshness rule), never its own cache/403 handling, and is added to `plugins/paidCacheSweep.client.ts` so a sign-out sweeps its cache. Example: `trail-condition` in `trailradar-backend` (its `REQUIRED_LEVEL` must equal `FEATURES.trail_condition.minLevel`); the client side is `trailConditionAdapter` in `app/communication/weather.ts` → `useTrailCondition`.
- **Key tables:** `user_roles` (role per user), `trailcrew_spots` (user ↔ assigned spot), `trail_details` (status/rules/description per spot), `spot_gpx_trails`, `spot_gpx_tours`, `embed_tokens`, `embed_token_trails`.
- **`app/types/database.types.ts` is generated, gitignored, and machine-local.** It types the handful of places using `useSupabaseClient()` directly (`stores/auth.ts`, `stores/trails.ts`, `AddSpotModal.vue`, `profile.vue`, `plugins/auth.client.ts`) — most data fetching goes through the raw-REST `communication/` layer instead, which this file doesn't affect. Without it, `@nuxt/supabase` logs a harmless `Database = unknown` warning and those few call sites lose autocomplete/type-checking on table and column names. **Regenerate it after any schema change** (new/renamed table or column, new RPC): `npx supabase gen types typescript --project-id ixafegmxkadbzhxmepsd --schema public > app/types/database.types.ts` (requires the Supabase CLI logged in with access to the project — run this yourself rather than asking Claude to run it non-interactively).

---

## No live Nitro server in production

SSG deploy = no server at runtime. A `server/api/*.ts` route only works in prod if the prerender crawler bakes it into `.output/public/api/...` at build time — otherwise `$fetch()` 404s silently (often masked by `default: () => []`). Don't add server/api routes expecting live execution; fetch Supabase REST directly from the client instead (`REST`/`anonHeaders()` in `http.ts`, pattern: `getLatestPhotos` in `trails.ts`).

**Never add a `server/api/**` or `server/routes/**` file with a dynamic segment** (`[id]`, `[slug]`, ...) — it only works for whichever values existed in the DB at the *last* build; anything added or changed since 404s silently in production, with dev (live Nitro) and the mocked test suite both unable to catch it. This shipped once already: `trails/[slug].vue` called `server/api/trail/[id].get.ts`, and production broke while every test stayed green, because `tests/fixtures.ts` mocked that route directly instead of exercising a real static build — see `app/architecture.test.ts`'s "No dynamic server/api routes" test, which now enforces this (fails the build if you add one without an explicit, justified exemption there). `server/routes/_embed/[token].get.ts` is the one existing exception — it's served by a separately-deployed Cloudflare Worker, not this build's own Nitro output.

---

## Mandatory rules

### Tests must stay green
- **Always run `npm test` before reporting work done.** All unit tests must pass.
- **Test hooks are quiet by design and run when an agent says it's done, not per edit** (`.claude/hooks/run-tests.sh`) — red is expected mid-TDD, so per-edit feedback was noise. `SubagentStop`: tests related to the changed `.ts`/`.vue` files; `Stop`: the full unit suite. Both skip when nothing changed since the last green full run (mtime marker, so mid-turn commits still count); silent on pass, ≤25-line summary on fail. `Stop` then also runs the Playwright E2E suite (after unit is green) when `app/`, `server/`, `tests/`, `playwright.config.ts` or `nuxt.config.ts` changed since the last green E2E run (own mtime marker, per-checkout `E2E_PORT`, dev server torn down, skipped if browsers are missing). Do not re-add a per-edit (`PostToolUse`) test hook.
- **UI changes:** when a change touches UI files (`app/**/*.vue`, CSS, pages, components), run `/ui-summary` before opening the PR and link the overview under `## UI overview` in the PR body.
- Playwright E2E: run `npm run test:e2e` when touching map interaction, auth flow, or add-spot flow.
- **Every bug fix and every new feature needs a corresponding test.** If you add a function, add a unit test. If you add a user flow, extend the Playwright spec.
- The architecture tests in `app/architecture.test.ts` enforce structural invariants — if you change architecture, update those tests to match the new target, don't just delete the assertion.
- **When fixing a bug, write a failing test first.** The test must fail on the broken code before you touch the fix. A test that passes before the fix is not acceptable.
- **Tests must never call the production database.** Use a placeholder `SUPABASE_URL` (e.g. `http://localhost:54321`) in the test environment. Mock at the HTTP boundary if DB behaviour is needed.
- **Prefer vitest over Playwright.** Default to vitest for all new tests. Only use Playwright when the behaviour genuinely cannot be tested with vitest (e.g. real browser rendering, real auth cookie flows).
- **Vitest runs in `node` by default.** A test that mounts components or touches `document`/`window`/`localStorage` starts with `// @vitest-environment happy-dom` (missing it fails with "document is not defined"). Don't flip the global default back: per-file happy-dom setup was the largest share of suite time.
- **PGlite RLS tests: migrate once, clone per test.** Build the migrated DB in `beforeAll`, give each test `await template.clone()` in `beforeEach`, close it in `afterEach` (pattern: `app/communication/trailPhotoRls.test.ts`). A `new PGlite()` per test costs 1–3 s.

### Mobile is first-class
- Every UI change must work on mobile. Check touch targets, scrolling, and layout at small viewports before reporting done.
- **No browser chrome outside a normal tab.** The app also runs as an installed PWA (standalone display-mode) and inside the Capacitor native shell. In those contexts there's no URL bar and no browser back button; swipe-back is unreliable or absent. Android native has a global hardware-back handler (`plugins/capacitor.client.ts` → `window.history.back()`), but **iOS native and standalone PWA have nothing** — a full-page route the user lands on there is a dead end unless it ships its own visible "back" affordance. Content pages use a static `<NuxtLink to="/map" class="back-link">← Zurück zur Karte</NuxtLink>`. Pages reachable by client-side nav from the map (`trails/[slug]`) use `useBackNavigation()` (`app/composables/useBackNavigation.ts`) instead: `router.back()` when there's in-app history (returns to the map with its pan/zoom/panel state), hard-navigate to `/map` when the page was opened cold from a shared link / search / home-screen icon / push. Test any new top-level page by opening it as the *first* page in the iOS app or a standalone window.

### First visits on a slow connection
- **FontAwesome is a subset** (`app/assets/css/icons.css`, `app/assets/fonts/`, generated). After using a new `fa-…` icon run `npm run icons`; `app/iconFont.test.ts` fails until you do.
- **Never add images to the service worker precache** (`workbox.globPatterns`): every first visitor downloads all of it in the background. They are cached as they are seen (`site-images`).
- Prefetch hints are off except for what `build/prefetch.ts` allows; the map warms the spot page itself (`pages/map.vue`).
- The spot page must not wait for `nearby.json`/`regions.json` on client navigation, and the 2D track view loads only spots near the view (`spotsNearView`).
- **Automated size & speed budgets:** `npm run perf:budget` (`scripts/perf-budget-lib.mjs` holds all transfer-size limits) runs on every branch push via `nuxt build` with placeholder env and again on `main` after `nuxt generate` before Pages upload. `npm run perf:live` (`.github/workflows/perf-live.yml`) benchmarks `https://trailradar.org` after every deploy and daily, blocking `stats.eichfeldt.de` and `add-visit`.

### Ask, don't assume
- If the intended design or architectural target for a task is unclear, **ask before implementing**. A wrong assumption costs more to undo than a 30-second clarification.
- This applies especially to: new user flows, new API endpoints, changes that span multiple layers, and anything that touches the filter/marker pipeline.
- **Log decisions in Notion.** When the user confirms a design/architecture decision or reverses an earlier one, add a row to the Notion "Trailradar Decision Log" (data source `collection://e3b6aa7d-3748-4cbc-a10b-9c7779cd71c0`): Decision, Date, Area, Status, Why, Rejected alternatives, Source (spec/PR link). Mark a reversed entry `Superseded`. CLAUDE.md keeps only the current rule; the history lives there. No Notion MCP in the session → mention the decision in the final summary instead.

### Code comments
- Keep comments short and precise — one line, stating the non-obvious *why*, not the *what*. If it needs a paragraph, put it in the PR description instead.

### Git commits & worktrees
- **Never commit to `main` directly** unless the user explicitly says to in that request. Default: work happens in an isolated **git worktree**, not a feature branch in the primary checkout. An explicit "commit to main" / "commit directly to main" for the task at hand lifts this — for that request only, not as a new standing default.
- **Start new tasks in a worktree under `../trailstrailstrails_worktrees/`**, not `git checkout -b`, at the start of the task and without asking first (this file opts the project in to worktrees, which satisfies `EnterWorktree`'s "only when explicitly instructed" condition):
  1. `git worktree add ../trailstrailstrails_worktrees/<name> -b <name> main`
  2. `EnterWorktree` with `path` = that absolute path. Never `name`: it creates under `.claude/worktrees/`, which Orca doesn't list and where nested packages resolve from the primary checkout's stale `node_modules`.
  3. `npm ci` in the worktree before running tests (a fresh worktree has no `node_modules`; never symlink the primary's). The test hook runs `nuxt prepare` itself whenever `.nuxt` is missing or stale.
- **Skip this if the session already runs inside a worktree** (an Orca workspace under `~/src/trailstrailstrails_worktrees/`, or a legacy `.claude/worktrees/` one) — check with `git rev-parse --git-dir` (contains `/worktrees/`). Nesting a second worktree splits the work across two branches.
- **Opening in Orca:** `orca file open <abs file> --worktree path:<abs worktree> --focus`. Confirm the worktree appears in `orca worktree list` before telling the user it's open.
- If already mid-task on a plain feature branch in the primary checkout (not a worktree) when this rule applies, that's fine to finish out — don't migrate work-in-progress into a worktree mid-task. Start the next task in a worktree instead.
- Commit at logical checkpoints inside the worktree — it lets the user review progress and keeps the work recoverable.
- Only call `ExitWorktree` when the user asks to leave or wrap up that piece of work, always with `action: "keep"` (it can't remove a worktree entered by `path`). If the user says the work is abandoned/no longer needed, then also run `git worktree remove ../trailstrailstrails_worktrees/<name>` from the primary checkout.
- The user merges finished worktree branches into `main` themselves, and removes the worktree once merged (or asks Claude to, via `git worktree remove`).

---

## `srcDir: 'app'` — path traps

- `~/` = `app/`, `@@/` = project root. Use `@@/build/region`, never `~/build/...`.
- `public/` and `server/` are **root-level**, siblings of `app/`, not nested inside it — Nuxt 4 resolves them relative to the project root even though `srcDir` is `app`. Don't move them under `app/public/` or `app/server/`; Nuxt won't find them there.
- Inside `app/` or `server/`, never reach *into* the other tree with a literal `~/server/...` or similar srcDir-relative alias — `~/` only resolves inside `app/`. Use the root alias instead: `@@/server/...`.
- Image tags for public assets: `:src="'/assets/foo.webp'"` not `src="/assets/foo.webp"` — Vite transforms static `src=` into a module import from `app/`, which misses root-level `public/`.
- Never write `../../app/something` from inside `app/` — resolves to `app/app/` (double segment).
- CSS imports in TS modules: relative paths only (`../css/foo.css`), never `/app/css/foo.css`.

Full rationale: `docs/folder-structure-plan.md`.

---

## Architecture

### Dependency layers (bottom → top; lower layers must not import higher)

```
app/anon.ts
  └── app/communication/http.ts        (shared HTTP client, env-based URL)
        └── app/communication/*.ts     (data/API functions)
              └── app/map/             (map UI, receives deps via injection)
              └── app/stores/          (Pinia state — imports communication/, never map/)
                    └── app/composables/   (Vue composables — orchestrates stores + map)
                          └── app/components/ / app/pages/
```

**Enforced by:** `app/architecture.test.ts` (vitest) + `.dependency-cruiser.cjs`

### Key rules per layer

**`app/communication/`**
- No hardcoded Supabase project URL. Always use `REST`, `FUNCTIONS`, `anonHeaders()`, `userHeaders(token)` from `./http.ts`.
- Must not import from `stores/`, `composables/`, or `app/map/`.
- Gold standard to follow: `app/spot_manager/Api.ts`.

**`stores/`**
- Each store owns one domain: `auth`, `trails`, `filters`, `map`, `spotPanel`.
- Auth store owns auth state and auth operations only (signIn/signUp/signOut/profile). Photo/file uploads that also write to DB tables belong in `app/communication/`.
- `spotPanel` store (`app/stores/spotPanel.ts`) owns all spot-panel state: which spot is open, active tab, tour/trail selection, parking lots, comments. `SpotPanel.vue` and its child components (`SpotPanelHeader.vue`, `SpotPanelTabs.vue`, `SpotPanelInfoTab.vue`, etc.) read/write it directly.
- Must not import from `app/map/`.

**`composables/`**
- `useTrailMap` owns the live `/map` Leaflet instance (client-only, inside `onMounted`) — the interactive map, its markers, and the spot panel's Leaflet-side effects (trail polyline restyling, tour-segment layers, the hover marker) as `watch()`es on `useSpotPanelStore()` — see `SpotPanel.vue`/`app/stores/spotPanel.ts`. The **only** other place Leaflet `L` lives is `app/map/miniMap.ts`, the read-only mini-map renderer for the spot-detail page (`SpotDetailMiniMap.vue`) and the third-party embed page (`/embed/[token]`); it dynamic-imports `leaflet` inside `createMiniMap()` and takes no store/composable deps.
- MapLibre loads only through `app/map/maplibre.ts` (dynamic import, shared terrain source and sky) and has two renderers: `terrainMap.ts` (one spot, with the ride) and `terrainOverview.ts` (the whole `/map`).
- **3D `/map`:** `MapView.vue` owns the 2D/3D switch and sends search, deep links and the location button to the map on screen. Leaflet stays mounted but hidden; adding a spot returns to 2D. `useTerrainOverview` feeds stores + `markerPresentation`/`gpxOverview` into the renderer, tracks come from the `spotLayerCache` shared with `useTrailMap`. All zooms outside the renderer are Leaflet's (MapLibre's + 1, `terrainView.ts`). The ground is OSM raster + hillshade by default; the „Luftbild“ icon button (`mapStore.terrainPhotos`, shown only where photos exist) puts the states' photos on top, cut out at the border by `aerialTile()`. 3D OSM tiles use `tile.openstreetmap.org` without a/b/c, because the service worker caches those as opaque responses MapLibre cannot read.
- **Two-finger tilt** (`/map` in 3D, spot fullscreen) is our own `bindTouchTilt` (`terrainGestures.ts`), with MapLibre's `touchPitch` off: that one moves the map unless the fingers lie side by side and start together. Inline on the spot page two fingers move the map.
- **Sun mode** (both 3D views): `useSunMode` owns time, worker and shares, `sunLayer.ts` draws, `SunControl.vue` is the UI. A spot has one fixed area; on `/map`, `useTerrainOverview` restarts it when the camera rests outside the lit area, a zoom level closer or over new tracks, and only from Leaflet zoom 11.5 (coarser height cells lose the ridges). Its state is `mapStore.terrainSun`.
- The 3D spot view (`app/map/terrainMap.ts`) opens inline over the mini-map through the 2D/3D switch (`SpotDetailMap.vue`); fullscreen teleports the same live element, never a second map. It is dynamic-imported on tap and kept out of the PWA precache (`globIgnores` in `nuxt.config.ts`). Aerial photos come from the state survey offices in `app/map/aerialImagery.ts`; a spot whose trails no single listed state covers gets no switch. Adding a state: check licence, CORS and EPSG:3857, then add its outline to `stateBorders.ts`, a provider row, its name in `privacy.vue` and a `tests/fixtures.ts` mock.
- Filter logic lives exclusively in `filtersStore.apply()`. The composable calls it — never reimplements it inline.
- What a `/map` pin, cluster, GPX soil chip or radar cloud shows (Boden-Radar badges, range ghosting, sample demo pins) comes from `app/map/markerPresentation.ts`; `useTrailMap` only applies that view model to Leaflet. Soil range matching only dims, never hides, so it lives there, not in `filtersStore`.
- Do not reach into the DOM with `getElementById` from composables. Reactive state should live in the component.

**`app/map/`**
- Receives auth/state via constructor injection (not by importing stores).
- Must not import from `stores/`.

### Adding a new spot type
Every per-type fact (base table, details table/endpoint, labels, GPX sections, marker category, filter toggle, add-spot endpoint, SpotManager capabilities) lives in the `SPOT_TYPES` registry, `app/types/SpotTypes.ts`. It has no imports, so `server/` reads it via `@@/app/types/SpotTypes`.
1. Add a row to `SPOT_TYPES` (and its type to `SpotType`) — the resolver (`resolveSpot` in `communication/trails.ts`), list fetches, filters, marker icon, hero label, SpotManager picker, activity feed, profile and the Nuxt `_embed` route all read it.
2. Add the interface in `app/types/Trail.ts` extending `BaseTrail`, add it to the `Trail` union, add a type guard.
3. Add a visibility toggle ref to `stores/filters.ts` (named by the row's `filterKey`) and a `.map-pin-<markerCategory>` style; the store field + list in `stores/trails.ts` if the map lists it.
4. Extend the table-driven test in `app/types/SpotTypes.test.ts`. `app/architecture.test.ts` forbids raw spot-table literals outside the registry.
5. The deployed `/_embed` Worker is the hand-maintained `cloudflare/embed-worker.js`, which does **not** read the registry: add the type to its `TABLE` and its wildcard fetches, then deploy the Worker manually.

### Open/Closed pattern for trail type dispatch
```typescript
// CORRECT — closed to modification when a new type is added
const ENDPOINT: Record<Trail['type'], { path: string; param: string }> = {
  trail:    { path: 'trail-details',      param: 'trail' },
  bikepark: { path: 'bike-parks-details', param: 'id' },
  dirtpark: { path: 'dirt-parks-details', param: 'id' },
}

// WRONG — requires editing when a new type is added
if (isDirtPark(trail)) { ... }
else if (isBikePark(trail)) { ... }
else { ... }
```

---

## Test suite overview

| Command | What it covers |
|---|---|
| `npm test` | unit tests incl. architecture invariant tests |
| `npm run test:coverage` | unit tests + v8 coverage (`coverage/index.html`); this is what CI runs, report uploaded as the `coverage-report` artifact |
| `npm run test:mutation` | Stryker mutation testing over `app/`, `server/`, `build/` `.ts` (slow, incremental; HTML in `reports/mutation/`). Scope it: `MUTATE="app/utils/**/*.ts" npm run test:mutation` (never `--mutate`: it drops the test-file exclusions). Static mutants are skipped (`ignoreStatic`). Not in CI |
| `npm run lint:arch` | Import boundary enforcement via dependency-cruiser |
| `npm run test:e2e` | Playwright tests covering map, auth, add-spot, search, filters |
| `npm run verify:static-build` | Real `nuxt generate` build, served as pure static files (no live Nitro), checks a real trail page actually renders. Runs in CI as a step in the `build` job (`.github/workflows/deploy.yml`), right after `generate` and before the deploy artifact is uploaded — a failure blocks the deploy. Not part of `npm test` (needs real Supabase creds, takes minutes) — run it manually too before/after changes to trail/spot data fetching |
| `npm run perf:budget` | Checks compressed transfer sizes of the SW precache (≤ 0.70 MB, no image other than `assets/logo.webp`) and `/map` initial JS/CSS in `.output/public` (`scripts/perf-budget-lib.mjs`). Runs in CI on every branch push (`nuxt build`, placeholder env) and on `main` after `nuxt generate` |
| `npm run perf:live -- <url>` | Runs 5 cold Pixel 7 slow-4G + 4x CPU Playwright benchmarks on `<url>` (pins, pin tap, zoom-to-tracks; blocks `stats.eichfeldt.de` and `add-visit`). Runs post-deploy and daily via `.github/workflows/perf-live.yml` |

**Test locations:**
- Unit tests: `app/**/*.test.ts` (picked up by vitest automatically)
- Architecture tests: `app/architecture.test.ts`
- E2E tests: `tests/*.spec.ts`
- Static-build verification: `scripts/verify-static-build.mjs`

---

## Key files

| File | Role |
|---|---|
| `app/communication/http.ts` | Shared HTTP client — single source of Supabase URL and auth headers |
| `app/communication/trails.ts` | Trail/GPX data fetching |
| `app/communication/photos.ts` | Trail photo upload + image resizing |
| `app/spot_manager/Api.ts` | Admin/trailcrew API — **gold standard for HTTP layer design** |
| `app/spot_manager/GpxProcessor.ts` | GPX parsing, RDP thinning, Fréchet matching — pure functions |
| `app/types/Trail.ts` | Discriminated union + type guards — **the canonical trail type system** |
| `app/stores/auth.ts` | Auth state + auth operations only |
| `app/stores/filters.ts` | Single source of truth for all trail-type visibility filtering |
| `app/composables/useSpotDetail.ts` | Everything `trails/[slug].vue` loads for one spot: slug→id 301, post-mount refresh, live per-spot loads with stale guards, reset on navigation — the page only lays out sections |
| `app/stores/spotPanel.ts` | Spot panel state (open spot, active tab, tour/trail selection, parking, comments) — **gold standard for this kind of panel** |
| `app/components/map/SpotPanel.vue` | Top-level spot panel shell — mounted as a sibling of `<MapView>` in `app/pages/map.vue`; assembles the header/tabs/info/tours/trails/parking/elevation child components |
| `app/map/miniMap.ts` | Read-only Leaflet mini-map renderer (`createMiniMap()` → `{ flyTo, setData, destroy }`) — shared by the spot-detail page and the third-party embed page; dynamic-imports `leaflet`, no store/composable deps |
| `app/components/trail_detail/SpotDetailMiniMap.vue` | 2D half of the spot-detail map — wires `spotPanelStore` (data / parkingLots / selectItem) to `createMiniMap`; client-only init, stable SSR placeholder |
| `app/map/terrainMap.ts` | 3D spot view renderer (`createTerrainMap()` → `TerrainHandle`); flight maths in `trailFlight.ts`, trackpad in `terrainGestures.ts`, name overlap in `terrainLabels.ts`, UI in `SpotDetailTerrain.vue`, 2D/3D switch in `SpotDetailMap.vue` |
| `app/map/terrainOverview.ts` | 3D renderer of the whole `/map` (`createTerrainOverview()`); state wiring in `useTerrainOverview.ts`, pure geometry and clustering in `terrainView.ts`, UI in `MapTerrain.vue` |
| `app/composables/useTrailMap.ts` | Live `/map` init, applies the marker view model to Leaflet, geolocation, FAB, spot-panel Leaflet effects — client-only |
| `app/map/markerPresentation.ts` | Pure marker view model: type-filtered trails + soil state (+ view bounds) in → pins, cluster levels, GPX soil chips, radar points, counter out; no Leaflet, no stores |
| `app/entitlements/gatedFetch.ts` | Paid-feature fetch state machine (checking · locked · idle · loading · ready · error): gate, 403 → locked + cache sweep, user-scoped cache cleared on logout, stale guard. Features plug in a `GatedAdapter` |
| `app/architecture.test.ts` | Vitest tests that enforce structural invariants |
| `.dependency-cruiser.cjs` | Import boundary rules |
