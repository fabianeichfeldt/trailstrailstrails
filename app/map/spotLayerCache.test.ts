import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Trail } from '../types/Trail'

const gpx = vi.fn(async (ids: string[]) => new Map(ids.map(id => [id, { trails: [], tours: [] }])))
const parking = vi.fn(async (ids: string[]) => new Map(ids.map(id => [id, []])))
vi.mock('../communication/trails', () => ({
  fetchMultipleSpotGpx: (ids: string[]) => gpx(ids),
  fetchMultipleSpotParking: (ids: string[]) => parking(ids),
}))
import { createSpotLayerCache } from './spotLayerCache'

const spots = (...ids: string[]) => ids.map(id => ({ id })) as Trail[]

describe('createSpotLayerCache', () => {
  beforeEach(() => vi.clearAllMocks())

  it('asks for each spot once, also while a request is running', async () => {
    const cache = createSpotLayerCache()
    const first = cache.load(spots('a', 'b'))
    const second = cache.load(spots('b', 'c'))
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(gpx.mock.calls).toEqual([[['a', 'b']], [['c']]])
    expect([...cache.gpx.keys()]).toEqual(['a', 'b', 'c'])
    expect(await cache.load(spots('a', 'c'))).toBe(false)
    expect(parking).toHaveBeenCalledTimes(2)
  })

  it('retries a spot whose request failed', async () => {
    const cache = createSpotLayerCache()
    gpx.mockRejectedValueOnce(new Error('offline'))
    await expect(cache.load(spots('a'))).rejects.toThrow('offline')
    expect(await cache.load(spots('a'))).toBe(true)
    expect(cache.parking.has('a')).toBe(true)
  })
})
