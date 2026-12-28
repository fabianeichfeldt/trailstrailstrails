import { crc32, deflateSync } from 'node:zlib';
import { test as baseTest, type Page } from '@playwright/test';
import { expect, setupAllMocks } from './fixtures';

// Real-browser regression tests for clicking marker clusters on /map (2D Leaflet + 3D MapLibre).

function solidPng(size: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: size }, () => Buffer.from([r, g, b]))]);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))), chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function mock3DTiles(page: Page) {
  const cors = { 'access-control-allow-origin': '*' };
  const serve = (body: Buffer) => (route: any) => route.fulfill({ body, contentType: 'image/png', headers: cors });
  await page.route('**tiles.mapterhorn.com/**', serve(solidPng(512, [129, 244, 0])));
  await page.route('**tile.openstreetmap.org/**', serve(solidPng(256, [220, 230, 215])));
  // No vector tiles: the made-up heights are ground enough.
  await page.route('**tiles.openfreemap.org/**', (route) => route.request().url().endsWith('/planet')
    ? route.fulfill({ headers: cors, json: { tilejson: '3.0.0', tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'], maxzoom: 14, attribution: '© OpenStreetMap' } })
    : route.fulfill({ status: 200, headers: cors, body: '' }));
}

baseTest('2D: clicking a cluster of two very close spots zooms into GPX view instead of spiderfying at low zoom', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  // Two spots ~5 m apart (like live Hasenweiler) stay inside one cluster up to zoom 19 by default.
  await page.route('**/rest/v1/trails**', (route) => route.fulfill({
    json: [
      { id: 'c1', slug: 'c1', name: 'Dirtpark A', type: 'trail', latitude: 47.8324, longitude: 9.45456, approved: true },
      { id: 'c2', slug: 'c2', name: 'Dirtpark B', type: 'trail', latitude: 47.83245, longitude: 9.45456, approved: true },
    ],
  }));
  await page.route('**/rest/v1/parks**', (route) => route.fulfill({ json: [] }));
  await page.route('**/rest/v1/dirt_parks**', (route) => route.fulfill({ json: [] }));
  await page.route('**/trailradar.org/geo', (route) => route.fulfill({ json: { lat: 47.8324, lon: 9.45456 } }));
  await page.route('**/rest/v1/spot_gpx_trails**', (route) => route.fulfill({
    json: [{
      id: 'g1', spot_id: 'c1', name: 'Hasenline', difficulty: 'blue',
      gpx_points: [[47.8324, 9.45456, 500], [47.834, 9.456, 480]],
    }],
  }));

  await page.goto('/map');
  await page.waitForLoadState('networkidle');

  const cluster = page.locator('.leaflet-marker-pane .marker-cluster');
  await expect(cluster).toHaveCount(1);
  await expect(cluster).toHaveText('2');

  await cluster.click();

  // Must zoom past GPX_ZOOM_THRESHOLD (11): cluster vanishes and GPX track + individual pins appear.
  await expect(cluster).toHaveCount(0);
  await expect(page.locator('.leaflet-marker-pane .map-pin')).toHaveCount(2);
  await expect(page.locator('.leaflet-overlay-pane path.leaflet-interactive').first()).toBeVisible();
  assertNoLeaks();
});

baseTest.describe('3D on a phone viewport', () => {
  baseTest.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  baseTest('tapping a wide cluster zooms past the current cluster level so it splits instead of getting stuck', async ({ page }) => {
    baseTest.setTimeout(90000); // software WebGL
    const assertNoLeaks = await setupAllMocks(page);
    await mock3DTiles(page);
    await page.addInitScript(() => localStorage.setItem('soil-radar-intro-seen', '1'));
    // Spots within 80 px of the centre at zoom 6 (~145 px across total) form one wide cluster
    // whose cameraForBounds on a 390 px screen with 70 px padding lands below zoom 7.
    await page.route('**/rest/v1/trails**', (route) => route.fulfill({
      json: [
        { id: 'w0', slug: 'w0', name: 'Centre', type: 'trail', latitude: 48.2, longitude: 9.0, approved: true },
        { id: 'w1', slug: 'w1', name: 'West',   type: 'trail', latitude: 48.2, longitude: 7.4, approved: true },
        { id: 'w2', slug: 'w2', name: 'East',   type: 'trail', latitude: 48.2, longitude: 10.6, approved: true },
        { id: 'w3', slug: 'w3', name: 'North',  type: 'trail', latitude: 49.2, longitude: 9.0, approved: true },
        { id: 'w4', slug: 'w4', name: 'South',  type: 'trail', latitude: 47.2, longitude: 9.0, approved: true },
      ],
    }));
    await page.route('**/rest/v1/parks**', (route) => route.fulfill({ json: [] }));
    await page.route('**/rest/v1/dirt_parks**', (route) => route.fulfill({ json: [] }));
    await page.route('**/trailradar.org/geo', (route) => route.fulfill({ json: { lat: 0, lon: 0 } }));

    await page.goto('/map');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('map-3d').click();

    const terrain = page.getByTestId('map-terrain');
    const cluster = terrain.getByRole('button', { name: '5 Spots, vergrößern' });
    await expect(cluster).toBeVisible({ timeout: 25000 });

    const zoom = () => page.evaluate(() =>
      (window as unknown as { useNuxtApp: () => { $pinia: { state: { value: any } } } }).useNuxtApp().$pinia.state.value.map.terrainCamera.zoom as number);

    await cluster.tap();
    // Must cross into zoom bucket >= 7 so the 5-spot cluster breaks up (not stuck at ~6.78).
    await expect.poll(zoom, { timeout: 10000 }).toBeGreaterThanOrEqual(7);
    await expect(cluster).toHaveCount(0);
    assertNoLeaks();
  });
});
