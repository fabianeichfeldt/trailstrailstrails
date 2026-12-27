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

describe('chainWays', () => {
  it('joins ways regardless of order and drawing direction', () => {
    const chains = chainWays([line(600, 300), line(0, 300), line(600, 900)])
    expect(chains).toHaveLength(1)
    expect(lengthM(chains[0])).toBeCloseTo(900, 0)
  })
  it('keeps distant pieces apart, longest first', () => {
    const chains = chainWays([line(0, 300), line(1000, 1500)])
    expect(chains.map((c: number[][]) => Math.round(lengthM(c)))).toEqual([500, 300])
  })
})

describe('buildTrails', () => {
  it('groups by name and flags left-out pieces', () => {
    const [t] = buildTrails([
      way(2, 0, 300, { name: 'Flow', mtb: 'yes', 'mtb:scale': '2' }),
      way(1, 1000, 1500, { name: 'flow', mtb: 'yes', 'mtb:scale': '1' }),
    ])
    expect(t).toMatchObject({ name: 'Flow', wayIds: [1, 2], length_m: 500, scales: ['1', '2'] })
    expect(t.flags).toEqual(['300 m not connected, left out'])
  })
  it('drops unnamed, very short and road-only groups', () => {
    expect(buildTrails([
      way(1, 0, 500, { mtb: 'yes' }),
      way(2, 0, 100, { name: 'Short', mtb: 'yes' }),
      way(3, 0, 500, { name: 'Road', mtb: 'yes', highway: 'track' }),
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

it('defaultSkip leaves doubtful trails out, but not ones that only lost a side piece', () => {
  expect(defaultSkip(['road or climb?'])).toBe(true)
  expect(defaultSkip(['only 4 m drop, check direction'])).toBe(true)
  expect(defaultSkip(['300 m not connected, left out'])).toBe(false)
})
