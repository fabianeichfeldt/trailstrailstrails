// What the sun worker does, without the worker: load the height tiles once, then light per moment.
import { addTile, computeLight, gridCorners, planGrid, sampleLit, type HeightGrid, type LatLng, type Light } from './sunShade'
import { sunPosition } from './sunlight'

export interface SunJob {
  /** Area to cover. */
  area: LatLng[]
  lat: number
  lng: number
  /** Larger grid = finer shadows over the same area, for a longer calculation. */
  maxCells?: number
  tracks: { id: string; samples: LatLng[] }[]
}

export interface SunFrame {
  rgba: Uint8ClampedArray<ArrayBuffer>
  width: number
  height: number
  corners: ReturnType<typeof gridCorners>
  tone: Light['tone']
  /** Per track, one flag per sample (1 = sunny); missing when the track leaves the grid. */
  flags: Record<string, Uint8Array>
  /** Calculation time. */
  ms: number
}

export interface LoadedTile { rgba: Uint8ClampedArray; bytes: number }
export type TileLoader = (z: number, x: number, y: number) => Promise<LoadedTile>

export interface SunStats { bytes: number; tiles: number; cellM: number; cols: number; rows: number }

export async function loadSunEngine(job: SunJob, loadTile: TileLoader) {
  const plan = planGrid(job.area, undefined, job.maxCells)
  const grid: HeightGrid = { ...plan, heights: new Float32Array(plan.cols * plan.rows) }
  let bytes = 0
  await Promise.all(plan.tiles.map(async (t) => {
    const tile = await loadTile(plan.z, t.x, t.y)
    bytes += tile.bytes
    addTile(grid, t, tile.rgba)
  }))
  const corners = gridCorners(plan)
  const stats: SunStats = { bytes, tiles: plan.tiles.length, cellM: plan.cellM, cols: plan.cols, rows: plan.rows }

  return {
    stats,
    compute(utcMs: number): SunFrame {
      const start = performance.now()
      const { lit, rgba, tone } = computeLight(grid, sunPosition(utcMs, job.lat, job.lng))
      const flags: SunFrame['flags'] = {}
      for (const t of job.tracks) {
        const sampled = sampleLit(grid, lit, t.samples)
        if (sampled) flags[t.id] = sampled
      }
      return { rgba, width: grid.cols, height: grid.rows, corners, tone, flags, ms: performance.now() - start }
    },
  }
}
