// 3D renderer of the whole /map (MapLibre GL): ground, tracks, markers and camera. What to show
// comes in from useTerrainOverview; the 3D view of a single spot is terrainMap.ts.
import { AERIAL_REGIONS, aerialRegionsIn, aerialTile, clearWhite, hasAerialIn } from './aerialImagery'
import type { FlyableMap } from './flyHandlers'
import type { MarkerIconOptions } from './markerIcon'
import type { ViewBounds } from './markerPresentation'
import { EXAGGERATION, loadMapLibre, LOCALE, SKY, TERRAIN_COLOR } from './maplibre'
import { addGroundImages, GROUND_GLYPHS, GROUND_LABELS, GROUND_LAYERS, GROUND_LIGHT, GROUND_SOURCES, GROUND_URL, groundColors } from './paintedGround'
import { createSunLayer, type SunScene } from './sunLayer'
import { bindTouchTilt, bindTrackpad } from './terrainGestures'
import { visibleLabels, type LabelBox } from './terrainLabels'
import { clipToNearby, clusterZoomTarget, pitchFor, toLeafletZoom, toTerrainZoom, type MapCamera } from './terrainView'

export interface TerrainMarker {
  /** Same key = same marker: it is only rebuilt when it looks different. */
  key: string
  lat: number
  lng: number
  icon: Pick<MarkerIconOptions, 'html' | 'className' | 'iconSize' | 'iconAnchor'>
  /** Accessible name; needed with onTap. */
  label?: string
  onTap?(): void
}
export interface TerrainName { key: string; lat: number; lng: number; text: string; color: string; priority: number; note?: string; onTap(): void }
export interface TerrainLine { key: string; kind: 'trail' | 'tour'; difficulty: string | null; latlngs: [number, number][] }

export interface TerrainOverviewEvents {
  /** `settled` is false while the camera still moves. */
  onViewChange(settled: boolean): void
  /** The user grabs the map, by any gesture. */
  onGrab(): void
  onTilt(): void
  onLineTap(key: string): void
  /** Map tapped beside everything. */
  onGroundTap(): void
  /** True while no map picture or terrain arrives at all, e.g. offline. */
  onGroundMissing(missing: boolean): void
  /** Whether aerial photos would show in this view, switched on or not. */
  onPhotosAvailable(available: boolean): void
}

/** All zoom levels are the 2D map's. */
export interface TerrainOverviewHandle extends FlyableMap {
  camera(): MapCamera
  view(): ViewBounds
  fit(bounds: ViewBounds, maxZoom: number): void
  setMarkers(markers: readonly TerrainMarker[]): void
  setNames(names: readonly TerrainName[]): void
  setLines(lines: readonly TerrainLine[]): void
  setGrayscale(on: boolean): void
  /** Off until called: aerial photos instead of the map picture, where there are any. */
  setPhotos(on: boolean): void
  /** Sun and terrain shadow for one moment; null restores the normal look. */
  setSun(scene: SunScene | null): void
  openPopup(lat: number, lng: number, content: HTMLElement): void
  destroy(): void
}

const VIEW_CHANGE_MS = 250
/** MapLibre zoom. Further out, place names help more than photos; the sources go lower for the far end of a tilted view. */
const PHOTOS_FROM = 10.2
const MISSING_AFTER_ERRORS = 4
const RETRY_MS = 5000
const MAX_RETRY_MS = 60_000
/** A drag that ends on a marker is no tap. */
const TAP_SLOP_PX = 6

async function loadAerial(url: string, signal: AbortSignal) {
  const [id, z, x, y] = url.slice('aerial://'.length).split('/')
  const tile = aerialTile(id!, Number(z), Number(x), Number(y), window.devicePixelRatio > 1 ? 1024 : 512)
  if (!tile) return { data: new ArrayBuffer(0) }
  const res = await fetch(tile.url, { signal })
  if (!res.ok) throw new Error(`aerial tile: ${res.status}`)
  if (!tile.cutWhite) return { data: await res.arrayBuffer() }
  const photo = await createImageBitmap(await res.blob())
  const canvas = document.createElement('canvas')
  canvas.width = photo.width
  canvas.height = photo.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(photo, 0, 0)
  photo.close()
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  clearWhite(pixels.data, canvas.width)
  ctx.putImageData(pixels, 0, 0)
  return { data: await createImageBitmap(canvas) }
}

export async function createTerrainOverview(el: HTMLElement, start: MapCamera, events: TerrainOverviewEvents): Promise<TerrainOverviewHandle> {
  const ml = await loadMapLibre()
  ml.addProtocol('aerial', (req, abort) => loadAerial(req.url, abort.signal))
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const ms = (duration: number) => (reducedMotion ? 0 : duration)

  const collection = <T>(features: T[]) => ({ type: 'FeatureCollection' as const, features })
  const round = { 'line-cap': 'round' as const, 'line-join': 'round' as const }
  const isBlack = ['==', ['get', 'color'], TERRAIN_COLOR.black] as any
  // Thin lines from afar, or a trail centre is one blob of colour.
  const width = (far: number, near: number) => ['interpolate', ['linear'], ['zoom'], 10, far, 14, near] as any

  // Throws without WebGL; the caller shows the error state.
  const map = new ml.Map({
    container: el,
    center: [start.lng, start.lat],
    zoom: toTerrainZoom(start.zoom),
    bearing: start.bearing ?? 0,
    pitch: start.pitch ?? 0,
    minZoom: 2.5,
    maxZoom: toTerrainZoom(19),
    maxPitch: 75,
    pixelRatio: Math.min(window.devicePixelRatio, 2),
    attributionControl: false,
    locale: LOCALE,
    style: {
      version: 8,
      glyphs: GROUND_GLYPHS,
      // Draped layers are cached as textures: a colour fading in would be frozen half way.
      transition: { duration: 0, delay: 0 },
      sources: {
        ...GROUND_SOURCES,
        ...Object.fromEntries(AERIAL_REGIONS.map(r => [r.id, {
          type: 'raster' as const, tiles: [`aerial://${r.id}/{z}/{x}/{y}`], tileSize: 512, minzoom: 7, maxzoom: 18,
          bounds: [r.bounds.west, r.bounds.south, r.bounds.east, r.bounds.north] as [number, number, number, number],
          attribution: r.attribution,
        }])),
        lines: { type: 'geojson', data: collection([]) },
      },
      layers: [
        ...GROUND_LAYERS,
        ...AERIAL_REGIONS.map(r => ({
          id: r.id, type: 'raster' as const, source: r.id, minzoom: PHOTOS_FROM, layout: { visibility: 'none' as const },
          paint: {
            'raster-saturation': 0.1, 'raster-contrast': 0.08,
            'raster-opacity': ['interpolate', ['linear'], ['zoom'], PHOTOS_FROM, 0, PHOTOS_FROM + 0.8, 1] as any,
          },
        })),
        { id: 'tour-casing', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'tour'], layout: round, paint: { 'line-color': '#fff', 'line-width': width(2.5, 5), 'line-opacity': 0.7 } },
        { id: 'tours', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'tour'], paint: { 'line-color': '#37474f', 'line-width': width(1.5, 3), 'line-dasharray': [2.5, 1.5] } },
        { id: 'casing', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'trail'], layout: round, paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 14, ['case', isBlack, 10, 7.5]] as any } },
        { id: 'core', type: 'line', source: 'lines', filter: ['==', ['get', 'kind'], 'trail'], layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': width(2.5, 4.5) } },
        // Nearly invisible, wide enough for a finger.
        { id: 'hit', type: 'line', source: 'lines', paint: { 'line-color': '#000', 'line-width': 28, 'line-opacity': 0.01 } },
        ...GROUND_LABELS,
      ],
      terrain: { source: 'dem-terrain', exaggeration: EXAGGERATION },
      sky: SKY,
    },
  })
  map.addControl(new ml.AttributionControl({ compact: false }), 'bottom-right')
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'top-right')

  const camera = (): MapCamera => {
    const c = map.getCenter()
    return { lat: c.lat, lng: c.lng, zoom: toLeafletZoom(map.getZoom()), bearing: map.getBearing(), pitch: map.getPitch() }
  }
  const view = (): ViewBounds => {
    const b = map.getBounds()
    return clipToNearby(
      { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() },
      camera(), Math.max(el.clientWidth, el.clientHeight),
    )
  }

  // ── Ground ──
  let styled = false
  let shownRegions = ''
  let photos = false
  let photosAvailable = false
  function showRegions() {
    if (!styled) return
    const bounds = view()
    const available = map.getZoom() >= PHOTOS_FROM && hasAerialIn(bounds)
    if (available !== photosAvailable) events.onPhotosAvailable(photosAvailable = available)
    // Hidden layers load nothing.
    const regions = photos ? aerialRegionsIn(bounds) : new Set<string>()
    const key = [...regions].join()
    if (key === shownRegions) return
    shownRegions = key
    // A hidden layer also takes its credit line off the map.
    for (const r of AERIAL_REGIONS) map.setLayoutProperty(r.id, 'visibility', regions.has(r.id) ? 'visible' : 'none')
  }

  const failures = new Map<string, number>()
  let missing = false
  let retry: ReturnType<typeof setTimeout> | undefined
  let retryMs = RETRY_MS
  function reportGround() {
    const now = [...failures.values()].some(n => n >= MISSING_AFTER_ERRORS)
    if (now !== missing) events.onGroundMissing(missing = now)
    if (!missing) {
      clearTimeout(retry)
      retry = undefined
      retryMs = RETRY_MS
    } else if (navigator.onLine) retry ??= setTimeout(reloadGround, retryMs)
  }
  // MapLibre never asks again for a failed index, nor for a failed tile that stays in view.
  function reloadGround() {
    clearTimeout(retry)
    retry = undefined
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS)
    for (const [id, n] of failures) {
      if (!n) continue
      if (id === 'ground') map.getSource<any>(id)?.setUrl(GROUND_URL)
      else map.refreshTiles(id)
    }
  }
  const backOnline = () => { if (missing) reloadGround() }
  window.addEventListener('online', backOnline)
  const isGround = (id: unknown): id is string => typeof id === 'string' && id in GROUND_SOURCES
  map.on('error', (e) => {
    const { sourceId, error, tile } = e as typeof e & { sourceId?: string; tile?: unknown }
    if (isGround(sourceId)) {
      // No tile: the index of the vector tiles failed, so none of them will come.
      failures.set(sourceId, tile ? (failures.get(sourceId) ?? 0) + 1 : MISSING_AFTER_ERRORS)
      reportGround()
    } else if (!AERIAL_REGIONS.some(r => r.id === sourceId)) {
      // A missing photo just leaves the map below it.
      console.error('3D map', error)
    }
  })
  map.on('sourcedata', (e) => {
    const { sourceId, tile } = e as typeof e & { tile?: { state?: string } }
    if (!isGround(sourceId) || tile?.state !== 'loaded' || !failures.get(sourceId)) return
    failures.set(sourceId, 0)
    reportGround()
  })

  // ── Markers ──
  interface Shown { marker: { remove(): unknown }; look: string; tap?: () => void }
  const shown = new Map<string, Shown>()

  function tappable(button: HTMLButtonElement, entry: Shown) {
    let from: { x: number; y: number } | null = null
    button.type = 'button'
    button.addEventListener('pointerdown', (e) => { from = { x: e.clientX, y: e.clientY } })
    button.addEventListener('click', (e) => {
      e.stopPropagation()
      const dragged = e.detail > 0 && from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP_SLOP_PX
      if (!dragged) entry.tap?.()
    })
  }

  /** Brings `kept` in line with `wanted`; unchanged ones keep their element, focus and animation. */
  function sync<T extends { key: string; onTap?(): void }>(
    kept: Map<string, Shown>, wanted: readonly T[], look: (item: T) => string, build: (item: T, entry: Shown) => Shown['marker'],
  ) {
    const keys = new Set(wanted.map(w => w.key))
    for (const [key, entry] of kept) {
      if (keys.has(key)) continue
      entry.marker.remove()
      kept.delete(key)
    }
    for (const item of wanted) {
      const signature = look(item)
      const old = kept.get(item.key)
      if (old?.look === signature) {
        old.tap = item.onTap
        continue
      }
      old?.marker.remove()
      const entry = { look: signature, tap: item.onTap } as Shown
      entry.marker = build(item, entry)
      kept.set(item.key, entry)
    }
  }

  function buildMarker(m: TerrainMarker, entry: Shown) {
    // MapLibre writes opacity on its own element, so the icon's classes go on an inner one.
    const holder = document.createElement('div')
    const icon = document.createElement(m.onTap ? 'button' : 'div')
    icon.className = `terrain-marker ${m.icon.className}`
    icon.innerHTML = m.icon.html
    icon.style.width = `${m.icon.iconSize[0]}px`
    icon.style.height = `${m.icon.iconSize[1]}px`
    if (m.label) {
      icon.setAttribute('aria-label', m.label)
      icon.title = m.label
    }
    if (icon instanceof HTMLButtonElement) tappable(icon, entry)
    else holder.style.pointerEvents = 'none'
    holder.append(icon)
    return new ml.Marker({
      element: holder, anchor: 'top-left', offset: [-m.icon.iconAnchor[0], -m.icon.iconAnchor[1]], opacityWhenCovered: '0.25',
    }).setLngLat([m.lng, m.lat]).addTo(map)
  }

  // ── Trail names on a pole ──
  const names = new Map<string, Shown & { chip: HTMLElement; priority: number }>()
  let lastLayout = 0
  function layoutNames() {
    lastLayout = performance.now()
    if (!names.size) return
    const box = (id: string, e: HTMLElement, priority: number): LabelBox => {
      const r = e.getBoundingClientRect()
      return { id, x: r.x, y: r.y, width: r.width, height: r.height, priority }
    }
    // Pins are never hidden, so names give way to them.
    const pins = [...el.querySelectorAll<HTMLElement>('button.terrain-marker')].map((e, i) => box(`pin ${i}`, e, Infinity))
    const show = visibleLabels([...pins, ...[...names].map(([key, n]) => box(key, n.chip, n.priority))])
    for (const [key, { chip }] of names) chip.classList.toggle('is-hidden', !show.has(key))
  }

  // ── Camera ──
  let lastChange = 0
  map.on('move', () => {
    const now = performance.now()
    if (now - lastLayout > 200) layoutNames()
    if (now - lastChange < VIEW_CHANGE_MS) return
    lastChange = now
    showRegions()
    events.onViewChange(false)
  })
  function settled() { showRegions(); events.onViewChange(true); layoutNames() }
  // A tilt ends a move with every step; only its last one counts.
  map.on('moveend', (e) => { if (!(e as { tilting?: boolean }).tilting) settled() })
  map.on('movestart', (e) => { if ((e as { originalEvent?: Event }).originalEvent) events.onGrab() })
  map.once('style.load', () => { styled = true; addGroundImages(map); showRegions(); if (grayscale) applyGrayscale(); applyLines(); applySun() })
  // Heights arrive after the first layout and move the names.
  map.on('idle', layoutNames)

  const lineAt = (point: { x: number; y: number }) =>
    (styled ? map.queryRenderedFeatures([point.x, point.y], { layers: ['hit'] })[0]?.properties.key as string | undefined : undefined)
  map.on('click', (e) => {
    const key = lineAt(e.point)
    if (key) events.onLineTap(key)
    else events.onGroundTap()
  })
  map.on('mouseenter', 'hit', () => { map.getCanvas().style.cursor = 'pointer' })
  map.on('mouseleave', 'hit', () => { map.getCanvas().style.cursor = '' })

  const unbindTrackpad = bindTrackpad(map.getCanvasContainer(), {
    rotate: degrees => map.jumpTo({ bearing: map.getBearing() + degrees }),
    zoom: () => {}, // only asked for when the page shares the scrolling
    sharesScroll: () => false,
  })
  map.touchPitch.disable()
  const unbindTilt = bindTouchTilt(map.getCanvasContainer(), {
    start: () => { map.stop() },
    tilt(degrees) {
      map.setPitch(map.getPitch() + degrees, { tilting: true })
      events.onGrab()
      events.onTilt()
    },
    end: settled,
    enabled: () => true,
  })

  let lines: readonly TerrainLine[] = []
  function applyLines() {
    map.getSource<any>('lines')?.setData(collection(lines.map(l => ({
      type: 'Feature' as const,
      properties: { key: l.key, kind: l.kind, color: TERRAIN_COLOR[l.difficulty ?? ''] ?? '#888888' },
      geometry: { type: 'LineString' as const, coordinates: l.latlngs.map(([lat, lng]) => [lng, lat]) },
    }))))
  }
  let grayscale = false
  function applyGrayscale() {
    for (const { layer, property, value } of groundColors(grayscale)) map.setPaintProperty(layer, property as any, value as any)
  }

  let sunScene: SunScene | null = null
  const sun = createSunLayer(map, {
    below: 'tour-casing',
    replaceLines(ids) {
      const plain = ['all', ['==', ['get', 'kind'], 'trail'], ['!', ['in', ['get', 'key'], ['literal', ids]]]] as any
      for (const layer of ['casing', 'core']) map.setFilter(layer, plain)
    },
    lineWidth: px => width(px * 0.55, px),
  })
  function applySun() {
    if (sunScene) sun.show(sunScene)
    else sun.hide()
    // Its light always comes from the same side and would contradict the sun.
    for (const layer of GROUND_LIGHT) map.setLayoutProperty(layer, 'visibility', sunScene ? 'none' : 'visible')
  }

  // Coming from the flat map: tilt up, so the first thing to see is the relief.
  if (start.pitch === undefined) map.easeTo({ pitch: pitchFor(start.zoom), duration: ms(1600) })

  let popup: { remove(): unknown } | null = null

  return {
    camera,
    view,
    flyTo([lat, lng], zoom, options) {
      map.flyTo({ center: [lng, lat], zoom: toTerrainZoom(zoom), pitch: pitchFor(zoom), duration: ms((options?.duration ?? 1.2) * 1000) })
    },
    fit(b, maxZoom) {
      const fit = map.cameraForBounds([[b.west, b.south], [b.east, b.north]], { padding: 70, maxZoom: toTerrainZoom(maxZoom), bearing: map.getBearing() })
      const zoom = clusterZoomTarget(fit?.zoom !== undefined ? toLeafletZoom(fit.zoom) : undefined, toLeafletZoom(map.getZoom()), maxZoom)
      const center = fit?.center ?? [(b.west + b.east) / 2, (b.south + b.north) / 2]
      map.easeTo({ ...fit, center, zoom: toTerrainZoom(zoom), pitch: pitchFor(zoom), duration: ms(900) })
    },
    setMarkers(markers) {
      sync(shown, markers, m => [m.lat, m.lng, m.icon.className, m.icon.html, !!m.onTap].join('|'), buildMarker)
    },
    setNames(wanted) {
      sync(names, wanted, n => [n.lat, n.lng, n.text, n.color].join('|'), (n, entry) => {
        const holder = document.createElement('div')
        const chip = document.createElement('button')
        chip.className = 'terrain-name is-hidden'
        chip.textContent = n.text
        chip.style.setProperty('--name-color', n.color)
        tappable(chip, entry)
        holder.append(chip)
        Object.assign(entry, { chip, priority: n.priority })
        return new ml.Marker({ element: holder, anchor: 'bottom', opacityWhenCovered: '0.25' }).setLngLat([n.lng, n.lat]).addTo(map)
      })
      for (const { key, note } of wanted) {
        const { chip } = names.get(key)!
        if ((chip.dataset.note ?? '') === (note ?? '')) continue
        chip.dataset.note = note ?? ''
        chip.querySelector('.terrain-note')?.remove()
        if (!note) continue
        const line = document.createElement('span')
        line.className = 'terrain-note'
        line.textContent = note
        chip.append(line)
      }
      layoutNames()
    },
    setLines(next) {
      lines = next
      if (styled) applyLines()
    },
    setGrayscale(on) {
      if (on === grayscale) return
      grayscale = on
      if (styled) applyGrayscale()
    },
    setPhotos(on) {
      photos = on
      showRegions()
    },
    setSun(scene) {
      sunScene = scene
      if (styled) applySun()
    },
    openPopup(lat, lng, content) {
      popup?.remove()
      popup = new ml.Popup({ offset: 20, maxWidth: '290px' }).setLngLat([lng, lat]).setDOMContent(content).addTo(map)
    },
    destroy() {
      clearTimeout(retry)
      window.removeEventListener('online', backOnline)
      unbindTrackpad()
      unbindTilt()
      map.remove()
    },
  }
}
