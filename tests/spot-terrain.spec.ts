import { test as baseTest } from '@playwright/test';
import { expect, setupAllMocks } from './fixtures';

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

  await page.getByTestId('map-2d').click();
  await expect(terrain).toHaveCount(0);
  await expect(page.getByTestId('spot-minimap')).toBeVisible();
  assertNoLeaks();
});
