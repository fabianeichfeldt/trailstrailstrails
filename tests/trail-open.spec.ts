import { test as baseTest } from '@playwright/test';
import { test, expect, setupAllMocks, MOCK_TRAILS } from './fixtures';

// Decodes an OSM tile request URL (.../{z}/{x}/{y}.png) back to the
// lat/lng/zoom it covers — lets a test prove the live map actually flew to
// a given spot without needing to expose the Leaflet instance to the page.
function decodeTileUrl(url: string): { z: number; lat: number; lng: number } | null {
  const match = url.match(/\/(\d+)\/(\d+)\/(\d+)\.png/);
  if (!match) return null;
  const [, zStr, xStr, yStr] = match;
  const z = Number(zStr);
  const n = 2 ** z;
  const lng = Number(xStr) / n * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * Number(yStr) / n))) * 180 / Math.PI;
  return { z, lat, lng };
}

function trackTileRequests(page: import('@playwright/test').Page): string[] {
  const tileUrls: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('tile.openstreetmap.org')) tileUrls.push(req.url());
  });
  return tileUrls;
}

// ── Via ?trail= query param ────────────────────────────────────────────────────
// The news cards on the landing page link to /map?trail=ID. The map page
// reads this query param on mount and flies the still-live map to that
// spot's coordinates and zooms in — it stays on /map. Only clicking the
// spot's own marker (see the "marker click" tests further down) opens its
// detail page; see useTrailMap.ts's openTrailFn.

baseTest('/map?trail= flies the live map to the spot\'s coordinates without navigating', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  const tileUrls = trackTileRequests(page);

  await page.goto('/map?trail=t1');
  await expect(page.locator('[data-testid="map-container"]')).toBeVisible();
  await page.waitForTimeout(1500); // let the flyTo animation finish and its tiles fire

  await expect(page).toHaveURL(/\/map(\?|$)/);
  const flownTiles = tileUrls.map(decodeTileUrl).filter((t): t is NonNullable<typeof t> => t?.z === 13);
  expect(flownTiles.length).toBeGreaterThan(0);
  // t1's fixture coordinates (tests/fixtures.ts)
  expect(flownTiles.some(t => Math.abs(t.lat - 47.71) < 0.05 && Math.abs(t.lng - 11.76) < 0.05)).toBe(true);
  assertNoLeaks();
});

baseTest('/map?trail= works for a bikepark', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  const tileUrls = trackTileRequests(page);

  await page.goto('/map?trail=b1');
  await expect(page.locator('[data-testid="map-container"]')).toBeVisible();
  await page.waitForTimeout(1500);

  await expect(page).toHaveURL(/\/map(\?|$)/);
  const flownTiles = tileUrls.map(decodeTileUrl).filter((t): t is NonNullable<typeof t> => t?.z === 13);
  expect(flownTiles.length).toBeGreaterThan(0);
  // b1's fixture coordinates (tests/fixtures.ts)
  expect(flownTiles.some(t => Math.abs(t.lat - 47.68) < 0.05 && Math.abs(t.lng - 11.56) < 0.05)).toBe(true);
  assertNoLeaks();
});

// ── Trail detail page ──────────────────────────────────────────────────────────
// /trails/[id] is the full spot-detail page (evolved from a thin static SEO
// shell — see app/pages/trails/[slug].vue and tests/trails-detail-page.spec.ts
// for its section coverage). The "View on map" CTA now flies the live map
// to the spot's coordinates (Decision 10 of the spec) instead of reopening
// a panel via ?trail=.

baseTest('/trails/[id] shows the trail name and a "View on map" link that flies to its coordinates', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.goto('/trails/t1');

  await expect(page.locator('h1')).toContainText('Flowtrail Tegernsee');
  await expect(page.locator('a[href="/map?fly=47.71,11.76&zoom=13"]').first()).toBeVisible();
  assertNoLeaks();
});

// Legacy /trails/<id>/ URLs (pre-slug shares, old sitemap entries) must still
// land the user on the spot — resolved by id, then redirected to the canonical
// /trails/<slug>/ path. See getTrailBySlug/getTrailById in
// app/communication/trails.ts and the resolver in app/pages/trails/[slug].vue.
baseTest('/trails/<id> for a spot whose slug differs redirects to the slug URL', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.route('**/rest/v1/trails**', (route) => route.fulfill({
    json: [{
      id: 'legacy-uuid-123', slug: 'flowtrail-kelkheim', name: 'Flowtrail Kelkheim', type: 'trail',
      latitude: 50.13, longitude: 8.44, approved: true, creator: '', url: '', instagram: '', spotcheck: '', created_at: '2024-01-01',
    }],
  }));

  await page.goto('/trails/legacy-uuid-123');
  await page.waitForURL(/\/trails\/flowtrail-kelkheim\/?$/);

  expect(page.url()).toContain('/trails/flowtrail-kelkheim');
  await expect(page.locator('h1')).toContainText('Flowtrail Kelkheim');
  assertNoLeaks();
});

// Regression test for "the embedded map on a trail page shows the wrong
// location" (reported: /trails/[uuid] pages showing a map centered near
// Salzburg — the DEFAULT_LAT/DEFAULT_LNG fallback in app/utils/embedQuery.ts
// — instead of the trail's actual coordinates). The spot map is now the
// inline <SpotDetailMiniMap> (fed by trail.latitude/longitude directly, no
// embed query), so this decodes the OSM tile requests the mini-map's Leaflet
// instance makes back to lat/lng and checks they cover the trail's real
// coordinates, well clear of the old default.
baseTest('/trails/[id] renders an inline map centered on the trail\'s own coordinates, not the embed-query default', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.goto('/trails/t1');
  await expect(page.locator('h1')).toContainText('Flowtrail Tegernsee');

  const miniMap = page.locator('[data-testid="spot-minimap"]');
  // The mini-map's Leaflet instance actually initialised (Leaflet adds
  // .leaflet-container to the element it's mounted on)...
  await expect(miniMap).toBeVisible();
  await expect(miniMap).toHaveClass(/leaflet-container/);
  // ...centered on t1's fixture coordinates (47.71, 11.76) — well clear of
  // Salzburg (lat 47.8, lng 13.0), so a fallback-to-default regression is
  // unmistakable. SpotDetailMiniMap seeds data-fly with the spot centre.
  await expect(miniMap).toHaveAttribute('data-fly', '47.71,11.76,13');

  assertNoLeaks();
});

// This page (app/pages/trails/[slug].vue) also renders region overview
// pages through the exact same component and iframe-building logic
// (regionEmbedSrc) — same guard, different data source (a static region
// table instead of a fetched trail), covering the two branches that feed
// the same "wrong map" failure mode.
baseTest('/trails/[region] embeds a map centered on that region, not the embed-query default', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.goto('/trails/allgaeu');

  await expect(page.locator('h1')).toHaveText('Trails im Allgäu');
  await expect(page.locator('iframe.region-map')).toBeVisible();
  const src = await page.locator('iframe.region-map').getAttribute('src');
  expect(src).toBeTruthy();
  // build/region.ts: allgaeu = { lat: 47.60, lng: 10.30 }
  expect(src).toContain('lat=47.6');
  expect(src).toContain('lng=10.3');

  assertNoLeaks();
});

// Guards against stale data surviving a client-side (no full reload)
// navigation between two pages matched by the same [slug].vue component —
// e.g. via the "Weitere Regionen" links. If trail/region data were ever
// keyed off something that doesn't update on navigation, the embedded map
// (and the rest of the page) would get stuck showing the FIRST page visited
// in a browsing session, no matter which URL is now in the address bar.
baseTest('/trails/[slug] refreshes the embedded map location on client-side navigation between pages', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.goto('/trails/allgaeu');

  await expect(page.locator('h1')).toHaveText('Trails im Allgäu');
  await expect(page.locator('iframe.region-map')).toHaveAttribute('src', /lat=47\.6&lng=10\.3(&|$)/);

  // Client-side navigation to another region page matched by the SAME
  // [slug].vue component — no full page reload happens here.
  await page.locator('a[href="/trails/berlin/"]').click();

  await expect(page.locator('h1')).toHaveText('Trails in Berlin');
  await expect(page.locator('iframe.region-map')).toHaveAttribute('src', /lat=52\.5&lng=13\.4(&|$)/);

  assertNoLeaks();
});

// ── Via search — flies the map, doesn't navigate ─────────────────────────────────
// Selecting a trail/bikepark search result now flies the still-live map to
// it and zooms in, exactly like ?trail= above — it stays on /map. Only
// clicking the spot's own marker (see "marker click" below) opens its
// detail page.

test('selecting a search result flies the map to it without navigating', async ({ page }) => {
  const tileUrls = trackTileRequests(page);

  await page.locator('[data-testid="search-input"]').fill('Flow');
  await expect(page.locator('[data-testid="search-results"]')).toBeVisible();

  // Click the result item (not just the text — click the whole row)
  await page.locator('.search-result-item').filter({ hasText: 'Flowtrail Tegernsee' }).click();
  await page.waitForTimeout(1500); // let the flyTo animation finish and its tiles fire

  await expect(page).toHaveURL(/\/map$/);
  // Selecting a result clears the search UI (SearchBar.vue's select() calls clear())
  await expect(page.locator('[data-testid="search-results"]')).toBeHidden();
  const flownTiles = tileUrls.map(decodeTileUrl).filter((t): t is NonNullable<typeof t> => t?.z === 13);
  expect(flownTiles.length).toBeGreaterThan(0);
  expect(flownTiles.some(t => Math.abs(t.lat - 47.71) < 0.05 && Math.abs(t.lng - 11.76) < 0.05)).toBe(true);
});

test('selecting a bikepark in search results flies the map to it without navigating', async ({ page }) => {
  const tileUrls = trackTileRequests(page);

  await page.locator('[data-testid="search-input"]').fill('Bikepark');
  await expect(page.locator('[data-testid="search-results"]')).toBeVisible();

  await page.locator('.search-result-item').filter({ hasText: 'Bikepark Lenggries' }).click();
  await page.waitForTimeout(1500);

  await expect(page).toHaveURL(/\/map$/);
  const flownTiles = tileUrls.map(decodeTileUrl).filter((t): t is NonNullable<typeof t> => t?.z === 13);
  expect(flownTiles.length).toBeGreaterThan(0);
  expect(flownTiles.some(t => Math.abs(t.lat - 47.68) < 0.05 && Math.abs(t.lng - 11.56) < 0.05)).toBe(true);
});

test('selecting a second search result flies to it too, without ever leaving /map', async ({ page }) => {
  const tileUrls = trackTileRequests(page);

  await page.locator('[data-testid="search-input"]').fill('Flow');
  await page.locator('.search-result-item').filter({ hasText: 'Flowtrail Tegernsee' }).click();
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/\/map$/);

  // Second spot is deliberately far from the first: at the z13 fly-to zoom
  // a nearby spot's tiles are already loaded, so no new tile requests fire.
  tileUrls.length = 0; // isolate the second selection's own tile requests
  await page.locator('[data-testid="search-input"]').fill('Waldpfad');
  await page.locator('.search-result-item').filter({ hasText: 'Waldpfad Ingolstadt' }).click();
  await page.waitForTimeout(1500);

  await expect(page).toHaveURL(/\/map$/);
  const flownTiles = tileUrls.map(decodeTileUrl).filter((t): t is NonNullable<typeof t> => t?.z === 13);
  expect(flownTiles.length).toBeGreaterThan(0);
  expect(flownTiles.some(t => Math.abs(t.lat - 48.76) < 0.05 && Math.abs(t.lng - 11.42) < 0.05)).toBe(true);
});

// ── Marker click — the only remaining "open this spot" navigation ───────────────
// Unlike ?trail= and search, clicking a spot's own marker still does a real
// router.push to its detail page (useTrailMap.ts's renderMarkers()). Going
// back from there lands on /map?trail=id, not a bare /map — navigateToSpot()
// rewrites the current history entry (via router.replace, awaited so it
// isn't clobbered by the immediately-following router.push — see its
// comment in useTrailMap.ts) before pushing, so browser back re-enters /map
// with the spot's own ?trail= breadcrumb and flies back to it.

baseTest('clicking a trail marker navigates to its own page, and going back returns to /map?trail=id and flies there', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  // Isolate a single marker so the click target is unambiguous.
  await page.route('**/rest/v1/trails**',    (route) => route.fulfill({ json: [MOCK_TRAILS[0]] }));
  await page.route('**/rest/v1/parks**',      (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/dirt_parks**', (route) => route.fulfill({ json: [] }));

  await page.goto('/map');
  await expect(page.locator('.map-pin')).toBeVisible();

  await page.locator('.map-pin').click();

  await expect(page).toHaveURL(/\/trails\/t1$/);
  await expect(page.locator('h1')).toContainText('Flowtrail Tegernsee');

  const tileUrls = trackTileRequests(page);
  await page.goBack();

  await expect(page).toHaveURL(/\/map\?trail=t1$/);
  await expect(page.locator('[data-testid="map-container"]')).toBeVisible();
  await page.waitForTimeout(1500); // let the flyTo animation finish and its tiles fire
  const flownTiles = tileUrls.map(decodeTileUrl).filter((t): t is NonNullable<typeof t> => t?.z === 13);
  expect(flownTiles.length).toBeGreaterThan(0);
  // t1's fixture coordinates (tests/fixtures.ts)
  expect(flownTiles.some(t => Math.abs(t.lat - 47.71) < 0.05 && Math.abs(t.lng - 11.76) < 0.05)).toBe(true);
  assertNoLeaks();
});

baseTest('a spot opens from the map while the site-wide nearby and region lists are still loading', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.route(/\/(nearby|regions)\.json$/, () => { /* never answered, as on a very slow line */ });

  await page.goto('/map?trail=t1');
  await page.locator('.leaflet-marker-pane .map-pin').first().waitFor();
  await page.waitForTimeout(1500); // let the flyTo animation finish
  // t1 is centred after the flight.
  const box = (await page.locator('[data-testid="map-container"]').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 - 10);
  await expect(page).toHaveURL(/\/trails\/t1/);
  await expect(page.locator('h1')).toContainText('Flowtrail Tegernsee');
  assertNoLeaks();
});

baseTest('opening /map and tapping a pin sends exactly one perf event with plausible timings', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.route('**/rest/v1/trails**',    (route) => route.fulfill({ json: [MOCK_TRAILS[0]] }));
  await page.route('**/rest/v1/parks**',      (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/dirt_parks**', (route) => route.fulfill({ json: [] }));
  await page.addInitScript(() => {
    const calls: Array<{ name?: string; url?: string }> = [];
    (window as unknown as { __umamiCalls: typeof calls }).__umamiCalls = calls;
    (window as unknown as { umami: { track: (arg: unknown) => void } }).umami = {
      track(arg: unknown) {
        if (typeof arg === 'function') {
          const out = (arg as (p: Record<string, unknown>) => { name?: string; url?: string })({ website: 'e2e', url: window.location.href });
          calls.push({ name: out?.name, url: out?.url });
        } else if (typeof arg === 'string') {
          calls.push({ name: arg });
        }
      },
    };
  });

  await page.goto('/map');
  await expect(page.locator('.map-pin')).toBeVisible();
  await page.locator('.map-pin').click();
  await expect(page).toHaveURL(/\/trails\/t1$/);
  await expect(page.locator('h1')).toContainText('Flowtrail Tegernsee');

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    // Second hide + pagehide must not emit another perf event.
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
  });

  const calls = await page.evaluate(() => (window as unknown as { __umamiCalls: Array<{ name?: string; url?: string }> }).__umamiCalls);
  const perfCalls = calls.filter(c => c.name === 'perf');
  expect(perfCalls).toHaveLength(1);
  expect(calls.filter(c => c.name === 'engaged')).toHaveLength(0);

  const [pathname, query] = (perfCalls[0].url ?? '').split('?');
  expect(pathname).toBe('/trails/t1');
  const params = new URLSearchParams(query);
  expect(params.get('page')).toBe('map');
  expect(params.get('sw')).toBe('0');

  const pins = Number(params.get('pins'));
  expect(Number.isInteger(pins) && pins > 0 && pins < 30_000).toBe(true);
  const tap = Number(params.get('tap'));
  expect(Number.isInteger(tap) && tap >= 0 && tap < 30_000).toBe(true);
  if (params.has('lcp')) {
    const lcp = Number(params.get('lcp'));
    expect(Number.isInteger(lcp) && lcp >= 0 && lcp < 30_000).toBe(true);
  }
  assertNoLeaks();
});
