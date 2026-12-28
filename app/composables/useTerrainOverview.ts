import { computed, onBeforeUnmount, onMounted, ref, toRef, watch, type Ref } from 'vue'
import { useSunMode } from '~/composables/useSunMode'
import type { Trail } from '~/types/Trail'
import { createMapFlyers } from '~/map/flyHandlers'
import { gpxOverview, type OverviewLine } from '~/map/gpxOverview'
import { GPX_ZOOM_THRESHOLD } from '~/map/gpxZoomThreshold'
import { markerIconOptions, parkingIconOptions, trailStatusBadgeOptions } from '~/map/markerIcon'
import { clusterLevels, markerPins, pinIconOptions, soilChips, type PinView, type ViewBounds } from '~/map/markerPresentation'
import { clusterDonutHtml } from '~/map/soilBadge'
import type { SpotLayerCache } from '~/map/spotLayerCache'
import { createTerrainOverview, type TerrainMarker, type TerrainOverviewHandle } from '~/map/terrainOverview'
import {
  boundsOf, clipToNearby, clusterBubble, clusterPins, clusterZoomLevel, contains, covers, expandBounds, kmAcross, overlaps, showsTracks, spotsNearView, type MapCamera, type PinCluster,
} from '~/map/terrainView'
import { buildTrailStatusContent, createTrailStatusSheet } from '~/map/trailStatusSheet'
import { DIFF_COLOR, TOUR_COLOR } from '~/map/trailTooltip'
import { registerBackHandler } from '~/utils/nativeBack'
import { isDesktopViewport } from '~/utils/viewport'

/** Names need room; from further out they would only cover the trails. */
const NAMES_FROM_ZOOM = 12.5
const MAX_NAMES = 60
/** Further out the height cells get so coarse that ridges, and their shadows, vanish. Below 12, where the search lands. */
const SUN_FROM_ZOOM = 11.5
/** Lit area around the centre in screen sizes, and how much of it must stay on hand before the next calculation. */
const SUN_SCREENS = 0.7
const SUN_SCREENS_NEEDED = 0.45
const SUN_MAX_CELLS = 1_500_000

interface Options {
  start: MapCamera
  layerCache: SpotLayerCache
  navigateToSpot(spot: Trail, hash?: string): unknown
  leave(): void
  onGrab(): void
}

/** The 3D twin of useTrailMap: feeds the stores into the MapLibre overview of /map. */
export function useTerrainOverview(mapEl: Ref<HTMLElement | null>, { start, layerCache, navigateToSpot, leave, onGrab }: Options) {
  const trailsStore = useTrailsStore()
  const filtersStore = useFiltersStore()
  const soilStore = useSoilRadarStore()
  const mapStore = useMapStore()

  const ready = ref(false)
  const failed = ref(false)
  const groundMissing = ref(false)
  const photosAvailable = ref(false)
  const tilted = ref(false)
  let handle: TerrainOverviewHandle | null = null
  let destroyed = false
  const statusSheet = createTrailStatusSheet()

  const visible = computed(() => filtersStore.apply(trailsStore.all))
  const pins = computed(() => markerPins(visible.value, soilStore))

  // Clusters depend on the zoom level only, so panning reuses them.
  let clustered: { pins: PinView[]; zoom: number; result: PinCluster<PinView>[] } | null = null
  function clustersAt(zoom: number) {
    if (clustered?.pins !== pins.value || clustered.zoom !== zoom) {
      clustered = { pins: pins.value, zoom, result: clusterPins(pins.value, zoom) }
    }
    return clustered.result
  }

  const pinMarker = (pin: PinView): TerrainMarker => ({
    key: `pin ${pin.trail?.id ?? `${pin.lat},${pin.lon}`}`, lat: pin.lat, lng: pin.lon, icon: pinIconOptions(pin),
    ...(pin.trail && { label: pin.trail.name, onTap: () => navigateToSpot(pin.trail!) }),
  })

  function clusterMarker({ pins: members, lat, lon }: PinCluster<PinView>): TerrainMarker {
    if (members.length === 1) return pinMarker(members[0]!)
    const levels = clusterLevels(members, soilStore.enabled)
    return {
      key: `cluster ${lat},${lon}`, lat, lng: lon,
      icon: {
        ...(levels ? { html: clusterDonutHtml(levels), className: 'soil-cluster' } : clusterBubble(members.length)),
        iconSize: [44, 44], iconAnchor: [22, 22],
      },
      label: `${members.length} Spots, vergrößern`,
      onTap: () => handle?.fit(boundsOf(members), GPX_ZOOM_THRESHOLD + 1),
    }
  }

  // ── Zoomed in: tracks, names, parking ──
  interface Track { key: string; line: OverviewLine; lat: number; lng: number; reach: number; box: ViewBounds }
  let tracks: Track[] = []
  let tracksOf = ''
  function drawTracks(spots: Trail[], lines: OverviewLine[]) {
    const key = spots.filter(s => layerCache.gpx.has(s.id)).map(s => s.id).sort().join()
    if (key === tracksOf) return
    tracksOf = key
    const count = new Map<string, number>()
    tracks = lines.filter(l => l.latlngs.length > 1).map((line) => {
      // Counted per spot: a track keeps its key when other spots come and go.
      const i = count.get(line.spot.id) ?? 0
      count.set(line.spot.id, i + 1)
      const [lat, lng] = line.latlngs[Math.floor(line.latlngs.length / 2)]!
      const box = boundsOf(line.latlngs.map(([a, b]) => ({ lat: a, lon: b })))
      return { key: `${line.spot.id} ${i}`, line, lat, lng, reach: Math.hypot(box.north - box.south, box.east - box.west), box }
    })
    handle!.setLines(tracks.map(({ key: k, line }) => ({ key: k, kind: line.kind, difficulty: line.difficulty, latlngs: line.latlngs })))
  }

  function showStatus(badge: ReturnType<typeof gpxOverview>['badges'][number]) {
    if (isDesktopViewport()) handle!.openPopup(badge.latlng[0], badge.latlng[1], buildTrailStatusContent(badge.status, badge.spot.name))
    else statusSheet.open(badge.status, badge.spot.name)
  }

  function showNames(camera: MapCamera, view: ViewBounds) {
    handle!.setNames(camera.zoom < NAMES_FROM_ZOOM ? [] : tracks
      .filter(t => contains(view, t.lat, t.lng))
      .map(t => ({
        key: t.key, lat: t.lat, lng: t.lng, text: t.line.name,
        color: t.line.kind === 'tour' ? TOUR_COLOR : DIFF_COLOR[t.line.difficulty ?? ''] ?? '#1a1a1a',
        priority: t.reach + (t.line.kind === 'trail' ? 1000 : 0),
        ...(t.key in sun.shares.value && { note: `${sun.shares.value[t.key]} % Sonne` }),
        onTap: () => navigateToSpot(t.line.spot),
      }))
      .sort((a, b) => b.priority - a.priority)
      .slice(0, MAX_NAMES))
  }

  function spotMarkers(camera: MapCamera): TerrainMarker[] {
    const view = handle!.view()
    const near = spotsNearView(visible.value, view, camera)
    const overview = gpxOverview(near, layerCache.gpx, layerCache.parking, new Date())
    drawTracks(near, overview.lines)
    showNames(camera, view)
    return [
      ...overview.parking.filter(p => contains(view, p.lat, p.lng)).map(p => ({
        key: `parking ${p.lat},${p.lng}`, lat: p.lat, lng: p.lng, icon: parkingIconOptions(),
        label: `Parkplatz: ${p.spot.name}`, onTap: () => navigateToSpot(p.spot, '#parking'),
      })),
      // Plain pins as in 2D: the soil chip already carries the verdict here.
      ...overview.pins.map(s => ({
        key: `pin ${s.id}`, lat: s.latitude, lng: s.longitude, icon: markerIconOptions(s.type, s.approved),
        label: s.name, onTap: () => navigateToSpot(s),
      })),
      ...soilChips(visible.value, soilStore, view).map(c => ({ key: `soil ${c.lat},${c.lon}`, lat: c.lat, lng: c.lon, icon: c.icon })),
      ...overview.badges.map(b => ({
        key: `status ${b.latlng}`, lat: b.latlng[0], lng: b.latlng[1], icon: trailStatusBadgeOptions(b.status.state),
        label: `${b.spot.name}: ${b.status.title ?? 'Hinweis'}`, onTap: () => showStatus(b),
      })),
    ]
  }

  function overviewMarkers(camera: MapCamera): TerrainMarker[] {
    drawTracks([], [])
    handle!.setNames([])
    const screen = handle!.view()
    // A little beyond the edge, so panning doesn't uncover an empty strip.
    const view = expandBounds(screen, (screen.north - screen.south) * 20)
    const zoom = clusterZoomLevel(camera.zoom)
    const clusters = filtersStore.useCluster ? clustersAt(zoom) : pins.value.map(p => ({ pins: [p], lat: p.lat, lon: p.lon }))
    return clusters.filter(c => contains(view, c.lat, c.lon)).map(clusterMarker)
  }

  function refresh() {
    if (!handle || destroyed) return
    const camera = handle.camera()
    mapStore.terrainCamera = camera
    const markers = showsTracks(camera.zoom) ? spotMarkers(camera) : overviewMarkers(camera)
    const here = mapStore.userLocation
    if (here) markers.push({ key: 'me', lat: here[0], lng: here[1], icon: { html: '<div class="terrain-me"></div>', className: '', iconSize: [22, 22], iconAnchor: [11, 11] } })
    handle.setMarkers(markers)
  }

  /** Fetches what a resting camera needs; a failure is retried on the next move. */
  async function loadTracks() {
    if (!handle || destroyed) return
    const camera = handle.camera()
    if (!showsTracks(camera.zoom)) return
    try {
      if (await layerCache.load(spotsNearView(visible.value, handle.view(), camera))) refresh()
    } catch (err) {
      console.warn('3D map: tracks not loaded', err)
    }
  }

  // ── Sun ──
  /** What the view shows near its centre; `reserve` (in screens) reaches past the screen edge, so a small pan stays inside. */
  function sunArea(screens: number, reserve = 0) {
    const camera = handle!.camera()
    const px = Math.max(mapEl.value!.clientWidth, mapEl.value!.clientHeight)
    return clipToNearby(expandBounds(handle!.view(), kmAcross(camera, px) * reserve), camera, px, screens)
  }
  let lit: { area: ViewBounds; zoom: number; tracks: string } | null = null
  const sunTracks = (area: ViewBounds) => tracks.filter(t => overlaps(area, t.box))
  const keysOf = (list: Track[]) => list.map(t => t.key).sort().join()

  const sun = useSunMode(() => {
    const { zoom } = handle!.camera()
    const area = sunArea(SUN_SCREENS, SUN_SCREENS - SUN_SCREENS_NEEDED)
    const near = sunTracks(area)
    const tooFar = zoom < SUN_FROM_ZOOM
    lit = tooFar ? null : { area, zoom, tracks: keysOf(near) }
    return {
      tooFar, maxCells: SUN_MAX_CELLS,
      area: [[area.south, area.west], [area.north, area.east]],
      tracks: near.map(t => ({ id: t.key, kind: t.line.kind, points: t.line.points })),
    }
  }, (scene) => {
    if (!handle) return
    handle.setSun(scene)
    if (showsTracks(handle.camera().zoom)) showNames(handle.camera(), handle.view())
  }, toRef(mapStore, 'terrainSun'))

  /** Calculates again only where the last calculation no longer fits the view. */
  function updateSun() {
    if (!handle || destroyed || !sun.on.value) return
    const { zoom } = handle.camera()
    const fits = zoom < SUN_FROM_ZOOM
      ? sun.status.value === 'far'
      : lit && sun.status.value !== 'error' && zoom < lit.zoom + 1
        && covers(lit.area, sunArea(SUN_SCREENS_NEEDED)) && keysOf(sunTracks(lit.area)) === lit.tracks
    if (!fits) sun.restart()
  }
  /** Tracks first, so one calculation covers them too. */
  async function settle() {
    await loadTracks()
    updateSun()
  }

  const flyers = createMapFlyers(
    { flyTo: (...args) => handle?.flyTo(...args) },
    id => trailsStore.all.find(t => t.id === id),
  )

  watch([pins, () => filtersStore.useCluster, () => mapStore.userLocation], () => { refresh(); void settle() })
  watch(() => filtersStore.grayscaleMap, on => handle?.setGrayscale(on))
  watch(() => mapStore.terrainPhotos, on => handle?.setPhotos(on))

  const unregisterBack = registerBackHandler(() => {
    if (statusSheet.isOpen) statusSheet.close()
    else leave()
    return true
  })

  onMounted(async () => {
    try {
      const h = await createTerrainOverview(mapEl.value!, start, {
        onViewChange: (settled) => { refresh(); if (settled) void settle() },
        onGrab,
        onTilt: () => { tilted.value = true },
        onLineTap: (key) => {
          const track = tracks.find(t => t.key === key)
          if (track) navigateToSpot(track.line.spot)
        },
        onGroundTap: () => { if (statusSheet.isOpen) statusSheet.close() },
        onGroundMissing: (missing) => { groundMissing.value = missing },
        onPhotosAvailable: (available) => { photosAvailable.value = available },
      })
      if (destroyed) return h.destroy()
      handle = h
      h.setGrayscale(filtersStore.grayscaleMap)
      h.setPhotos(mapStore.terrainPhotos)
      refresh()
      void settle()
      ready.value = true
    } catch (err) {
      console.error('3D map failed', err)
      if (!destroyed) failed.value = true
    }
  })

  onBeforeUnmount(() => {
    destroyed = true
    unregisterBack()
    statusSheet.close()
    handle?.destroy()
    handle = null
  })

  return { ready, failed, groundMissing, photosAvailable, tilted, flyers, sun }
}
