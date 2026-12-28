import { describe, expect, it } from 'vitest'
import {
  boundsOf, clipToNearby, clusterBubble, clusterPins, clusterZoomLevel, clusterZoomTarget, contains, covers, overlaps, pitchFor, showsTracks, spotsNearView, toLeafletZoom, toTerrainZoom,
} from './terrainView'

const view = { south: 48, north: 48.1, west: 11, east: 11.1 }
const spot = (id: string, latitude: number, longitude: number) => ({ id, latitude, longitude })

describe('zoom', () => {
  it('converts between Leaflet and MapLibre both ways', () => {
    expect(toTerrainZoom(13)).toBe(12)
    expect(toLeafletZoom(toTerrainZoom(9.4))).toBeCloseTo(9.4)
  })

  it('shows tracks from the 2D threshold on, also when a flight stops a hair short', () => {
    expect([10.9, 10.995, 11, 14].map(showsTracks)).toEqual([false, true, true, true])
  })

  it('tilts more the closer the map is, within what the renderer allows', () => {
    expect(pitchFor(5)).toBe(20)
    expect(pitchFor(9)).toBeGreaterThan(pitchFor(7))
    expect(pitchFor(17)).toBe(60)
  })

  it('always advances a cluster tap past the current cluster bucket without exceeding maxZoom', () => {
    expect(clusterZoomLevel(6.995)).toBe(7)
    expect(clusterZoomTarget(6.78, 6, 12)).toBe(7)
    expect(clusterZoomTarget(6.78, 6.8, 12)).toBeCloseTo(7.8)
    expect(clusterZoomTarget(undefined, 6, 12)).toBe(7)
    expect(clusterZoomTarget(8.27, 6, 12)).toBeCloseTo(8.27)
    expect(clusterZoomTarget(14, 10.5, 12)).toBe(12)
  })
})

describe('what is near the view', () => {
  it('keeps a spot whose marker is kilometres outside the view, drops far ones', () => {
    const spots = [spot('10km-off', 48.19, 11.05), spot('inside', 48.05, 11.05), spot('munich-ish', 48.6, 11.05)]
    expect(spotsNearView(spots, view, { lat: 48.05, lng: 11.05 }).map(s => s.id)).toEqual(['inside', '10km-off'])
  })

  it('caps the list at the nearest spots', () => {
    const spots = [3, 1, 2].map(i => spot(String(i), 48.05 + i / 100, 11.05))
    expect(spotsNearView(spots, view, { lat: 48.05, lng: 11.05 }, 2).map(s => s.id)).toEqual(['1', '2'])
  })

  it('cuts off the horizon of a tilted view, but never widens a small one', () => {
    const camera = { lat: 48.05, lng: 11.05, zoom: 13 }
    const horizon = clipToNearby({ south: 47, north: 60, west: -10, east: 40 }, camera, 1000)
    expect(horizon.north - camera.lat).toBeLessThan(0.3)
    expect(horizon.east - camera.lng).toBeLessThan(0.3)
    expect(clipToNearby({ south: 48.04, north: 48.06, west: 11.04, east: 11.06 }, camera, 1000))
      .toEqual({ south: 48.04, north: 48.06, west: 11.04, east: 11.06 })
  })
})

describe('clusterPins', () => {
  const pins = [{ lat: 47.71, lon: 11.76 }, { lat: 47.68, lon: 11.56 }, { lat: 53.5, lon: 10 }]

  it('groups neighbours when zoomed out and splits them when zoomed in', () => {
    expect(clusterPins(pins, 6).map(c => c.pins.length)).toEqual([2, 1])
    expect(clusterPins(pins, 11).map(c => c.pins.length)).toEqual([1, 1, 1])
  })

  it('puts the cluster between its pins and loses none', () => {
    const [c] = clusterPins(pins, 6)
    expect(c!.lat).toBeCloseTo(47.695)
    expect(c!.lon).toBeCloseTo(11.66)
    expect(clusterPins(pins, 0).flatMap(x => x.pins)).toHaveLength(3)
    expect(clusterPins([], 6)).toEqual([])
  })

  it('tells whether areas cover or touch each other', () => {
    const inner = { south: 48.02, north: 48.08, west: 11.02, east: 11.08 }
    const beside = { south: 48.05, north: 48.2, west: 11.05, east: 11.2 }
    expect([covers(view, inner), covers(inner, view), covers(view, beside)]).toEqual([true, false, false])
    expect([overlaps(view, inner), overlaps(view, beside), overlaps(inner, { ...beside, west: 11.09 })]).toEqual([true, true, false])
  })

  it('frames a cluster and reuses the 2D bubble classes', () => {
    const b = boundsOf(pins)
    expect(b).toEqual({ south: 47.68, north: 53.5, west: 10, east: 11.76 })
    expect(contains(b, 50, 11)).toBe(true)
    expect(contains(b, 50, 12)).toBe(false)
    expect(clusterBubble(12).className).toBe('marker-cluster marker-cluster-medium')
  })
})
