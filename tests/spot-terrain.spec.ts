import { test as baseTest } from '@playwright/test';
import { expect, setupAllMocks } from './fixtures';

// Real MapLibre + WebGL, which vitest cannot run. Tiles are blocked; the map, flight and history are real.
const TRAIL = {
  id: 'gt1', spot_id: 't1', name: 'Talabfahrt', difficulty: 'blue', direction: 'one-way-down',
  distance_km: 0.8, elevation_gain: 0, elevation_loss: 200,
  gpx_points: [[47.710, 11.760, 900], [47.712, 11.762, 850], [47.714, 11.764, 780], [47.716, 11.766, 700]],
};

baseTest('3D view opens, flies a trail and closes with the back button', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.route('**/rest/v1/spot_gpx_trails**', (route) => route.fulfill({ json: [TRAIL] }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/trails/t1');

  await page.getByTestId('terrain-open').click();
  const dialog = page.getByRole('dialog', { name: 'Flowtrail Tegernsee in 3D' });
  await expect(dialog.locator('canvas')).toBeVisible();
  await expect(dialog).toContainText('Bayerische Vermessungsverwaltung');

  await dialog.getByRole('button', { name: 'Talabfahrt' }).click();
  await dialog.getByRole('button', { name: 'Abfahrt starten' }).click();
  await expect(dialog.getByTestId('terrain-stats')).not.toContainText('0,00 /');

  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/trails\/t1/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Flowtrail Tegernsee');

  await page.getByTestId('terrain-open').click();
  await page.getByTestId('terrain-close').click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/trails\/t1/);
  assertNoLeaks();
});
