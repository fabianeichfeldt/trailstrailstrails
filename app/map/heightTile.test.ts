import { afterEach, describe, expect, it, vi } from 'vitest'

// Pixels of the fake image: a height, red first.
const PIXEL = [129, 244, 7, 255]
const image = { width: 1, height: 1 } as ImageBitmap

/** `noise` is what a browser adds to canvas reads against fingerprinting. */
function stubCanvas(noise: number) {
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() {
      let data = new Uint8ClampedArray(this.width * this.height * 4)
      return {
        drawImage: () => { data = Uint8ClampedArray.from(PIXEL) },
        putImageData: (d: { data: Uint8ClampedArray }) => { data = d.data.slice() },
        getImageData: () => ({ data: data.map((v, i) => (i % 4 === 3 ? v : v + noise)) }),
      }
    }
  })
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number) {} })
}
const stubFrame = (format: string, bytes: number[]) => vi.stubGlobal('VideoFrame', class {
  format = format
  allocationSize() { return bytes.length }
  async copyTo(out: Uint8Array) { out.set(bytes) }
  close() {}
})
async function read() {
  vi.resetModules()
  return [...await (await import('./heightTile')).readPixels(image)]
}
afterEach(() => vi.unstubAllGlobals())

describe('height tile pixels', () => {
  it('reads them from a canvas', async () => {
    stubCanvas(0)
    expect(await read()).toEqual(PIXEL)
  })

  it.each([['RGBA', PIXEL], ['BGRX', [7, 244, 129, 255]]])('goes round a canvas that adds noise (%s frame)', async (format, bytes) => {
    stubCanvas(1)
    stubFrame(format, bytes)
    expect(await read()).toEqual(PIXEL)
  })

  it('fails instead of returning wrong heights when there is no exact way', async () => {
    stubCanvas(1)
    await expect(read()).rejects.toThrow('exact')
    stubFrame('I420', PIXEL)
    await expect(read()).rejects.toThrow('exact')
  })
})
