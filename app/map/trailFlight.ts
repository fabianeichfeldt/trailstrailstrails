// Pure geometry for the 3D trail flight: track smoothing, position along the track, chase camera.
// No map library: terrain height comes in as a callback.
export type TrackPoint = [number, number, number] // [lat, lng, alt]

const M_PER_DEG = 111_320
const BACK_M = 170
const ABOVE_RIDER_M = 85
const ABOVE_GROUND_M = 55

/** Stored tracks are thinned (RDP); corner cutting rounds the kinks without overshooting. */
export function smoothTrack(points: readonly TrackPoint[], rounds = 3): TrackPoint[] {
  let pts = [...points]
  if (pts.length < 3) return pts
  for (let n = 0; n < rounds; n++) {
    const out: TrackPoint[] = [pts[0]!]
    for (let i = 1; i < pts.length; i++) {
      out.push(lerp(pts[i - 1]!, pts[i]!, 0.25), lerp(pts[i - 1]!, pts[i]!, 0.75))
    }
    out.push(pts[pts.length - 1]!)
    pts = out
  }
  return pts
}

function lerp(a: TrackPoint, b: TrackPoint, f: number): TrackPoint {
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}

export interface FlightPath {
  points: TrackPoint[]
  /** Metres from the start, per point. */
  dist: number[]
  length: number
  /** Longitude shrink factor at this latitude. */
  lngScale: number
}

export function buildFlightPath(points: TrackPoint[]): FlightPath {
  const lngScale = Math.cos(((points[0]?.[0] ?? 0) * Math.PI) / 180)
  const dist = [0]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!
    dist.push(dist[i - 1]! + Math.hypot((b[0] - a[0]) * M_PER_DEG, (b[1] - a[1]) * M_PER_DEG * lngScale))
  }
  return { points, dist, length: dist[dist.length - 1]!, lngScale }
}

export function pointAt(path: FlightPath, metres: number): TrackPoint {
  const { points, dist, length } = path
  if (points.length < 2) return points[0]!
  const s = Math.max(0, Math.min(length, metres))
  let i = 1, hi = dist.length - 1
  while (i < hi) {
    const mid = (i + hi) >> 1
    if (dist[mid]! < s) i = mid + 1
    else hi = mid
  }
  return lerp(points[i - 1]!, points[i]!, (s - dist[i - 1]!) / (dist[i]! - dist[i - 1]! || 1))
}

// Averaging a stretch keeps the view direction calm through switchbacks.
function meanBetween(path: FlightPath, from: number, to: number): TrackPoint {
  const n = 9, sum: TrackPoint = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    const p = pointAt(path, from + ((to - from) * i) / (n - 1))
    sum[0] += p[0] / n; sum[1] += p[1] / n; sum[2] += p[2] / n
  }
  return sum
}

export interface ChaseState { dirLng: number; dirLat: number; lat: number; lng: number; height: number; eyeHeight: number }
export interface ChaseView {
  state: ChaseState
  eye: { lat: number; lng: number; height: number }
  target: { lat: number; lng: number; height: number }
}

/** Next chase-camera pose; `prev` null snaps, otherwise the pose eases over `dt` seconds. */
export function chaseCamera(
  path: FlightPath, metres: number, prev: ChaseState | null, dt: number, groundAt: (p: TrackPoint) => number,
): ChaseView {
  const p = pointAt(path, metres)
  const behind = meanBetween(path, metres - 90, metres + 10)
  const ahead = meanBetween(path, metres + 40, metres + 170)
  const dx = (ahead[1] - behind[1]) * path.lngScale, dy = ahead[0] - behind[0]
  const n = Math.hypot(dx, dy) || 1
  const height = groundAt(p)

  const s: ChaseState = prev
    ? { ...prev }
    : { dirLng: dx / n, dirLat: dy / n, lat: p[0], lng: p[1], height, eyeHeight: height + ABOVE_RIDER_M }
  const slow = prev ? 1 - Math.exp(-dt * 1.1) : 1
  const quick = prev ? 1 - Math.exp(-dt * 4) : 1
  s.dirLng += (dx / n - s.dirLng) * slow
  s.dirLat += (dy / n - s.dirLat) * slow
  s.lat += (p[0] - s.lat) * quick
  s.lng += (p[1] - s.lng) * quick
  s.height += (height - s.height) * quick

  const m = Math.hypot(s.dirLng, s.dirLat) || 1
  const eyeLat = s.lat - ((s.dirLat / m) * BACK_M) / M_PER_DEG
  const eyeLng = s.lng - ((s.dirLng / m) * BACK_M) / (M_PER_DEG * path.lngScale)
  const wanted = Math.max(s.height + ABOVE_RIDER_M, groundAt([eyeLat, eyeLng, p[2]]) + ABOVE_GROUND_M)
  s.eyeHeight += (wanted - s.eyeHeight) * slow

  return {
    state: s,
    eye: { lat: eyeLat, lng: eyeLng, height: s.eyeHeight },
    target: { lat: s.lat, lng: s.lng, height: s.height },
  }
}

/** Metres per second: most trails take 10–20 s; long tours are capped so the photos can keep up. */
export const flightSpeed = (path: FlightPath) => Math.min(160, Math.max(45, path.length / 18))

/** The camera must react faster on a faster flight, or it trails behind and cuts the turns. */
export const cameraTime = (dt: number, speed: number) => dt * Math.sqrt(speed / 20)

/** Compass bearing from finish to start, so the slope faces the viewer. */
export function uphillBearing(path: FlightPath): number {
  const a = path.points[0]!, z = path.points[path.points.length - 1]!
  return (Math.atan2((a[1] - z[1]) * path.lngScale, a[0] - z[0]) * 180) / Math.PI
}
