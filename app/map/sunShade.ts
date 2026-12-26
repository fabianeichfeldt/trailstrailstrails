// Terrain shadow on a height grid: what is computed, in which raster, and what it looks like. Pure.
import type { Sun } from './sunlight'

const RAD = Math.PI / 180
const TILE = 512
const EARTH_M = 40_075_016.7
/** Far enough for low winter sun to be blocked by the neighbouring ridges. */
const MARGIN_M = 5000
/** Longest shadow followed; neighbouring cells beyond it do not exist in the grid anyway. */
const REACH_M = 12_000
const MAX_CELLS = 700_000
/** Leaves room for an area that cuts through tiles on every side. */
const CELLS_PER_TILE = 700_000 / 12

export type LatLng = [number, number]

export interface GridPlan {
  z: number
  /** Top-left cell in world pixels of zoom `z`. */
  x0: number
  y0: number
  cols: number
  rows: number
  cellM: number
  tiles: { x: number; y: number }[]
}

export interface HeightGrid extends GridPlan { heights: Float32Array }

const worldX = (lng: number, z: number) => ((lng + 180) / 360) * TILE * 2 ** z
const worldY = (lat: number, z: number) => ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * TILE * 2 ** z

/** Finest zoom (about 13 m per cell) that keeps the download and the grid small. */
export function planGrid(points: readonly LatLng[], marginM = MARGIN_M, maxCells = MAX_CELLS): GridPlan {
  let south = 90, north = -90, west = 180, east = -180
  for (const [lat, lng] of points) {
    south = Math.min(south, lat); north = Math.max(north, lat)
    west = Math.min(west, lng); east = Math.max(east, lng)
  }
  const mid = Math.cos(((south + north) / 2) * RAD)
  const dLat = marginM / 111_320, dLng = marginM / (111_320 * mid)
  for (let z = 12; ; z--) {
    const x0 = Math.floor(worldX(west - dLng, z)), x1 = Math.ceil(worldX(east + dLng, z))
    const y0 = Math.floor(worldY(north + dLat, z)), y1 = Math.ceil(worldY(south - dLat, z))
    const tiles: GridPlan['tiles'] = []
    for (let y = Math.floor(y0 / TILE); y <= Math.floor((y1 - 1) / TILE); y++) {
      for (let x = Math.floor(x0 / TILE); x <= Math.floor((x1 - 1) / TILE); x++) tiles.push({ x, y })
    }
    const cols = x1 - x0, rows = y1 - y0
    if ((cols * rows <= maxCells && tiles.length <= maxCells / CELLS_PER_TILE) || z <= 6) {
      return { z, x0, y0, cols, rows, cellM: (EARTH_M * mid) / (TILE * 2 ** z), tiles }
    }
  }
}

/** Copies the part of one terrarium tile (RGBA) that lies inside the grid. */
export function addTile(grid: HeightGrid, tile: { x: number; y: number }, rgba: Uint8ClampedArray) {
  const left = tile.x * TILE - grid.x0, top = tile.y * TILE - grid.y0
  for (let r = Math.max(0, top); r < Math.min(grid.rows, top + TILE); r++) {
    for (let c = Math.max(0, left); c < Math.min(grid.cols, left + TILE); c++) {
      const i = ((r - top) * TILE + (c - left)) * 4
      grid.heights[r * grid.cols + c] = rgba[i]! * 256 + rgba[i + 1]! + rgba[i + 2]! / 256 - 32768
    }
  }
}

export interface Light {
  /** 1 where the sun reaches the ground. */
  lit: Uint8Array
  rgba: Uint8ClampedArray<ArrayBuffer>
  /** Average overlay colour, for the land outside the grid. */
  tone: [number, number, number, number]
}

/** x^0.7 in thousandths: the power is the slowest step of the loop. */
const GAMMA = Float32Array.from({ length: 1001 }, (_, i) => (i / 1000) ** 0.7)
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

export function computeLight(grid: HeightGrid, sun: Sun): Light {
  const { cols, rows, cellM, heights } = grid
  const n = cols * rows
  const lit = new Uint8Array(n)
  const rgba = new Uint8ClampedArray(n * 4)

  const alt = sun.alt * RAD, az = sun.az * RAD
  const up = sun.alt > 0
  const sx = Math.sin(az) * Math.cos(alt), sy = Math.cos(az) * Math.cos(alt), sz = Math.sin(alt)
  // Shadow edges blur over about a degree of sun height.
  const soft = 0.9
  const fullShadow = Math.tan((sun.alt + soft / 2) * RAD)
  const noShadow = Math.tan(Math.max(-1, sun.alt - soft / 2) * RAD)

  let highest = -Infinity
  for (let i = 0; i < n; i++) if (heights[i]! > highest) highest = heights[i]!

  // The march towards the sun, as fixed offsets shared by every cell.
  const dc: number[] = [], dr: number[] = [], fc: number[] = [], fr: number[] = [], dist: number[] = []
  for (let d = 1; up && d * cellM < REACH_M; d += Math.max(1, d * 0.08)) {
    const x = Math.sin(az) * d, y = -Math.cos(az) * d
    dc.push(Math.floor(x)); dr.push(Math.floor(y)); fc.push(x - Math.floor(x)); fr.push(y - Math.floor(y))
    dist.push(d * cellM)
  }

  // Night is darker than a shaded day.
  const day = clamp01((sun.alt + 6) / 8)
  const shadeAlpha = 0.76 - 0.16 * day
  const low = clamp01(sun.alt / 18)
  const warm = [255, 176 + 30 * low, 70 + 50 * low] as const
  const cold = [10, 20, 56] as const
  const sum = [0, 0, 0, 0]

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      const h = heights[i]!
      let light = 0
      if (up) {
        const west = heights[c > 0 ? i - 1 : i]!, east = heights[c < cols - 1 ? i + 1 : i]!
        const north = heights[r > 0 ? i - cols : i]!, south = heights[r < rows - 1 ? i + cols : i]!
        const gx = (east - west) / (2 * cellM), gy = (south - north) / (2 * cellM)
        const facing = (-gx * sx + gy * sy + sz) / Math.sqrt(gx * gx + gy * gy + 1)
        if (facing > 0) {
          let horizon = noShadow
          for (let k = 0; k < dist.length; k++) {
            // Nothing this far out can rise above what already counts.
            if ((highest - h) / dist[k]! <= horizon) break
            const x = c + dc[k]!, y = r + dr[k]!
            if (x < 0 || y < 0 || x >= cols - 1 || y >= rows - 1) break
            const j = y * cols + x, a = fc[k]!, b = fr[k]!
            const there = (heights[j]! * (1 - a) + heights[j + 1]! * a) * (1 - b)
              + (heights[j + cols]! * (1 - a) + heights[j + cols + 1]! * a) * b
            const slope = (there - h) / dist[k]!
            if (slope > horizon) {
              horizon = slope
              if (horizon >= fullShadow) break
            }
          }
          const visible = horizon <= noShadow ? 1 : clamp01((sun.alt - Math.atan(horizon) / RAD) / soft + 0.5)
          if (visible > 0.5) lit[i] = 1
          light = visible * GAMMA[Math.round(1000 * clamp01(facing * 1.9))]! * clamp01((sun.alt + 0.3) / 2)
        }
      }
      const dark = shadeAlpha * (1 - light), glow = 0.22 * light
      const a = dark + glow
      const o = i * 4
      for (let k = 0; k < 3; k++) {
        rgba[o + k] = (cold[k]! * dark + warm[k]! * glow) / a
        sum[k]! += rgba[o + k]! * a
      }
      rgba[o + 3] = a * 255
      sum[3]! += a
    }
  }

  const tone: Light['tone'] = [sum[0]! / sum[3]!, sum[1]! / sum[3]!, sum[2]! / sum[3]!, sum[3]! / n]
  fadeEdges(rgba, cols, rows, tone)
  return { lit, rgba, tone }
}

/** Blends the border into the tone used outside, so the end of the computed area does not show. */
function fadeEdges(rgba: Uint8ClampedArray, cols: number, rows: number, tone: Light['tone']) {
  const width = Math.max(1, Math.round(Math.min(cols, rows) * 0.12))
  const target = [tone[0], tone[1], tone[2], tone[3] * 255]
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const edge = Math.min(c, r, cols - 1 - c, rows - 1 - r)
      if (edge >= width) continue
      const keep = edge / width, o = (r * cols + c) * 4
      for (let k = 0; k < 4; k++) rgba[o + k] = target[k]! + (rgba[o + k]! - target[k]!) * keep
    }
  }
}

/** Top-left, top-right, bottom-right, bottom-left as [lng, lat], for a map image source. */
export function gridCorners(g: GridPlan): [[number, number], [number, number], [number, number], [number, number]] {
  const size = TILE * 2 ** g.z
  const lng = (x: number) => (x / size) * 360 - 180
  const lat = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) / RAD
  const w = lng(g.x0), e = lng(g.x0 + g.cols), n = lat(g.y0), s = lat(g.y0 + g.rows)
  return [[w, n], [e, n], [e, s], [w, s]]
}

/** Per point: 1 sunny, 0 shaded. Null when the track leaves the grid. */
export function sampleLit(grid: GridPlan, lit: Uint8Array, points: readonly LatLng[]): Uint8Array<ArrayBuffer> | null {
  const out = new Uint8Array(points.length)
  for (let i = 0; i < points.length; i++) {
    const c = Math.floor(worldX(points[i]![1], grid.z) - grid.x0)
    const r = Math.floor(worldY(points[i]![0], grid.z) - grid.y0)
    if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) return null
    out[i] = lit[r * grid.cols + c]!
  }
  return out
}

/** Share in the sun in percent, rounded to 5. */
export function sunShare(flags: Uint8Array): number {
  let sunny = 0
  for (const f of flags) sunny += f
  return flags.length ? Math.round((sunny / flags.length) * 20) * 5 : 0
}

/** Stretches of equal light as index ranges; neighbours share their border point. */
export function litRuns(flags: Uint8Array): { from: number; to: number; lit: boolean }[] {
  const runs: { from: number; to: number; lit: boolean }[] = []
  let from = 0
  for (let i = 1; i < flags.length; i++) {
    if (i === flags.length - 1 || flags[i] !== flags[from]) {
      runs.push({ from, to: i, lit: flags[from] === 1 })
      from = i
    }
  }
  return runs
}
