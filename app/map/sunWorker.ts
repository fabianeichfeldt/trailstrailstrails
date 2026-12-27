// Web Worker entry: fetches and decodes the terrarium tiles and keeps the heavy work off the page.
import { HEIGHT_TILES, readPixels } from './heightTile'
import { loadSunEngine } from './sunEngine'
import type { SunMessage, SunReply } from './sunClient'

const scope = self as unknown as { onmessage: ((e: MessageEvent<SunMessage>) => void) | null; postMessage(m: SunReply, transfer?: Transferable[]): void }

/** Then the page offers to try again instead of waiting for ever. */
const TIMEOUT_MS = 20_000

async function loadTile(z: number, x: number, y: number): Promise<Uint8ClampedArray> {
  const url = HEIGHT_TILES.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`height tile ${res.status}`)
  // Colour management would change the pixel values, and the pixels are the heights.
  const image = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  try {
    return await readPixels(image)
  }
  finally {
    image.close()
  }
}

let engine: ReturnType<typeof loadSunEngine>

scope.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      engine = loadSunEngine(data.job, loadTile)
      await engine
    }
    else {
      const frame = (await engine).compute(data.utcMs)
      scope.postMessage({ type: 'frame', seq: data.seq, frame }, [frame.rgba.buffer])
    }
  }
  catch (err) {
    console.error('sun calculation failed', err)
    scope.postMessage({ type: 'error' })
  }
}
