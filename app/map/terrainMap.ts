// 3D terrain renderer for one spot (MapLibre GL). Owns the map instance and the flight loop;
// the component around it owns the UI. maplibre-gl (~1.5 MB) loads inside createTerrainMap,
// only when someone opens the 3D view.
import type { AerialImagery } from './aerialImagery'
import { DEM_SOURCE, EXAGGERATION, loadMapLibre, LOCALE, SKY, TERRAIN_COLOR } from './maplibre'
import { parkingIconOptions } from './markerIcon'
import { bindTouchTilt, bindTrackpad } from './terrainGestures'
import { visibleLabels, type LabelBox } from './terrainLabels'
import { createSunLayer, type SunScene } from './sunLayer'
import { DIFF_COLOR, TOUR_COLOR } from './trailTooltip'
import {
  buildFlightPath, cameraTime, chaseCamera, flightSpeed, pointAt, smoothTrack, uphillBearing,
  type ChaseState, type FlightPath, type TrackPoint,
} from './trailFlight'

export interface TerrainTrack { id: string; kind: 'trail' | 'tour'; name: string; difficulty: string | null; points: TrackPoint[] }
export interface TerrainInput { tracks: TerrainTrack[]; parking: { lat: number; lng: number; name?: string }[]; imagery: AerialImagery }
export interface TerrainEvents {
  /** fraction 0–1 along the selected track, altitude in metres. */
  onProgress(fraction: number, altitude: number): void
  onPlaying(playing: boolean): void
  onTrackTap(id: string): void
  onTilt(): void
}
export interface TerrainHandle {
  /** null goes back to the overview of all tracks. */
  select(id: string | null): void
  lookAt(lat: number, lng: number): void
  play(): void
  pause(): void
  seek(fraction: number): void
  /** Multiplies the default flight speed. */
  setTempo(factor: number): void
  rotate(degrees: number): void
  /** Fullscreen: one finger and plain scrolling move the map instead of the page. */
  setFullscreen(on: boolean): void
  /** Sun and terrain shadow for one moment; null restores the normal look. */
  setSun(scene: SunScene | null): void
  destroy(): void
}

export async function createTerrainMap(el: HTMLElement, input: TerrainInput, events: TerrainEvents): Promise<TerrainHandle> {
  const ml = await loadMapLibre()

  const paths = new Map(input.tracks.map(t => [t.id, buildFlightPath(smoothTrack(t.points))]))
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const trails = input.tracks.filter(t => t.kind === 'trail')
  const tours = input.tracks.filter(t => t.kind === 'tour')

  const line = (points: TrackPoint[], properties: Record<string, string> = {}) => ({
    type: 'Feature' as const, properties,
    geometry: { type: 'LineString' as const, coordinates: points.map(([lat, lng]) => [lng, lat]) },
  })
  const collection = <T>(features: T[]) => ({ type: 'FeatureCollection' as const, features })
  const round = { 'line-cap': 'round' as const, 'line-join': 'round' as const }
  const isBlack = ['==', ['get', 'color'], TERRAIN_COLOR.black] as any

  const first = input.tracks[0]!.points[0]!
  // Throws without WebGL; the caller shows the error state.
  const map = new ml.Map({
    container: el,
    center: [first[1], first[0]],
    zoom: 12.5,
    pitch: 30,
    maxPitch: 82,
    pixelRatio: Math.min(window.devicePixelRatio, 2),
    attributionControl: false,
    cooperativeGestures: true,
    locale: {
      ...LOCALE,
      'CooperativeGesturesHandler.WindowsHelpText': 'Zum Zoomen Strg + Scrollen',
      'CooperativeGesturesHandler.MacHelpText': 'Zum Zoomen ⌘ + Scrollen, seitlich wischen zum Drehen',
      'CooperativeGesturesHandler.MobileHelpText': 'Karte mit zwei Fingern bewegen',
    },
    style: {
      version: 8,
      sources: {
        dem: DEM_SOURCE,
        aerial: {
          type: 'raster', tiles: [input.imagery.tileUrl(window.devicePixelRatio > 1 ? 1024 : 512)],
          tileSize: 512, minzoom: 9, maxzoom: 18, attribution: input.imagery.attribution,
        },
        tours: { type: 'geojson', data: collection(tours.map(t => line(paths.get(t.id)!.points, { id: t.id }))) },
        trails: {
          type: 'geojson',
          data: collection(trails.map(t => line(paths.get(t.id)!.points, { id: t.id, color: TERRAIN_COLOR[t.difficulty ?? ''] ?? '#888888' }))),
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
      sky: SKY,
    },
  })
  map.addControl(new ml.AttributionControl({ compact: false }), 'top-left')
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'top-right')

  for (const lot of input.parking) {
    const el = document.createElement('div')
    el.innerHTML = parkingIconOptions().html
    if (lot.name) el.title = lot.name
    new ml.Marker({ element: el, opacityWhenCovered: '0' }).setLngLat([lot.lng, lot.lat]).addTo(map)
  }

  // Floating names on a pole at the middle of each track.
  const labels = input.tracks.map((t) => {
    const p = paths.get(t.id)!
    const [lat, lng] = pointAt(p, p.length / 2)
    const el = document.createElement('div')
    const chip = document.createElement('button')
    chip.type = 'button'
    chip.className = 'terrain-label'
    chip.textContent = t.name
    chip.dataset.label = t.id
    chip.style.setProperty('--ttr-color', t.kind === 'tour' ? TOUR_COLOR : DIFF_COLOR[t.difficulty ?? ''] ?? TERRAIN_COLOR.black!)
    chip.addEventListener('click', (e) => { e.stopPropagation(); events.onTrackTap(t.id) })
    el.append(chip)
    new ml.Marker({ element: el, anchor: 'bottom', opacityWhenCovered: '0.25' }).setLngLat([lng, lat]).addTo(map)
    return { id: t.id, chip, weight: p.length + (t.kind === 'trail' ? 1e6 : 0) }
  })
  const sun = createSunLayer(map, {
    below: 'tours',
    replaceLines(ids) {
      for (const layer of ['glow', 'casing', 'core']) map.setLayoutProperty(layer, 'visibility', ids.length ? 'none' : 'visible')
    },
  })
  let selectedId: string | null = null
  let sunOn = false
  let lastLayout = 0
  function layoutLabels() {
    lastLayout = performance.now()
    const boxes: LabelBox[] = labels.map(({ id, chip, weight }) => {
      const r = chip.getBoundingClientRect()
      return { id, x: r.x, y: r.y, width: r.width, height: r.height, priority: id === selectedId ? Infinity : weight }
    })
    const show = visibleLabels(boxes)
    for (const { id, chip } of labels) {
      chip.classList.toggle('is-hidden', !show.has(id))
      chip.setAttribute('aria-pressed', String(id === selectedId))
    }
  }
  map.on('move', () => { if (performance.now() - lastLayout > 200) layoutLabels() })
  // A tilt ends a move with every step; only its last one counts.
  map.on('moveend', (e) => { if (!(e as { tilting?: boolean }).tilting) layoutLabels() })
  map.once('idle', layoutLabels)

  let path: FlightPath | null = null
  let tempo = 1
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
    // Room for the name chips above and the ride card below, which weigh more on the small inline map.
    // The sun control stacks on top of the card.
    const [card, share] = sunOn ? [350, 0.5] : [230, 0.36]
    const padding = { top: Math.min(130, el.clientHeight * 0.2), bottom: Math.min(card, el.clientHeight * share), left: 36, right: 48 }
    const bounds = new ml.LngLatBounds()
    for (const [lat, lng] of points) bounds.extend([lng, lat])
    const fit = map.cameraForBounds(bounds, { pitch: 62, bearing, maxZoom: 16, padding })
    // The tilt leaves the fitted box loose; a little closer still keeps the ends in view.
    if (fit) map.easeTo({ ...fit, zoom: Math.min(16, (fit.zoom ?? 12) + 0.35), pitch: 62, duration: reducedMotion ? 0 : duration })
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
    const speed = flightSpeed(path) * tempo
    metres = Math.min(path.length, metres + dt * speed)
    placeCamera(cameraTime(dt, speed))
    if (metres >= path.length) {
      setPlaying(false)
      metres = 0
      report()
      overview(path.points, uphillBearing(path), 2200)
      return
    }
    raf = requestAnimationFrame(frame)
  }

  map.on('click', (e) => {
    const id = map.queryRenderedFeatures(e.point, { layers: ['hit', 'tours'] })[0]?.properties.id
    if (id) events.onTrackTap(id)
  })
  // Grabbing the map takes over from the flight.
  map.on('dragstart', () => setPlaying(false))
  map.once('load', () => { report() })

  function rotate(degrees: number, duration = 0) {
    setPlaying(false)
    map.easeTo({ bearing: map.getBearing() + degrees, duration: reducedMotion ? 0 : duration })
  }
  const unbindTrackpad = bindTrackpad(map.getCanvasContainer(), {
    rotate,
    zoom(levels, at) {
      setPlaying(false)
      const box = map.getCanvas().getBoundingClientRect()
      map.easeTo({ zoom: map.getZoom() + levels, around: map.unproject([at.clientX - box.x, at.clientY - box.y]), duration: 0 })
    },
    sharesScroll: () => map.cooperativeGestures.isEnabled(),
  })
  const unbindTilt = bindTouchTilt(map.getCanvasContainer(), {
    start() {
      setPlaying(false)
      map.stop()
    },
    tilt(degrees) {
      map.setPitch(map.getPitch() + degrees, { tilting: true })
      events.onTilt()
    },
    end: layoutLabels,
    enabled: () => !map.cooperativeGestures.isEnabled(),
  })

  // Framed by the trails: a 20 km tour would push them into the distance.
  const framed = (trails.length ? trails : tours).map(t => paths.get(t.id)!)
  const longest = framed.reduce((a, b) => (b.length > a.length ? b : a))
  const showOverview = (duration: number) =>
    (path ? overview(path.points, uphillBearing(path), duration) : overview(framed.flatMap(p => p.points), uphillBearing(longest), duration))
  showOverview(3500)

  function applyFocus() {
    const isSelected = ['==', ['get', 'id'], selectedId ?? ''] as any
    for (const layer of ['casing', 'core']) map.setPaintProperty(layer, 'line-opacity', selectedId ? ['case', isSelected, 1, 0.5] : 1)
    map.setPaintProperty('tours', 'line-opacity', ['case', isSelected, 1, 0.55])
    map.setPaintProperty('tours', 'line-width', ['case', isSelected, 5, 2])
    sun.select(selectedId)
    layoutLabels()
  }

  function labelShares(scene: SunScene | null) {
    for (const { id, chip } of labels) {
      const share = scene?.tracks.find(t => t.id === id)?.share
      let line = chip.querySelector('.terrain-share')
      if (share == null) { line?.remove(); continue }
      if (!line) {
        line = document.createElement('span')
        line.className = 'terrain-share'
        chip.append(line)
      }
      line.textContent = `${share} % Sonne`
    }
  }

  return {
    setSun(scene) {
      sunOn = !!scene
      const apply = () => {
        if (scene) sun.show(scene)
        else sun.hide()
        labelShares(scene)
        layoutLabels()
      }
      // Frames only arrive long after load; the guard covers a very fast cache hit.
      if (map.getLayer('core')) apply()
      else map.once('load', apply)
    },
    select(id) {
      const next = id ? paths.get(id) : null
      if (next === undefined) return
      setPlaying(false)
      selectedId = id
      path = next
      metres = 0
      const apply = () => {
        applyFocus()
        if (path) report()
        else map.getSource<any>('rider')?.setData(collection([]))
      }
      if (map.getLayer('core')) apply()
      else map.once('styledata', apply)
      showOverview(1800)
    },
    lookAt(lat, lng) {
      setPlaying(false)
      map.easeTo({ center: [lng, lat], zoom: 16, pitch: 60, duration: reducedMotion ? 0 : 1800 })
    },
    setTempo: (factor) => { tempo = factor },
    rotate: degrees => rotate(degrees, 500),
    setFullscreen(on) {
      if (on) {
        map.cooperativeGestures.disable()
        map.touchPitch.disable()
      } else {
        map.cooperativeGestures.enable()
        map.touchPitch.enable()
      }
      map.resize()
      if (!playing) showOverview(900)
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
      unbindTrackpad()
      unbindTilt()
      map.remove()
    },
  }
}
