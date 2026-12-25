// Web Worker entry: fetches and decodes the terrarium tiles and keeps the heavy work off the page.
import { loadSunEngine, type LoadedTile } from './sunEngine'
import type { SunMessage, SunReply } from './sunClient'

const scope = self as unknown as { onmessage: ((e: MessageEvent<SunMessage>) => void) | null; postMessage(m: SunReply, transfer?: Transferable[]): void }

async function loadTile(z: number, x: number, y: number): Promise<LoadedTile> {
  const res = await fetch(`https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`)
  if (!res.ok) throw new Error(`height tile ${res.status}`)
  const blob = await res.blob()
  // Colour management would change the pixel values, and the pixels are the heights.
  const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(image, 0, 0)
  image.close()
  return { rgba: ctx.getImageData(0, 0, 512, 512).data, bytes: blob.size }
}

let engine: ReturnType<typeof loadSunEngine>

scope.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      engine = loadSunEngine(data.job, loadTile)
      scope.postMessage({ type: 'loaded', stats: (await engine).stats })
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
