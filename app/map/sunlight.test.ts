import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { berlinOffsetHours, berlinToUtc, defaultTime, sunDay, sunPosition, utcToBerlin } from './sunlight'

const FREIBURG = [48.01, 7.9] as const

/** Highest sun of a day and its wall time, by the minute. */
function highest(date: string) {
  let best = { alt: -90, az: 0, minutes: 0 }
  for (let m = 0; m < 1440; m++) {
    const p = sunPosition(berlinToUtc(date, m), ...FREIBURG)
    if (p.alt > best.alt) best = { ...p, minutes: m }
  }
  return best
}

// The device may sit anywhere; German wall time must not depend on it.
const zone = process.env.TZ
beforeAll(() => { process.env.TZ = 'Pacific/Auckland' })
afterAll(() => { process.env.TZ = zone })

describe('sunPosition', () => {
  it('stands about 18.6° high near 12:30 MEZ in Freiburg on 28 December', () => {
    const noon = highest('2026-12-28')
    expect(noon.alt).toBeGreaterThan(18.4)
    expect(noon.alt).toBeLessThan(18.8)
    expect(noon.minutes).toBeGreaterThan(12 * 60 + 20)
    expect(noon.minutes).toBeLessThan(12 * 60 + 40)
    expect(noon.az).toBeCloseTo(180, 0)
  })

  it('stands about 65° high near 13:30 MESZ on the June solstice', () => {
    const noon = highest('2026-06-21')
    expect(noon.alt).toBeCloseTo(90 - 48.01 + 23.44, 0)
    expect(noon.minutes).toBeGreaterThan(13 * 60 + 20)
    expect(noon.minutes).toBeLessThan(13 * 60 + 40)
  })

  it('rises in the east and sets in the west', () => {
    expect(sunPosition(berlinToUtc('2026-03-20', 8 * 60), ...FREIBURG).az).toBeLessThan(120)
    expect(sunPosition(berlinToUtc('2026-03-20', 17 * 60), ...FREIBURG).az).toBeGreaterThan(240)
  })
})

describe('German wall time', () => {
  it('switches to summer time on 29 March and back on 25 October 2026', () => {
    expect(berlinOffsetHours(Date.UTC(2026, 2, 29, 0, 59))).toBe(1)
    expect(berlinOffsetHours(Date.UTC(2026, 2, 29, 1, 0))).toBe(2)
    expect(berlinOffsetHours(Date.UTC(2026, 9, 25, 0, 59))).toBe(2)
    expect(berlinOffsetHours(Date.UTC(2026, 9, 25, 1, 0))).toBe(1)
  })

  it.each([
    ['2026-03-28', 720, '2026-03-28T11:00:00.000Z'],
    ['2026-03-29', 60, '2026-03-29T00:00:00.000Z'],
    ['2026-03-29', 720, '2026-03-29T10:00:00.000Z'],
    ['2026-10-25', 60, '2026-10-24T23:00:00.000Z'],
    ['2026-10-25', 720, '2026-10-25T11:00:00.000Z'],
  ])('%s at minute %i is %s, and back', (date, minutes, iso) => {
    const utc = berlinToUtc(date, minutes)
    expect(new Date(utc).toISOString()).toBe(iso)
    expect(utcToBerlin(utc)).toEqual({ date, minutes })
  })
})

describe('day of the slider', () => {
  it('covers sunrise to sunset', () => {
    const day = sunDay('2026-12-28', ...FREIBURG)
    // Freiburg: about 08:13 to 16:41.
    expect(day.min).toBeGreaterThanOrEqual(8 * 60 + 5)
    expect(day.min).toBeLessThanOrEqual(8 * 60 + 15)
    expect(day.max).toBeGreaterThanOrEqual(16 * 60 + 35)
    expect(day.max).toBeLessThanOrEqual(16 * 60 + 50)
  })

  it('starts now while the sun is up, otherwise at solar noon', () => {
    expect(defaultTime(berlinToUtc('2026-12-28', 9 * 60 + 36), ...FREIBURG)).toEqual({ date: '2026-12-28', minutes: 9 * 60 + 35 })
    expect(defaultTime(berlinToUtc('2026-12-28', 23 * 60), ...FREIBURG)).toEqual({ date: '2026-12-28', minutes: 750 })
  })
})
