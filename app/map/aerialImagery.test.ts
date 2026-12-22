import { describe, expect, it } from 'vitest'
import { aerialImageryFor } from './aerialImagery'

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
