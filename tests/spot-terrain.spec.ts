import { test as baseTest } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { expect, setupAllMocks } from './fixtures';
import { flickUp, lean, leanAtRest, sunnyPixels } from './terrain-helpers';

// Real MapLibre + WebGL, which vitest cannot run. Tiles are blocked; the map, flight and history are real.
const TRAIL = {
  id: 'gt1', spot_id: 't1', name: 'Talabfahrt', difficulty: 'blue', direction: 'one-way-down',
  distance_km: 0.8, elevation_gain: 0, elevation_loss: 200,
  gpx_points: [[47.710, 11.760, 900], [47.712, 11.762, 850], [47.714, 11.764, 780], [47.716, 11.766, 700]],
};

baseTest('3D map opens in place, turns, flies a trail and goes fullscreen and back', async ({ page }) => {
  baseTest.setTimeout(60000); // software WebGL takes 12-24 s even on a fast machine
  const assertNoLeaks = await setupAllMocks(page);
  await page.route('**/rest/v1/spot_gpx_trails**', (route) => route.fulfill({ json: [TRAIL] }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/trails/t1');

  await page.getByTestId('map-3d').click();
  const terrain = page.getByTestId('terrain');
  const canvas = terrain.locator('canvas');
  await expect(canvas).toBeVisible();
  await expect(terrain).toContainText('Bayerische Vermessungsverwaltung');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The name on the trail selects it; the page's list follows.
  const label = terrain.locator('.terrain-label', { hasText: 'Talabfahrt' });
  await label.scrollIntoViewIfNeeded();
  const top = (await terrain.boundingBox())!.y;
  await label.click();
  await expect(page.locator('.spot-item[data-id="gt1"]')).toHaveClass(/active/);
  expect(Math.abs((await terrain.boundingBox())!.y - top)).toBeLessThan(5);

  // A sideways trackpad swipe turns the map.
  const compass = terrain.locator('.maplibregl-ctrl-compass .maplibregl-ctrl-icon');
  await expect(terrain.getByTestId('terrain-play')).toBeVisible();
  // At rest first, so only the swipe can change it.
  let before: string | null = null;
  await expect.poll(async () => {
    const last = before;
    before = await compass.getAttribute('style');
    return before !== null && before === last;
  }, { intervals: [300] }).toBe(true);
  await canvas.hover({ position: { x: 150, y: 200 } });
  await page.mouse.wheel(200, 0);
  await expect.poll(() => compass.getAttribute('style')).not.toBe(before);

  await terrain.getByTestId('terrain-play').click();
  await expect(terrain.getByTestId('terrain-position')).not.toContainText('0,0 /');

  await terrain.getByTestId('terrain-full').click();
  const dialog = page.getByRole('dialog', { name: 'Flowtrail Tegernsee in 3D' });
  await expect(dialog.locator('canvas')).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(canvas).toBeVisible();
  await expect(page).toHaveURL(/\/trails\/t1/);

  await page.getByTestId('map-3d').click();
  await expect(terrain).toHaveCount(0);
  await expect(page.getByTestId('spot-minimap')).toBeVisible();
  assertNoLeaks();
});

/** A flat terrarium tile at 500 m. */
function flatTile() {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    let crc = ~0;
    for (const byte of body) {
      crc ^= byte;
      for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(~crc >>> 0, data.length + 8);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(512, 0);
  header.writeUInt32BE(512, 4);
  header.set([8, 2], 8); // 8 bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 512 }, () => [129, 244, 0]).flat())]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array<Buffer>(512).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

baseTest('sun mode computes in its worker, shows the share and switches off again', async ({ page }) => {
  baseTest.setTimeout(60000);
  const assertNoLeaks = await setupAllMocks(page);
  await page.route('**/rest/v1/spot_gpx_trails**', (route) => route.fulfill({ json: [TRAIL] }));
  const tile = flatTile();
  await page.route('**tiles.mapterhorn.com/**', (route) => route.fulfill({
    body: tile, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' },
  }));
  await page.clock.setFixedTime(new Date('2026-06-21T10:00:00Z'));
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/trails/t1');

  await page.getByTestId('map-3d').click();
  const terrain = page.getByTestId('terrain');
  const toggle = terrain.getByTestId('sun-toggle');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(terrain.getByTestId('sun-time')).toHaveText('12:00');
  // Flat ground at noon: the whole trail is in the sun.
  await expect(terrain.locator('.terrain-label', { hasText: 'Talabfahrt' })).toContainText('100 % Sonne');
  const canvas = terrain.locator('canvas');
  await expect.poll(() => sunnyPixels(page, canvas)).toBeGreaterThan(10);

  await terrain.getByTestId('sun-slider').fill('1200');
  await expect(terrain.getByTestId('sun-time')).not.toHaveText('12:00');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(terrain.locator('.terrain-share')).toHaveCount(0);
  await expect.poll(() => sunnyPixels(page, canvas)).toBe(0);
  assertNoLeaks();
});

baseTest('sun mode says so when the height tiles cannot be loaded', async ({ page }) => {
  baseTest.setTimeout(60000);
  await setupAllMocks(page); // its tile mocks abort
  await page.route('**/rest/v1/spot_gpx_trails**', (route) => route.fulfill({ json: [TRAIL] }));
  await page.goto('/trails/t1');
  await page.getByTestId('map-3d').click();
  await page.getByTestId('sun-toggle').click();
  await expect(page.getByTestId('sun-error')).toBeVisible();
  await expect(page.getByTestId('sun-retry')).toBeVisible();
});

baseTest.describe('on a touch screen', () => {
  baseTest.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  baseTest('two fingers tilt the map in fullscreen, but not inline', async ({ page }) => {
    baseTest.setTimeout(90000); // software WebGL
    await setupAllMocks(page);
    await page.route('**/rest/v1/spot_gpx_trails**', (route) => route.fulfill({ json: [TRAIL] }));
    await page.goto('/trails/t1');
    await page.getByTestId('map-3d').click();
    const terrain = page.getByTestId('terrain');
    const canvas = terrain.locator('canvas');
    await canvas.scrollIntoViewIfNeeded();
    const inline = await leanAtRest(terrain);
    const box = (await canvas.boundingBox())!;
    await flickUp(page, box.x + 150, box.y + 110);
    await page.waitForTimeout(800);
    expect(await lean(terrain)).toBeCloseTo(inline, 0);

    await terrain.getByTestId('terrain-full').click();
    const full = page.getByRole('dialog', { name: 'Flowtrail Tegernsee in 3D' });
    await expect(full.getByTestId('tilt-hint')).toBeVisible();
    const before = await leanAtRest(full);
    await flickUp(page, 150, 330);
    await expect.poll(() => lean(full)).toBeGreaterThan(before + 5);
    await expect(full.getByTestId('tilt-hint')).toHaveCount(0);
  });
});
