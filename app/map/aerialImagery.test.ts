import { describe, expect, it } from 'vitest'
import { AERIAL_REGIONS, aerialImageryFor, aerialRegionsIn, aerialTile, clearWhite, hasAerialIn } from './aerialImagery'

const FREIBURG = [47.99, 7.88, 400]
const KULMBACH = [50.111, 11.461, 400]
const SAALFELD = [50.628, 11.338, 534]

describe('aerialImageryFor', () => {
  it.each([['bw', FREIBURG], ['by', KULMBACH], ['th', SAALFELD]])('finds the photos of %s', (id, point) => {
    expect(aerialImageryFor([point])?.id).toBe(id)
  })

  it.each([
    ['Berlin', [52.5, 13.4]],
    ['Tirol', [47.26, 11.39]],
    ['Frankfurt', [50.11, 8.68]],
  ])('has no photos for %s', (_name, point) => {
    expect(aerialImageryFor([point])).toBeNull()
  })

  it('needs one state to cover every point', () => {
    expect(aerialImageryFor([KULMBACH, SAALFELD])).toBeNull()
    expect(aerialImageryFor([])).toBeNull()
  })

  it('builds a WMS tile URL in web mercator and names the licence', () => {
    for (const p of [FREIBURG, KULMBACH, SAALFELD]) {
      const img = aerialImageryFor([p])!
      expect(img.tileUrl(1024)).toContain('width=1024&height=1024&bbox={bbox-epsg-3857}')
      expect(img.tileUrl(512)).toContain('srs=EPSG:3857')
      expect(img.attribution).toMatch(/CC BY 4\.0|Datenlizenz Deutschland/)
    }
  })
})

describe('photos of several states on one map', () => {
  /** Tile containing a point. */
  const at = (lat: number, lng: number, z: number) => {
    const n = 2 ** z
    const r = lat * Math.PI / 180
    return [z, Math.floor((lng + 180) / 360 * n), Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n)] as const
  }

  it('loads a photo inside the state and nothing beyond its border', () => {
    const munich = aerialTile('by', ...at(48.4, 11.6, 12), 1024)!
    expect(munich.cutWhite).toBe(false)
    expect(munich.url).toContain('format=image/jpeg&width=1024')
    expect(munich.url).not.toContain('{')
    expect(aerialTile('by', ...at(52.5, 13.4, 12), 1024)).toBeNull()
    expect(aerialTile('bw', ...at(48.4, 11.6, 12), 1024)).toBeNull()
    expect(aerialTile('nope', ...at(48.4, 11.6, 12), 1024)).toBeNull()
  })

  it('asks for transparency on both sides of a border', () => {
    // Ulm / Neu-Ulm
    for (const id of ['bw', 'by']) {
      const t = aerialTile(id, ...at(48.395, 10.0, 12), 1024)!
      expect(t.cutWhite).toBe(true)
      expect(t.url).toContain('format=image/png&transparent=true&width=512')
    }
  })

  it('sees a tile that contains the whole state as a border tile', () => {
    expect(aerialTile('th', ...at(50.9, 11, 5), 512)?.cutWhite).toBe(true)
  })

  it('requests the exact web mercator square', () => {
    const bbox = aerialTile('by', 12, 2180, 1420, 512)!.url.match(/bbox=(.*)$/)![1]!.split(',').map(Number)
    const size = 40075016.685578488 / 4096
    expect(bbox[2]! - bbox[0]!).toBeCloseTo(size, 3)
    expect(bbox[3]! - bbox[1]!).toBeCloseTo(size, 3)
    expect(bbox[0]!).toBeCloseTo(2180 * size - 20037508.342789244, 3)
  })

  it('names only the states in view, so the credits match the picture', () => {
    expect(AERIAL_REGIONS.map(r => r.id)).toEqual(['bw', 'by', 'th'])
    expect([...aerialRegionsIn({ south: 50.3, north: 50.5, west: 11.2, east: 11.5 })].sort()).toEqual(['by', 'th'])
    expect(aerialRegionsIn({ south: 53, north: 54, west: 9, east: 10 }).size).toBe(0)
  })

  it('knows whether a view shows photos, by the real border and not the bounds', () => {
    expect(hasAerialIn({ south: 48.3, north: 48.5, west: 11.5, east: 11.7 })).toBe(true)
    const salzburg = { south: 47.75, north: 47.8, west: 13.2, east: 13.3 }
    expect(aerialRegionsIn(salzburg).has('by')).toBe(true)
    expect(hasAerialIn(salzburg)).toBe(false)
    // Only the western edge reaches into Bavaria.
    expect(hasAerialIn({ ...salzburg, west: 12.6 })).toBe(true)
  })

  it('cuts out white areas and their pale seam, but no dark or lone light pixels', () => {
    const white = [255, 255, 255, 255]
    const pale = [205, 210, 208, 255]
    const forest = [48, 68, 66, 255]
    const alphas = (rows: number[][][]) => {
      const px = new Uint8ClampedArray(rows.flat(2))
      clearWhite(px, rows[0]!.length)
      return [...px].filter((_, i) => i % 4 === 3)
    }
    expect(alphas([[white, pale, forest, pale]])).toEqual([0, 0, 255, 255])
    expect(alphas([[white, forest]])).toEqual([0, 255])
    expect(alphas([[white], [pale], [forest]])).toEqual([0, 0, 255])
    // The end of one row is no neighbour of the start of the next.
    expect(alphas([[forest, white], [pale, forest]])).toEqual([255, 0, 255, 255])
  })
})
