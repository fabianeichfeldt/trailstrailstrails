import { describe, it, expect } from 'vitest'
// @ts-expect-error CommonJS script without types
import { isMtbWay, chainWays, buildTrails, orientDownhill, defaultSkip, nearestSpot, lengthM } from './osm-import-lib.js'

const M = 1 / 111000 // one metre of latitude
const line = (from: number, to: number) => [[44 + from * M, 8], [44 + to * M, 8]]
const way = (id: number, from: number, to: number, tags: Record<string, string>) => ({
  id, tags: { highway: 'path', ...tags }, geometry: line(from, to).map(([lat, lon]) => ({ lat, lon })),
})

describe('isMtbWay', () => {
  it('needs an explicit bike tag, not just an S-scale', () => {
    expect(isMtbWay({ 'mtb:scale': '2' })).toBe(false)
    expect(isMtbWay({ bicycle: 'designated' })).toBe(true)
    expect(isMtbWay({ mtb: 'yes' })).toBe(true)
  })
  it('drops ways closed to bikes, keeps access=no with bikes allowed', () => {
    expect(isMtbWay({ mtb: 'yes', bicycle: 'no' })).toBe(false)
    expect(isMtbWay({ mtb: 'yes', access: 'private' })).toBe(false)
    expect(isMtbWay({ mtb: 'yes', access: 'no', bicycle: 'yes' })).toBe(true)
  })
})

const piece = (id: number, from: number, to: number) => ({ ids: [id], points: line(from, to) })

describe('chainWays', () => {
  it('joins ways regardless of order and drawing direction', () => {
    const chains = chainWays([piece(1, 600, 300), piece(2, 0, 300), piece(3, 600, 900)])
    expect(chains).toHaveLength(1)
    expect(lengthM(chains[0].points)).toBeCloseTo(900, 0)
  })
  it('keeps distant pieces apart, longest first', () => {
    const chains = chainWays([piece(1, 0, 300), piece(2, 1000, 1500)])
    expect(chains.map((c: { ids: number[] }) => c.ids)).toEqual([[2], [1]])
  })
  it('does not ride back up a second line between the same ends', () => {
    expect(chainWays([piece(1, 0, 500), piece(2, 0, 500)])).toHaveLength(2)
  })
})

describe('buildTrails', () => {
  it('keeps the untagged piece of a trail that is tagged for bikes elsewhere', () => {
    const [t] = buildTrails([way(2, 0, 300, { name: 'Flow', mtb: 'yes' }), way(1, 300, 700, { name: 'flow' })])
    expect(t).toMatchObject({ name: 'Flow', wayIds: [1, 2], length_m: 700, flags: [] })
  })
  it('closes a gap along an unnamed path, never along one closed to bikes', () => {
    const pieces = [way(1, 0, 400, { name: 'Flow', mtb: 'yes' }), way(2, 700, 1000, { name: 'Flow', mtb: 'yes' })]
    expect(buildTrails([...pieces, way(3, 400, 700, {})])).toMatchObject([{ length_m: 1000, flags: ['300 m gap closed'] }])
    expect(buildTrails([...pieces, way(3, 400, 700, { bicycle: 'no' })]).map((t: { name: string }) => t.name)).toEqual(['Flow', 'Flow (2)'])
  })
  it('keeps a rated path without bike tag, flagged', () => {
    const [t] = buildTrails([way(1, 0, 500, { name: 'Dolmen', 'mtb:scale': '3' })])
    expect(t.flags).toEqual(['no bike tag, hiking path?'])
  })
  it('drops unnamed, short, closed and road-only groups', () => {
    expect(buildTrails([
      way(1, 0, 500, { mtb: 'yes' }),
      way(2, 0, 100, { name: 'Short', mtb: 'yes' }),
      way(3, 0, 500, { name: 'Road', mtb: 'yes', highway: 'track' }),
      way(4, 0, 500, { name: 'Closed', mtb: 'yes', bicycle: 'no' }),
    ])).toEqual([])
  })
})

describe('orientDownhill', () => {
  const trail = { flags: [], points: line(0, 500) }
  it('reverses a track drawn uphill', () => {
    const t = orientDownhill(trail, 100, 300)
    expect(t.points[0]).toEqual(trail.points[1])
    expect(t.drop_m).toBe(200)
  })
  it('flags a flat track', () => {
    expect(orientDownhill(trail, 100, 95).flags[0]).toContain('check direction')
  })
})

it('nearestSpot picks the closest spot', () => {
  expect(nearestSpot(line(0, 500), [{ key: 'far', lat: 45, lng: 8 }, { key: 'near', lat: 44, lng: 8 }]).key).toBe('near')
})

it('defaultSkip leaves doubtful trails out, but not ones with a closed gap', () => {
  expect(defaultSkip(['road or climb?'])).toBe(true)
  expect(defaultSkip(['only 4 m drop, check direction'])).toBe(true)
  expect(defaultSkip(['300 m gap closed', 'separate section'])).toBe(false)
})
