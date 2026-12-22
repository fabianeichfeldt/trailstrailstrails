// 3D terrain renderer for one spot (MapLibre GL). Owns the map instance and the flight loop;
// the component around it owns the UI. maplibre-gl (~1.5 MB) is imported inside
// createTerrainMap so it loads only when someone opens the 3D view.
import type { AerialImagery } from './aerialImagery'
import {
  buildFlightPath, chaseCamera, flightSpeed, pointAt, smoothTrack, uphillBearing,
  type ChaseState, type FlightPath, type TrackPoint,
} from './trailFlight'

/** Brighter than DIFF_COLOR: these sit on dark forest photos, not on a pale map. */
export const TERRAIN_COLOR: Record<string, string> = {
  green: '#35d04f', blue: '#2f9bff', red: '#ff4238', black: '#111111', 'double-black': '#111111',
}

const EXAGGERATION = 1.3
const PADDING = { top: 110, bottom: 190, left: 40, right: 40 }

export interface TerrainTrail { id: string; difficulty: string; points: TrackPoint[] }
export interface TerrainInput { trails: TerrainTrail[]; tours: TrackPoint[][]; imagery: AerialImagery }
export interface TerrainEvents {
  /** fraction 0–1 along the selected trail, altitude in metres. */
  onProgress(fraction: number, altitude: number): void
  onPlaying(playing: boolean): void
  onTrailTap(id: string): void
}
export interface TerrainHandle {
  select(id: string): void
  play(): void
  pause(): void
  seek(fraction: number): void
  destroy(): void
}

export async function createTerrainMap(el: HTMLElement, input: TerrainInput, events: TerrainEvents): Promise<TerrainHandle> {
  const [ml, { default: workerUrl }] = await Promise.all([
    import('maplibre-gl'),
    import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
  ])
  ml.setWorkerUrl(workerUrl)

  const paths = new Map(input.trails.map(t => [t.id, buildFlightPath(smoothTrack(t.points))]))
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const line = (points: TrackPoint[], properties: Record<string, string> = {}) => ({
    type: 'Feature' as const, properties,
    geometry: { type: 'LineString' as const, coordinates: points.map(([lat, lng]) => [lng, lat]) },
  })
  const collection = <T>(features: T[]) => ({ type: 'FeatureCollection' as const, features })
  const round = { 'line-cap': 'round' as const, 'line-join': 'round' as const }
  const isBlack = ['==', ['get', 'color'], TERRAIN_COLOR.black] as any

  const first = input.trails[0]!.points[0]!
  // Throws without WebGL; the caller shows the error state.
  const map = new ml.Map({
    container: el,
    center: [first[1], first[0]],
    zoom: 12.5,
    pitch: 30,
    maxPitch: 82,
    pixelRatio: Math.min(window.devicePixelRatio, 2),
    attributionControl: false,
    style: {
      version: 8,
      sources: {
        dem: {
          type: 'raster-dem', tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'], encoding: 'terrarium',
          tileSize: 512, maxzoom: 16,
          attribution: 'Gelände: <a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener">© Mapterhorn</a>',
        },
        aerial: {
          type: 'raster', tiles: [input.imagery.tileUrl(window.devicePixelRatio > 1 ? 1024 : 512)],
          tileSize: 512, minzoom: 9, maxzoom: 18, attribution: input.imagery.attribution,
        },
        tours: { type: 'geojson', data: collection(input.tours.map(t => line(t))) },
        trails: {
          type: 'geojson',
          data: collection(input.trails.map(t => line(paths.get(t.id)!.points, { id: t.id, color: TERRAIN_COLOR[t.difficulty] ?? '#888888' }))),
        },
        rider: { type: 'geojson', data: collection([]) },
      },
      layers: [
        { id: 'ground', type: 'background', paint: { 'background-color': '#33443a' } },
        { id: 'aerial', type: 'raster', source: 'aerial', paint: { 'raster-saturation': 0.1, 'raster-contrast': 0.08 } },
        { id: 'tours', type: 'line', source: 'tours', paint: { 'line-color': '#fff', 'line-width': 2, 'line-opacity': 0.55, 'line-dasharray': [2, 2] } },
        { id: 'glow', type: 'line', source: 'trails', layout: round, paint: { 'line-color': ['case', isBlack, '#fff', ['get', 'color']], 'line-width': 18, 'line-blur': 14, 'line-opacity': 0.75 } },
        { id: 'casing', type: 'line', source: 'trails', layout: round, paint: { 'line-color': '#fff', 'line-width': ['case', isBlack, 10, 7.5] } },
        { id: 'core', type: 'line', source: 'trails', layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': 4.5 } },
        // Nearly invisible, wide enough for a finger.
        { id: 'hit', type: 'line', source: 'trails', paint: { 'line-color': '#000', 'line-width': 28, 'line-opacity': 0.01 } },
        { id: 'rider', type: 'circle', source: 'rider', paint: { 'circle-radius': 9, 'circle-color': '#fff', 'circle-stroke-width': 4, 'circle-stroke-color': '#0d1512' } },
      ],
      terrain: { source: 'dem', exaggeration: EXAGGERATION },
      sky: { 'sky-color': '#5d9fd6', 'horizon-color': '#dbe9f0', 'fog-color': '#d3e0e4', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75 },
    },
  })
  map.addControl(new ml.AttributionControl({ compact: false }), 'top-left')
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'top-right')

  let path: FlightPath | null = null
  let metres = 0
  let playing = false
  let camera: ChaseState | null = null
  let lastFrame = 0
  let raf = 0

  const groundAt = ([lat, lng, alt]: TrackPoint) => map.queryTerrainElevation([lng, lat]) ?? alt * EXAGGERATION

  function report() {
    if (!path) return
    const p = pointAt(path, metres)
    map.getSource<any>('rider')?.setData(collection([{
      type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p[1], p[0]] },
    }]))
    events.onProgress(path.length ? metres / path.length : 0, p[2])
  }

  function placeCamera(dt: number) {
    if (!path) return
    const view = chaseCamera(path, metres, camera, dt, groundAt)
    camera = view.state
    map.jumpTo(map.calculateCameraOptionsFromTo(
      new ml.LngLat(view.eye.lng, view.eye.lat), view.eye.height,
      new ml.LngLat(view.target.lng, view.target.lat), view.target.height,
    ))
    report()
  }

  function overview(points: TrackPoint[], bearing: number, duration: number) {
    const bounds = new ml.LngLatBounds()
    for (const [lat, lng] of points) bounds.extend([lng, lat])
    map.fitBounds(bounds, { pitch: 62, bearing, duration: reducedMotion ? 0 : duration, maxZoom: 16, padding: PADDING })
  }

  function setPlaying(next: boolean) {
    if (playing === next) return
    playing = next
    cancelAnimationFrame(raf)
    if (next) {
      camera = null
      map.stop()
      lastFrame = performance.now()
      raf = requestAnimationFrame(frame)
    }
    events.onPlaying(next)
  }

  function frame(now: number) {
    if (!playing || !path) return
    const dt = Math.min(0.1, (now - lastFrame) / 1000)
    lastFrame = now
    metres = Math.min(path.length, metres + dt * flightSpeed(path))
    placeCamera(dt)
    if (metres >= path.length) {
      setPlaying(false)
      metres = 0
      report()
      overview(path.points, uphillBearing(path), 2200)
      return
    }
    raf = requestAnimationFrame(frame)
  }

  map.on('click', 'hit', (e) => {
    const id = e.features?.[0]?.properties.id
    if (id) events.onTrailTap(id)
  })
  // Grabbing the map takes over from the flight.
  map.on('dragstart', () => setPlaying(false))
  map.once('load', () => { report() })

  const longest = [...paths.values()].reduce((a, b) => (b.length > a.length ? b : a))
  overview([...paths.values()].flatMap(p => p.points), uphillBearing(longest), 3500)

  return {
    select(id) {
      const next = paths.get(id)
      if (!next) return
      setPlaying(false)
      path = next
      metres = 0
      const applyFocus = () => {
        for (const layer of ['casing', 'core']) map.setPaintProperty(layer, 'line-opacity', ['case', ['==', ['get', 'id'], id], 1, 0.5])
        report()
      }
      if (map.getLayer('core')) applyFocus()
      else map.once('styledata', applyFocus)
      overview(next.points, uphillBearing(next), 2200)
    },
    play: () => { if (path) setPlaying(true) },
    pause: () => setPlaying(false),
    seek(fraction) {
      if (!path) return
      metres = Math.max(0, Math.min(1, fraction)) * path.length
      if (playing) return report()
      camera = null
      map.stop()
      placeCamera(0)
    },
    destroy() {
      playing = false
      cancelAnimationFrame(raf)
      map.remove()
    },
  }
}
