import { test as baseTest } from '@playwright/test';
import { expect, setupAllMocks } from './fixtures';

// Zoomed-in GPX view on /map: spots with GPX tracks must keep their own pin
// (it marks the spot centre), not only spots without tracks.

const GPX_TRAIL = {
  spot_id: 't1', name: 'Talabfahrt', difficulty: 'blue',
  gpx_points: [
    [47.710, 11.760, 900],
    [47.712, 11.762, 850],
    [47.714, 11.764, 780],
  ],
};

baseTest('a spot with GPX tracks keeps its pin next to the tracks in the GPX view', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  await page.route('**/rest/v1/spot_gpx_trails**', (route) => route.fulfill({ json: [GPX_TRAIL] }));

  // ?trail= flies to the spot at a zoom past GPX_ZOOM_THRESHOLD.
  await page.goto('/map?trail=t1');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500); // let the flyTo finish and the GPX view render

  await expect(page.locator('.leaflet-overlay-pane path').first()).toBeVisible();
  // t1 (with GPX) and b1 (without) keep their pins; the other spots are further than TRACK_MARGIN_KM away.
  await expect(page.locator('.leaflet-marker-pane .map-pin')).toHaveCount(2);

  assertNoLeaks();
});

baseTest('zooming in loads tracks and parking for the spots nearby only, and more after panning', async ({ page }) => {
  const assertNoLeaks = await setupAllMocks(page);
  const asked: string[] = [];
  page.on('request', (r) => {
    const ids = new URL(r.url()).searchParams.get('spot_id');
    if (r.method() === 'GET' && ids && /\/(spot_gpx_trails|spot_gpx_tours|parking)$/.test(new URL(r.url()).pathname)) asked.push(ids);
  });

  await page.goto('/map?trail=t1');
  await expect.poll(() => asked.filter(ids => ids.includes('t1')).length).toBe(3);
  expect(asked.every(ids => !ids.includes('t2') && !ids.includes('d1'))).toBe(true);

  // Spots further away are not lost: they follow as soon as the map gets there.
  await page.locator('[data-testid="search-input"]').fill('Waldpfad');
  await page.locator('[data-testid="search-results"]').getByText('Waldpfad Ingolstadt').click();
  await expect.poll(() => asked.filter(ids => ids.includes('t2')).length).toBe(3);

  assertNoLeaks();
});
