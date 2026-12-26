import type { Trail } from '../types/Trail'
import { fetchMultipleSpotGpx, fetchMultipleSpotParking, type SpotParkingLot } from '../communication/trails'
import type { GpxCacheEntry } from './gpxOverview'

/** Tracks and parking per spot, loaded once and shared by the 2D and the 3D map. */
export interface SpotLayerCache {
  gpx: ReadonlyMap<string, GpxCacheEntry>
  parking: ReadonlyMap<string, SpotParkingLot[]>
  /** Resolves once every given spot is cached; true if that took a request. */
  load(spots: readonly Trail[]): Promise<boolean>
}

export function createSpotLayerCache(): SpotLayerCache {
  const gpx = new Map<string, GpxCacheEntry>()
  const parking = new Map<string, SpotParkingLot[]>()
  const pending = new Map<string, Promise<void>>()

  async function fetchInto(ids: string[]) {
    try {
      const [tracks, lots] = await Promise.all([fetchMultipleSpotGpx(ids), fetchMultipleSpotParking(ids)])
      for (const [id, entry] of tracks) gpx.set(id, entry as GpxCacheEntry)
      for (const [id, entry] of lots) parking.set(id, entry)
    } finally {
      for (const id of ids) pending.delete(id)
    }
  }

  return {
    gpx,
    parking,
    async load(spots) {
      const missing = spots.map(s => s.id).filter(id => !(gpx.has(id) && parking.has(id)) && !pending.has(id))
      if (missing.length) {
        const job = fetchInto(missing)
        for (const id of missing) pending.set(id, job)
      }
      const jobs = new Set(spots.flatMap(s => pending.get(s.id) ?? []))
      await Promise.all(jobs)
      return jobs.size > 0
    },
  }
}
