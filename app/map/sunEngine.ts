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
}

/** Gives the RGBA pixels of one height tile. */
export type TileLoader = (z: number, x: number, y: number) => Promise<Uint8ClampedArray>

export async function loadSunEngine(job: SunJob, loadTile: TileLoader) {
  const plan = planGrid(job.area, undefined, job.maxCells)
  const grid: HeightGrid = { ...plan, heights: new Float32Array(plan.cols * plan.rows) }
  await Promise.all(plan.tiles.map(async (t) => {
    addTile(grid, t, await loadTile(plan.z, t.x, t.y))
  }))
  const corners = gridCorners(plan)

  return {
    compute(utcMs: number): SunFrame {
      const { lit, rgba, tone } = computeLight(grid, sunPosition(utcMs, job.lat, job.lng))
      const flags: SunFrame['flags'] = {}
      for (const t of job.tracks) {
        const sampled = sampleLit(grid, lit, t.samples)
        if (sampled) flags[t.id] = sampled
      }
      return { rgba, width: grid.cols, height: grid.rows, corners, tone, flags }
    },
  }
}
