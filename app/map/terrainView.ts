// Pure geometry of the 3D overview map: zoom conversion, what is near the view, clustering. No MapLibre.
import { clusterSize } from './gpxOverview'
import { shouldShowGpx } from './gpxZoomThreshold'
import type { LatLon, ViewBounds } from './markerPresentation'

/** Where the map looks. `zoom` is the 2D map's (Leaflet) zoom, so both renderers share one number. */
export interface MapCamera { lat: number; lng: number; zoom: number; bearing?: number; pitch?: number }

// Leaflet counts 256 px world tiles, MapLibre 512 px ones.
export const toTerrainZoom = (leafletZoom: number) => leafletZoom - 1
export const toLeafletZoom = (terrainZoom: number) => terrainZoom + 1

/** Integer zoom bucket that 3D overview clustering uses. */
export const clusterZoomLevel = (leafletZoom: number) => Math.floor(leafletZoom + 0.01)

/** Guarantees a cluster tap enters at least the next cluster level and zooms in by one level. */
export function clusterZoomTarget(fitZoom: number | undefined, currentZoom: number, maxZoom: number): number {
  const floor = Math.max(clusterZoomLevel(currentZoom) + 1, currentZoom + 1)
  return Math.min(maxZoom, Math.max(fitZoom ?? floor, floor))
}

/** Tracks replace clusters at the same zoom as in 2D; a flight may end a hair below its target. */
export const showsTracks = (leafletZoom: number) => shouldShowGpx(true, leafletZoom + 0.01)

/** Flat over the country, where mountains are invisible anyway; steep where relief shows. */
export function pitchFor(leafletZoom: number): number {
  const t = Math.min(1, Math.max(0, (leafletZoom - 6) / 5))
  return Math.round(20 + 40 * t)
}

const KM_PER_LAT = 111.32
const kmPerLon = (lat: number) => KM_PER_LAT * Math.max(0.01, Math.cos(lat * Math.PI / 180))

export function expandBounds(b: ViewBounds, km: number): ViewBounds {
  const dLat = km / KM_PER_LAT
  const dLon = km / kmPerLon((b.south + b.north) / 2)
  return { south: b.south - dLat, north: b.north + dLat, west: b.west - dLon, east: b.east + dLon }
}

export const kmAcross = (camera: MapCamera, screenPx: number) =>
  screenPx * 40075 * Math.cos(camera.lat * Math.PI / 180) / (256 * 2 ** camera.zoom)

/** A tilted camera sees to the horizon; keep to `screens` screen sizes around the centre. */
export function clipToNearby(b: ViewBounds, camera: MapCamera, screenPx: number, screens = 1.5): ViewBounds {
  const c = expandBounds({ south: camera.lat, north: camera.lat, west: camera.lng, east: camera.lng }, kmAcross(camera, screenPx) * screens)
  return {
    south: Math.max(b.south, c.south), north: Math.min(b.north, c.north),
    west: Math.max(b.west, c.west), east: Math.min(b.east, c.east),
  }
}

export const contains = (b: ViewBounds, lat: number, lon: number) =>
  lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east

export const covers = (outer: ViewBounds, inner: ViewBounds) =>
  contains(outer, inner.south, inner.west) && contains(outer, inner.north, inner.east)

export const overlaps = (a: ViewBounds, b: ViewBounds) =>
  a.south <= b.north && b.south <= a.north && a.west <= b.east && b.west <= a.east

/** A spot's marker can sit in town, kilometres from its tracks; the longest tour (Immenstadt) ends 26 km away. */
export const TRACK_MARGIN_KM = 30
const MAX_TRACK_SPOTS = 80

/** Spots whose tracks may be in view, nearest to the centre first. */
export function spotsNearView<T extends { latitude: number; longitude: number }>(
  spots: readonly T[], view: ViewBounds, center: { lat: number; lng: number }, max = MAX_TRACK_SPOTS,
): T[] {
  const box = expandBounds(view, TRACK_MARGIN_KM)
  const k = kmPerLon(center.lat) / KM_PER_LAT
  const distance = (s: T) => Math.hypot(s.latitude - center.lat, (s.longitude - center.lng) * k)
  return spots.filter(s => contains(box, s.latitude, s.longitude))
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, max)
}

export interface PinCluster<T> { pins: T[]; lat: number; lon: number }

/** Same reach as leaflet.markercluster's default. */
const CLUSTER_PX = 80

/** Groups pins that would sit within CLUSTER_PX of each other at this zoom. */
export function clusterPins<T extends LatLon>(pins: readonly T[], leafletZoom: number, radiusPx = CLUSTER_PX): PinCluster<T>[] {
  const world = 256 * 2 ** leafletZoom
  const clusters: (PinCluster<T> & { x: number; y: number })[] = []
  for (const pin of pins) {
    const sin = Math.sin(pin.lat * Math.PI / 180)
    const x = (pin.lon / 360 + 0.5) * world
    const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world
    const home = clusters.find(c => Math.hypot(c.x - x, c.y - y) < radiusPx)
    if (home) home.pins.push(pin)
    else clusters.push({ pins: [pin], lat: 0, lon: 0, x, y })
  }
  return clusters.map(({ pins }) => ({
    pins,
    lat: pins.reduce((sum, p) => sum + p.lat, 0) / pins.length,
    lon: pins.reduce((sum, p) => sum + p.lon, 0) / pins.length,
  }))
}

export function boundsOf(points: readonly LatLon[]): ViewBounds {
  return points.reduce((b, p) => ({
    south: Math.min(b.south, p.lat), north: Math.max(b.north, p.lat),
    west: Math.min(b.west, p.lon), east: Math.max(b.east, p.lon),
  }), { south: 90, north: -90, west: 180, east: -180 })
}

/** Same bubble as leaflet.markercluster's default icon, whose CSS the app loads globally. */
export const clusterBubble = (count: number) => ({
  html: `<div><span>${count}</span></div>`,
  className: `marker-cluster marker-cluster-${clusterSize(count)}`,
})
