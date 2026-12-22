import { describe, expect, it } from 'vitest'
import { buildFlightPath, cameraTime, chaseCamera, flightSpeed, pointAt, smoothTrack, uphillBearing, type TrackPoint } from './trailFlight'

// About 1 km due north, dropping 100 m.
const NORTH: TrackPoint[] = [[50, 11, 600], [50.0045, 11, 550], [50.009, 11, 500]]

describe('smoothTrack', () => {
  it('keeps start and finish and stays inside the original bounds', () => {
    const kink: TrackPoint[] = [[50, 11, 600], [50.001, 11.002, 580], [50.002, 11, 560]]
    const out = smoothTrack(kink)
    expect(out[0]).toEqual(kink[0])
    expect(out.at(-1)).toEqual(kink[2])
    expect(out.length).toBeGreaterThan(10)
    expect(Math.max(...out.map(p => p[1]))).toBeLessThan(11.002)
    expect(Math.min(...out.map(p => p[1]))).toBeGreaterThanOrEqual(11)
  })
  it('leaves a two-point track alone', () => {
    expect(smoothTrack(NORTH.slice(0, 2))).toEqual(NORTH.slice(0, 2))
  })
})

describe('flight path', () => {
  const path = buildFlightPath(NORTH)
  it('measures metres', () => expect(path.length).toBeCloseTo(1002, 0))
  it('interpolates position and altitude, clamped to the ends', () => {
    expect(pointAt(path, path.length / 4)[2]).toBeCloseTo(575)
    expect(pointAt(path, -50)).toEqual(NORTH[0])
    expect(pointAt(path, 1e6)).toEqual(NORTH[2])
  })
  it('flies a normal trail in 10-20 s and caps long tours', () => {
    expect(path.length / flightSpeed(path)).toBeCloseTo(18, 0)
    expect(flightSpeed({ ...path, length: 500 })).toBe(45)
    expect(flightSpeed({ ...path, length: 20_000 })).toBe(160)
  })
  it('lets the camera react faster on a faster flight', () => {
    expect(cameraTime(0.1, 20)).toBeCloseTo(0.1)
    expect(cameraTime(0.1, 80)).toBeCloseTo(0.2)
  })
  it('looks from the finish back up to the start', () => {
    expect(Math.abs(uphillBearing(path))).toBeCloseTo(180)
  })
})

describe('chaseCamera', () => {
  const path = buildFlightPath(NORTH)
  it('sits behind and above the rider', () => {
    const v = chaseCamera(path, 500, null, 0, p => p[2])
    expect(v.eye.lat).toBeLessThan(v.target.lat)
    expect(v.eye.lng).toBeCloseTo(11)
    expect(v.eye.height).toBeGreaterThan(v.target.height + 80)
  })
  it('stays above a hill behind the rider', () => {
    const v = chaseCamera(path, 500, null, 0, p => (p[0] < 50.0035 ? 900 : 550))
    expect(v.eye.height).toBeGreaterThanOrEqual(955)
  })
  it('eases instead of jumping when the ground height changes', () => {
    const first = chaseCamera(path, 500, null, 0, () => 500)
    const next = chaseCamera(path, 501, first.state, 0.016, () => 600)
    expect(next.target.height).toBeGreaterThan(500)
    expect(next.target.height).toBeLessThan(510)
  })
  it('never yields NaN on a closed or degenerate track', () => {
    const dot = buildFlightPath([[50, 11, 5], [50, 11, 5]])
    const v = chaseCamera(dot, 0, null, 0, () => 5)
    expect(Object.values({ ...v.eye, ...v.target }).every(Number.isFinite)).toBe(true)
  })
})
