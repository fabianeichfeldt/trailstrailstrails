import { describe, expect, it } from 'vitest'
import { addTile, computeLight, gridCorners, litRuns, planGrid, sampleLit, sunShare, type HeightGrid } from './sunShade'

const COLS = 80, ROWS = 80, CELL = 25

function grid(height: (col: number, row: number) => number): HeightGrid {
  const heights = new Float32Array(COLS * ROWS)
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) heights[r * COLS + c] = height(c, r)
  return { z: 12, x0: 0, y0: 0, cols: COLS, rows: ROWS, cellM: CELL, tiles: [], heights }
}
const flat = grid(() => 500)
// East–west ridge across the middle, 300 m high.
const ridge = grid((_, r) => 500 + Math.max(0, 300 - Math.abs(r - 40) * CELL * 0.8))
const at = (lit: Uint8Array, col: number, row: number) => lit[row * COLS + col]
const winterNoon = { alt: 18.6, az: 180 }

describe('computeLight', () => {
  it('lights flat ground', () => {
    expect(computeLight(flat, winterNoon).lit.every(v => v === 1)).toBe(true)
  })

  it('leaves the north side of a ridge in shadow in winter, not the south side', () => {
    const { lit } = computeLight(ridge, winterNoon)
    expect(at(lit, 40, 32)).toBe(0)
    expect(at(lit, 40, 48)).toBe(1)
  })

  it('casts the shadow beyond the slope onto flat ground', () => {
    // A 300 m ridge at 18.6° reaches about 890 m; row 20 is 500 m north of the crest.
    const { lit } = computeLight(ridge, winterNoon)
    expect(at(lit, 40, 20)).toBe(0)
    expect(at(lit, 40, 0)).toBe(1)
  })

  it('a high summer sun reaches the north side again', () => {
    expect(at(computeLight(ridge, { alt: 65, az: 180 }).lit, 40, 32)).toBe(1)
  })

  it('has no sun anywhere once it is below the horizon', () => {
    const { lit } = computeLight(ridge, { alt: -3, az: 250 })
    expect(sunShare(lit)).toBe(0)
  })

  it('darkens shade blue, tints sun warm and fades the border into the outer tone', () => {
    const { rgba, tone } = computeLight(ridge, winterNoon)
    const px = (col: number, row: number) => rgba.slice((row * COLS + col) * 4, (row * COLS + col) * 4 + 4)
    const [sr, , sb, sa] = px(40, 30)
    const [lr, , lb, la] = px(40, 48)
    expect(sb!).toBeGreaterThan(sr!)
    expect(lr!).toBeGreaterThan(lb!)
    expect(sa!).toBeGreaterThan(la!)
    expect(Math.abs(px(0, 40)[3]! - tone[3] * 255)).toBeLessThan(2)
  })
})

describe('planGrid', () => {
  const spot: [number, number][] = [[48.0, 7.87], [48.02, 7.91]]

  it('uses a finer grid when more cells are allowed', () => {
    const area: [number, number][] = [[47.65, 11.7], [47.8, 11.9]]
    expect(planGrid(area, undefined, 1_500_000).z).toBe(planGrid(area).z + 1)
  })

  it('covers the trails plus several kilometres at 12–40 m per cell', () => {
    const p = planGrid(spot)
    expect(p.cellM).toBeGreaterThan(12)
    expect(p.cellM).toBeLessThan(40)
    const [[west, north], , [east, south]] = gridCorners(p)
    expect((48.0 - south) * 111.32).toBeGreaterThan(4.9)
    expect((north - 48.02) * 111.32).toBeGreaterThan(4.9)
    expect((7.87 - west) * 74.5).toBeGreaterThan(4.9)
    expect((east - 7.91) * 74.5).toBeGreaterThan(4.9)
    expect(p.tiles.length).toBeLessThanOrEqual(12)
  })

  it('caps the grid for spots that spread widely', () => {
    const p = planGrid([[47.6, 7.6], [48.4, 8.8]])
    expect(p.cols * p.rows).toBeLessThanOrEqual(700_000)
    expect(p.tiles.length).toBeLessThanOrEqual(12)
  })

  it('decodes a terrarium tile into the part of the grid it covers', () => {
    const g: HeightGrid = { z: 12, x0: 500, y0: 0, cols: 24, rows: 2, cellM: 25, tiles: [], heights: new Float32Array(48) }
    const rgba = new Uint8ClampedArray(512 * 512 * 4)
    for (let i = 0; i < rgba.length; i += 4) rgba.set([129, 244, 128, 255], i)
    addTile(g, { x: 1, y: 0 }, rgba)
    expect(g.heights[11]).toBe(0)
    expect(g.heights[12]).toBe(500.5)
  })
})

describe('share in the sun', () => {
  it('is rounded to 5 percent', () => {
    expect(sunShare(Uint8Array.from([1, 1, 0]))).toBe(65)
    expect(sunShare(new Uint8Array(4))).toBe(0)
    expect(sunShare(new Uint8Array(4).fill(1))).toBe(100)
  })

  it('splits a track into sunny and shaded stretches that join up', () => {
    expect(litRuns(Uint8Array.from([1, 1, 0, 0, 1]))).toEqual([
      { from: 0, to: 2, lit: true }, { from: 2, to: 4, lit: false },
    ])
  })

  it('has no value for a track that leaves the grid', () => {
    const g = planGrid([[48, 7.9]])
    const lit = new Uint8Array(g.cols * g.rows).fill(1)
    expect(sampleLit(g, lit, [[48, 7.9]])).toEqual(Uint8Array.from([1]))
    expect(sampleLit(g, lit, [[48, 7.9], [49, 7.9]])).toBeNull()
  })
})
