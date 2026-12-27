// Height tiles: where they come from, and their exact pixels (the pixels are the heights).
export const HEIGHT_TILES = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'

const context = (width: number, height: number) =>
  new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!

let exact: boolean | undefined
/** Some browsers change canvas pixels slightly against fingerprinting: harmless in a photo, up to 256 m in a height. */
function canvasIsExact(): boolean {
  if (exact === undefined) {
    const size = 8
    const sent = Uint8ClampedArray.from({ length: size * size * 4 }, (_, i) => (i % 4 === 3 ? 255 : i))
    const ctx = context(size, size)
    ctx.putImageData(new ImageData(sent, size, size), 0, 0)
    const back = ctx.getImageData(0, 0, size, size).data
    exact = sent.every((v, i) => v === back[i])
  }
  return exact
}

async function readFrame(image: ImageBitmap): Promise<Uint8ClampedArray> {
  if (typeof VideoFrame === 'undefined') throw new Error('no exact way to read pixels')
  const frame = new VideoFrame(image, { timestamp: 0 })
  try {
    const format = frame.format ?? ''
    if (!/^(RGB|BGR)[AX]$/.test(format)) throw new Error(`no exact way to read pixels (${format})`)
    const rgba = new Uint8ClampedArray(frame.allocationSize())
    await frame.copyTo(rgba)
    if (format.startsWith('BGR')) {
      for (let i = 0; i < rgba.length; i += 4) [rgba[i], rgba[i + 2]] = [rgba[i + 2]!, rgba[i]!]
    }
    return rgba
  } finally {
    frame.close()
  }
}

/** RGBA pixels of the image; fails rather than returning changed ones. */
export async function readPixels(image: ImageBitmap): Promise<Uint8ClampedArray> {
  if (!canvasIsExact()) return readFrame(image)
  const ctx = context(image.width, image.height)
  ctx.drawImage(image, 0, 0)
  return ctx.getImageData(0, 0, image.width, image.height).data
}
