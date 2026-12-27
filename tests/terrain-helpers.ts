import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';

/** Tilt of a 3D map in degrees, read off its compass. */
export function lean(terrain: Locator): Promise<number> {
  return terrain.locator('.maplibregl-ctrl-compass .maplibregl-ctrl-icon')
    .evaluate((el) => Number(/rotateX\(([\d.]+)deg\)/.exec((el as HTMLElement).style.transform)?.[1] ?? NaN));
}

/** Waits until the opening flight is over and returns the tilt it ends with. */
export async function leanAtRest(terrain: Locator): Promise<number> {
  let now = NaN;
  await expect.poll(async () => {
    const last = now;
    now = await lean(terrain);
    return now > 0 && now === last;
  }, { intervals: [400], timeout: 30000 }).toBe(true);
  return now;
}

/** Two fingers, one above the other, 60 px up in 120 ms: quick enough for a tap, however slow the test machine is. */
export async function flickUp(page: Page, x: number, y: number) {
  const cdp = await page.context().newCDPSession(page);
  const fingers = (up: number) => [{ x, y: y - up, id: 0 }, { x: x + 40, y: y + 100 - up, id: 1 }];
  const start = Date.now() / 1000;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(0), timestamp: start });
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(i * 5), timestamp: start + i / 100 });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: start + 0.13 });
}

/** Pixels in the colour of a sunny trail (SUN_COLOR), painted by the map itself: everything lying over it is hidden. */
async function sunnyPixels(page: Page, canvas: Locator): Promise<number> {
  // Not canvas.screenshot(): that also waits for the canvas to hold still, which stalls a slow CI machine.
  const png = await page.screenshot({
    clip: (await canvas.boundingBox())!,
    style: '.maplibregl-marker, .maplibregl-control-container, .map-terrain-tools, .map-mode, .terrain-panel, .terrain-tools { visibility: hidden !important }',
  });
  return page.evaluate(async (base64) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i]! - 255) < 12 && Math.abs(data[i + 1]! - 201) < 12 && Math.abs(data[i + 2]! - 51) < 12) count++;
    }
    return count;
  }, png.toString('base64'));
}

/** Waits until the map paints sunny trails, or none; software WebGL on CI may need long for one picture. */
export async function expectSunnyTrails(page: Page, canvas: Locator, painted: boolean) {
  await expect.poll(async () => (await sunnyPixels(page, canvas)) > 10, { timeout: 40000 }).toBe(painted);
}
