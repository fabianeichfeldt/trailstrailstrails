import { describe, expect, it, vi } from 'vitest'
import { loadSunEngine, type SunJob } from './sunEngine'
import { berlinToUtc } from './sunlight'

const FLAT = new Uint8ClampedArray(512 * 512 * 4)
for (let i = 0; i < FLAT.length; i += 4) FLAT.set([129, 244, 0, 255], i)

const job: SunJob = {
  area: [[48, 7.9], [48.01, 7.91]], lat: 48.005, lng: 7.905,
  tracks: [{ id: 'a', samples: [[48, 7.9], [48.01, 7.91]] }, { id: 'far', samples: [[49, 9]] }],
}

describe('sun engine', () => {
  it('loads the planned tiles once, then lights each moment without loading again', async () => {
    const load = vi.fn(async () => ({ rgba: FLAT, bytes: 1000 }))
    const engine = await loadSunEngine(job, load)
    expect(load).toHaveBeenCalledTimes(engine.stats.tiles)
    expect(engine.stats.bytes).toBe(engine.stats.tiles * 1000)

    const noon = engine.compute(berlinToUtc('2026-12-28', 750))
    expect([...noon.flags.a!]).toEqual([1, 1])
    expect(noon.flags.far).toBeUndefined()
    expect(noon.rgba.length).toBe(noon.width * noon.height * 4)

    expect([...engine.compute(berlinToUtc('2026-12-28', 22 * 60)).flags.a!]).toEqual([0, 0])
    expect(load).toHaveBeenCalledTimes(engine.stats.tiles)
  })

  it('fails when a tile cannot be loaded', async () => {
    await expect(loadSunEngine(job, async () => { throw new Error('404') })).rejects.toThrow('404')
  })
})
