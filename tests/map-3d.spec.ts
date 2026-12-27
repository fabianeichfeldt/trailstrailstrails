import { crc32, deflateSync } from 'node:zlib';
import { test as baseTest, type Page } from '@playwright/test';
import { expect, setupAllMocks } from './fixtures';

// The whole /map in 3D with the real MapLibre + WebGL, which vitest cannot run. Every tile is made up here.
const TRAIL = {
  id: 'gt1', spot_id: 't1', name: 'Talabfahrt', difficulty: 'blue', direction: 'one-way-down',
  distance_km: 0.8, elevation_gain: 0, elevation_loss: 200,
  gpx_points: [[47.716, 11.768, 900], [47.718, 11.770, 850], [47.720, 11.772, 780], [47.722, 11.774, 700]],
};

/** A one-colour PNG; as terrain (terrarium encoding) it is a plain at one height. */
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

async function mockTiles(page: Page) {
  const cors = { 'access-control-allow-origin': '*' };
  const serve = (body: Buffer) => (route: any) => route.fulfill({ body, contentType: 'image/png', headers: cors });
  await page.route('**tiles.mapterhorn.com/**', serve(solidPng(512, [129, 244, 0]))); // 500 m
  await page.route('**tile.openstreetmap.org/**', serve(solidPng(256, [220, 230, 215])));
  await page.route('**geoservices.bayern.de/**', serve(solidPng(256, [60, 90, 60])));
}

baseTest('the whole map opens in 3D, a spot opens from it, and back returns to 3D and 2D', async ({ page }) => {
  baseTest.setTimeout(90000); // software WebGL
  const assertNoLeaks = await setupAllMocks(page);
  await mockTiles(page);
  let photoRequests = 0;
  page.on('request', (r) => { if (r.url().includes('geoservices.bayern.de')) photoRequests++; });
  await page.route('**/rest/v1/spot_gpx_trails**', (route) => route.fulfill({ json: [TRAIL] }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/map');
  await page.waitForLoadState('networkidle');

  await page.getByTestId('map-3d').click();
  const terrain = page.getByTestId('map-terrain');
  await expect(terrain.locator('canvas')).toBeVisible();
  await expect(terrain).toContainText('OpenStreetMap');
  await expect(page.getByTestId('map-container')).toBeHidden();
  await expect(terrain.getByRole('button', { name: /Spots, vergrößern/ }).first()).toBeVisible();

  // Search flies the 3D map; the tracks appear, on the normal map.
  await page.locator('.search_input').fill('Tegernsee');
  await page.locator('.search-result-item', { hasText: 'Flowtrail Tegernsee' }).click();
  const name = terrain.locator('.terrain-name', { hasText: 'Talabfahrt' });
  await expect(name).toBeVisible();
  await expect(name).not.toHaveClass(/is-hidden/);
  const photos = page.getByTestId('map-terrain-photos');
  await expect(photos).toHaveAttribute('aria-pressed', 'false');
  await expect(terrain).not.toContainText('Bayerische Vermessungsverwaltung');
  expect(photoRequests).toBe(0);
  await photos.click();
  await expect(terrain).toContainText('Bayerische Vermessungsverwaltung');
  await expect.poll(() => photoRequests).toBeGreaterThan(0);
  await photos.click();
  await expect(terrain).not.toContainText('Bayerische Vermessungsverwaltung');
  await expect(page.getByTestId('map-terrain-offline')).toHaveCount(0);

  await name.click();
  await expect(page).toHaveURL(/\/trails\/t1/);
  await page.goBack();
  await expect(page).toHaveURL(/\/map\?trail=t1/);
  const pin = terrain.getByRole('button', { name: 'Flowtrail Tegernsee', exact: true });
  await expect(pin).toBeVisible();
  await pin.click();
  await expect(page).toHaveURL(/\/trails\/t1/);
  await page.goBack();
  await expect(pin).toBeVisible();

  await page.getByTestId('map-3d').click();
  await expect(terrain).toHaveCount(0);
  // The same place: zoomed in on the spot, tracks drawn.
  await expect(page.locator('.leaflet-overlay-pane path').first()).toBeVisible();
  assertNoLeaks();
});

baseTest('sun mode lights the trails on the whole map, and asks to zoom in from afar', async ({ page }) => {
  baseTest.setTimeout(90000); // software WebGL
  const assertNoLeaks = await setupAllMocks(page);
  await mockTiles(page);
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && m.text().includes('3D map')) errors.push(m.text()); });
  await page.route('**/rest/v1/spot_gpx_trails**', (route) => route.fulfill({ json: [TRAIL] }));
  await page.clock.setFixedTime(new Date('2026-06-21T10:00:00Z'));
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/map');
  await page.waitForLoadState('networkidle');
  await page.getByTestId('map-3d').click();

  const terrain = page.getByTestId('map-terrain');
  const toggle = terrain.getByTestId('sun-toggle');
  await toggle.click();
  await expect(terrain.getByTestId('sun-far')).toBeVisible();

  await page.locator('.search_input').fill('Tegernsee');
  await page.locator('.search-result-item', { hasText: 'Flowtrail Tegernsee' }).click();
  await expect(terrain.getByTestId('sun-far')).toHaveCount(0);
  await expect(terrain.getByTestId('sun-time')).toHaveText('12:00');
  // Flat ground at noon: the whole trail is in the sun.
  const name = terrain.locator('.terrain-name', { hasText: 'Talabfahrt' });
  await expect(name).toContainText('100 % Sonne', { timeout: 20000 });

  await toggle.click();
  await expect(name).not.toContainText('Sonne');
  expect(errors).toEqual([]);
  assertNoLeaks();
});

baseTest('without WebGL the 3D map says so and leads back to 2D', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type.startsWith('webgl') ? null : (real as any).call(this, type, ...rest);
    } as typeof real;
  });
  await page.goto('/map');
  await page.waitForLoadState('networkidle');
  await page.getByTestId('map-3d').click();
  await expect(page.getByTestId('map-terrain-error')).toContainText('konnte nicht geladen werden');
  await page.getByTestId('map-terrain-back').click();
  await expect(page.getByTestId('map-container')).toBeVisible();
  assertNoLeaks();
});

baseTest('offline ground keeps the spots and offers the way back to 2D', async ({ page }) => {
  baseTest.setTimeout(60000);
  const assertNoLeaks = await setupAllMocks(page); // its tile mocks abort
  await page.goto('/map');
  await page.waitForLoadState('networkidle');
  await page.getByTestId('map-3d').click();
  const notice = page.getByTestId('map-terrain-offline');
  await expect(notice).toBeVisible();
  await expect(page.getByTestId('map-terrain').getByRole('button', { name: /Spots, vergrößern/ }).first()).toBeVisible();
  await notice.getByRole('button').click();
  await expect(page.getByTestId('map-terrain')).toHaveCount(0);
  assertNoLeaks();
});

baseTest('a location lookup that never answers holds up neither the 2D nor the 3D map', async ({ page }) => {
  baseTest.setTimeout(60000); // software WebGL
  await setupAllMocks(page);
  await mockTiles(page);
  await page.route('**/trailradar.org/geo', () => {});
  await page.goto('/map');
  await expect(page.locator('.leaflet-tile-loaded').first()).toBeVisible();

  await page.getByTestId('map-3d').click();
  await expect(page.getByTestId('map-terrain').locator('.terrain-marker').first()).toBeVisible({ timeout: 20000 });
});

baseTest.describe('on a touch screen', () => {
  baseTest.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 740 } });

  baseTest('two fingers up tilt the map, however they lie, and the hint for it goes away', async ({ page }) => {
    baseTest.setTimeout(90000); // software WebGL
    const assertNoLeaks = await setupAllMocks(page);
    await mockTiles(page);
    await page.goto('/map');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('map-3d').click();
    const terrain = page.getByTestId('map-terrain');
    await expect(terrain.getByTestId('tilt-hint')).toBeVisible();

    // The compass leans with the map; wait until the opening tilt is over.
    const compass = terrain.locator('.maplibregl-ctrl-compass .maplibregl-ctrl-icon');
    const lean = () => compass.evaluate((el) => Number(/rotateX\(([\d.]+)deg\)/.exec((el as HTMLElement).style.transform)?.[1] ?? NaN));
    let before = NaN;
    await expect.poll(async () => {
      const last = before;
      before = await lean();
      return before > 0 && before === last;
    }, { intervals: [400], timeout: 30000 }).toBe(true);

    const cdp = await page.context().newCDPSession(page);
    const fingers = (up: number) => [{ x: 150, y: 380 - up, id: 0 }, { x: 200, y: 540 - up, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(0) });
    for (let up = 5; up <= 60; up += 5) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(up) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await expect.poll(lean).toBeGreaterThan(before + 10);
    await expect(terrain.getByTestId('tilt-hint')).toHaveCount(0);
    assertNoLeaks();
  });
});
