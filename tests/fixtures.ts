import { test as base, expect as playwrightExpect, Page } from '@playwright/test';

// slug === id in the fixtures so tests can keep navigating to /trails/t1 and
// have it resolve straight through getTrailBySlug().
export const MOCK_TRAILS = [
  { id: 't1', slug: 't1', name: 'Flowtrail Tegernsee', type: 'trail', latitude: 47.71, longitude: 11.76, approved: true, creator: '', url: '', instagram: '', spotcheck: '', created_at: '2024-01-01' },
  { id: 't2', slug: 't2', name: 'Waldpfad Ingolstadt',  type: 'trail', latitude: 48.76, longitude: 11.42, approved: true, creator: '', url: '', instagram: '', spotcheck: '', created_at: '2024-01-02' },
  { id: 't3', slug: 't3', name: 'Schotterpiste',         type: 'trail', latitude: 48.10, longitude: 11.60, approved: false, creator: '', url: '', instagram: '', spotcheck: '', created_at: '2024-01-03' },
];

export const MOCK_BIKEPARKS = [
  { id: 'b1', slug: 'b1', name: 'Bikepark Lenggries', type: 'bikepark', latitude: 47.68, longitude: 11.56, approved: true, creator: '', url: '', instagram: '', spotcheck: '', created_at: '2024-01-01' },
];

export const MOCK_DIRTPARKS = [
  { id: 'd1', slug: 'd1', name: 'Pumptrack München', type: 'dirtpark', latitude: 48.14, longitude: 11.57, approved: true, creator: '', url: '', instagram: '', spotcheck: '', created_at: '2024-01-01', pumptrack: true, dirtpark: false },
];

/** Fake authenticated user returned by all auth mocks in logged-in state. */
export const MOCK_USER = {
  id: 'mock-user-id',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'test@example.com',
  email_confirmed_at: '2024-01-01T00:00:00.000000Z',
  confirmed_at: '2024-01-01T00:00:00.000000Z',
  last_sign_in_at: '2024-01-01T00:00:00.000000Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { name: 'TestRider', avatar_url: '' },
  identities: [],
  created_at: '2024-01-01T00:00:00.000000Z',
  updated_at: '2024-01-01T00:00:00.000000Z',
};

/**
 * Supabase JS v2 token endpoint response format.
 * Returned by POST /auth/v1/token on successful sign-in or token refresh.
 */
export const MOCK_SESSION = {
  access_token: 'mock-access-token',
  refresh_token: 'mock-refresh-token',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  token_type: 'bearer',
  user: MOCK_USER,
};

/**
 * Simulates a Google OAuth user where sub (Google numeric subject) differs from
 * id (Supabase UUID). The DB stores user.id — using user.sub would miss the row.
 */
export const MOCK_GOOGLE_USER = {
  ...MOCK_USER,
  id: 'supabase-uuid-google-user',
  sub: '10293847561234567890',
  app_metadata: { provider: 'google', providers: ['google'] },
  user_metadata: { name: 'GoogleRider', avatar_url: '' },
};

export const MOCK_GOOGLE_SESSION = {
  ...MOCK_SESSION,
  user: MOCK_GOOGLE_USER,
};

const TRAIL_DETAILS_MOCK = {
  data: { id: 'mock', rules: [], description: '', last_update: '2024-01-01', opening_hours: '', trail_description: '', photos: [], videos: [], likes: [] },
};

/**
 * Response of the `trail-condition` edge function for the Trail-Zustand card:
 * the finished view-model (two past days, today, three ahead), generated at run
 * time so "today" in the strip matches the browser's today. The model and
 * Open-Meteo live behind that function, so the browser never sees weather data.
 *
 * Mild and dry with 4mm two days ago, so the card renders its "Hero Dirt" state
 * and no test has to care about it unless it wants to.
 */
function mockTrailCondition() {
  const names = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const strip = [-2, -1, 0, 1, 2, 3].map((offset) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + offset);
    return {
      date: d.toISOString().slice(0, 10),
      weekday: names[d.getUTCDay()],
      icon: '⛅',
      precipitationMm: offset === -2 ? 4 : 0,
      isToday: offset === 0,
      isForecast: offset > 0,
    };
  });
  return {
    verdict: {
      level: 'prime',
      headline: 'Hero Dirt',
      detail: 'Bester Zustand. Seit 48 Stunden kein Regen, Boden weitgehend abgetrocknet.',
      rain10dMm: 4,
    },
    rainRule: { raining: false, hoursSinceRain: 48 },
    current: { temperature: 12, apparentTemperature: 10, icon: '⛅', windKmh: 13 },
    strip,
    fetchedAt: new Date().toISOString(),
  };
}

const MOCK_ACTIVITY = [
  { type: 'spot', trailId: 't3', name: 'Schotterpiste',       created_at: '2024-01-03' },
  { type: 'spot', trailId: 't2', name: 'Waldpfad Ingolstadt', created_at: '2024-01-02' },
  { type: 'spot', trailId: 't1', name: 'Flowtrail Tegernsee', created_at: '2024-01-01' },
];

/**
 * Step 1 — Safety net.
 *
 * Registered FIRST so it has the LOWEST priority.
 * Playwright matches routes in reverse-registration order, so any specific mock
 * added after this (via setupApiMocks) will override it for that URL.
 *
 * Any external HTTP/HTTPS request that falls through to this handler was NOT
 * covered by a specific mock — it would have hit production. We block it and
 * collect the URL so the test can fail with a clear message.
 *
 * Returns `assertNoLeaks()` — call this after the test body to fail loudly
 * if anything slipped through.
 */
export async function applySafetyNet(page: Page): Promise<() => void> {
  const blocked: string[] = [];

  await page.route(
    (url) =>
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hostname !== 'localhost' &&
      url.hostname !== '127.0.0.1',
    (route) => {
      blocked.push(`${route.request().method()} ${route.request().url()}`);
      route.abort('failed');
    },
  );

  return () => {
    if (blocked.length > 0) {
      throw new Error(
        `[SAFETY] ${blocked.length} unmocked external request(s) would have reached production.\n` +
        `Add a mock in setupApiMocks() for each of these:\n` +
        blocked.map((u) => `  • ${u}`).join('\n'),
      );
    }
  };
}

/**
 * Step 2 — Specific mocks.
 *
 * Registered AFTER the safety net, so these take precedence over it.
 * Every known external URL the app contacts must be listed here.
 */
export async function setupApiMocks(page: Page) {
  // Nuxt server API routes
  await page.route('**/api/activity',              (route) => route.fulfill({ json: MOCK_ACTIVITY }));
  // Supabase REST API
  await page.route('**/rest/v1/trails**',          (route) => route.fulfill({ json: MOCK_TRAILS }));
  await page.route('**/rest/v1/parks**',            (route) => route.fulfill({ json: MOCK_BIKEPARKS }));
  await page.route('**/rest/v1/dirt_parks**',       (route) => route.fulfill({ json: MOCK_DIRTPARKS }));
  // Empty → getTrailBySlug falls back to probing the three tables above.
  await page.route('**/rest/v1/spot_slugs**',       (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/trail_photos**',     (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/spot_comments**',    (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/trail_favorites**',  (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/spot_gpx_trails**',  (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/spot_gpx_tours**',   (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/parking**',          (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/trailcrew_spots**',  (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/invitation_codes**', (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/bike_park_details**', (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/dirt_park_details**', (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/trail_details**',    (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/subscriptions**',    (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/subscription_plans**', (route) => route.fulfill({ json: [] }));
  // Supabase RPC calls (e.g. get_my_role). Return null — auth store defaults to 'user'.
  await page.route('**/rest/v1/rpc/**',             (route) => route.fulfill({ json: null }));
  // Supabase Edge Functions (trail details, visit counter, etc.)
  await page.route('**/functions/v1/**',            (route) => route.fulfill({ json: TRAIL_DETAILS_MOCK }));
  // Supabase Auth — catch-all: no session by default
  await page.route('**/auth/v1/**',                 (route) => route.fulfill({ json: { data: { session: null, user: null }, error: null } }));
  // IP geolocation
  await page.route('**/trailradar.org/geo',         (route) => route.fulfill({ json: { lat: 48.1, lon: 11.5 } }));
  // Nominatim — empty by default so tests only see trail results, not place suggestions
  await page.route('**/nominatim.openstreetmap.org/**', (route) => route.fulfill({ json: [] }));
  // Trail-Zustand card on /trails/[slug]: the edge function answers with the finished view-model
  // (registered after the catch-all above, so it wins)
  await page.route('**/functions/v1/trail-condition', (route) => route.fulfill({ json: mockTrailCondition() }));
  // OSM map tiles — abort; not needed for logic tests
  await page.route('**tile.openstreetmap.org/**',   (route) => route.abort());
  await page.route('**tile.tracestrack.com/**',   (route) => route.abort());
  // 3D spot view: terrain and aerial photos
  await page.route('**tiles.mapterhorn.com/**',     (route) => route.abort());
  await page.route('**tiles.openfreemap.org/**',    (route) => route.abort());
  await page.route('**geoservices.bayern.de/**',    (route) => route.abort());
  await page.route('**owsproxy.lgl-bw.de/**',       (route) => route.abort());
  await page.route('**geoproxy.geoportal-th.de/**', (route) => route.abort());
  // Leaflet default marker icon fetched from unpkg CDN
  await page.route('**unpkg.com/**',                (route) => route.abort());
  await page.route('**opentopodata.org/**',          (route) => route.abort());
}

/**
 * Convenience: safety net + specific mocks in one call.
 * Used by baseTest tests that navigate to a custom URL on first load.
 * Returns assertNoLeaks() for the caller to invoke after the test body.
 */
export async function setupAllMocks(page: Page): Promise<() => void> {
  const assertNoLeaks = await applySafetyNet(page); // lowest priority — must come first
  await setupApiMocks(page);                         // higher priority — overrides safety net
  // The one-time Boden-Radar callout would pop over the map mid-test; soil-radar-intro.spec.ts opts back in.
  await page.addInitScript(() => { try { localStorage.setItem('soil-radar-intro-seen', '1') } catch { /* about:blank */ } });
  return assertNoLeaks;
}

/**
 * Sign in via the AuthModal embedded on the /profile page: the modal opens from the
 * "Anmelden" button on the not-logged-in banner, and after sign-in the Vue reactive
 * state updates — no page reload. Auth state therefore lives in memory, so a test
 * that needs a signed-in user on another page must navigate client-side afterwards
 * (see `navigateClientSide`), not with `page.goto`.
 *
 * Must be called AFTER `setupAllMocks(page)` and AFTER `page.goto('/profile')`. Mock
 * anything the sign-in triggers (e.g. the entitlement RPC) BEFORE calling it.
 */
export async function signInOnProfilePage(page: Page) {
  await page.route('**/auth/v1/token**', (route) => route.fulfill({ json: MOCK_SESSION }));
  await page.route('**/auth/v1/user**',  (route) => route.fulfill({ json: MOCK_USER }));

  await page.locator('.not-logged-in button').click();  // "Anmelden" button
  await page.locator('.auth-card input[autocomplete="email"]').fill('test@example.com');
  await page.locator('.auth-card input[autocomplete="current-password"]').fill('password123');
  await page.locator('.auth-card button[type="submit"]').click();
  // Wait for modal to close — sign-in success
  await playwrightExpect(page.locator('.auth-card')).not.toBeVisible({ timeout: 6000 });
  // Wait for profile content to appear reactively
  await playwrightExpect(page.locator('.profile-layout')).toBeVisible({ timeout: 6000 });
}

/** SPA navigation through the Nuxt router, keeping in-memory state (e.g. a signed-in user). */
export async function navigateClientSide(page: Page, path: string) {
  // Don't return push()'s promise from evaluate: on a cold CI dev server Chromium can GC it unsettled
  // ("Resulting promise was garbage collected"); wait for the route on the Playwright side instead.
  await page.evaluate((to) => { void (window as unknown as { useNuxtApp: () => { $router: { push: (p: string) => Promise<void> } } }).useNuxtApp().$router.push(to); }, path);
  await page.waitForURL((url) => url.pathname === path.split('?')[0]);
}

/** Fixture: safety net + mocks + navigated to /map + networkidle. */
export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const assertNoLeaks = await setupAllMocks(page);
    await page.goto('/map');
    await page.waitForLoadState('networkidle');
    await use(page);
    assertNoLeaks(); // fails the test if any external URL slipped through
  },
});

export { expect } from '@playwright/test';
