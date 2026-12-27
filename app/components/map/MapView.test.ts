// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed, reactive, ref, watch, watchEffect, nextTick } from 'vue'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import type { Trail } from '~/types/Trail'
import type { TerrainLine, TerrainMarker, TerrainName, TerrainOverviewEvents } from '~/map/terrainOverview'
import type { MapCamera } from '~/map/terrainView'

vi.stubGlobal('defineStore', defineStore)
vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)

// WebGL needs a real browser: only the renderer is faked, everything that feeds it is real.
let events: TerrainOverviewEvents
let camera: MapCamera
/** Half the height and width of the visible area, in degrees. */
let reach = 1
const drawn = { markers: [] as readonly TerrainMarker[], names: [] as readonly TerrainName[], lines: [] as readonly TerrainLine[] }
const renderer = {
  setSun: vi.fn(), flyTo: vi.fn(), fit: vi.fn(), setGrayscale: vi.fn(), setPhotos: vi.fn(), openPopup: vi.fn(), destroy: vi.fn(),
  setMarkers: (m: readonly TerrainMarker[]) => { drawn.markers = m },
  setNames: (n: readonly TerrainName[]) => { drawn.names = n },
  setLines: (l: readonly TerrainLine[]) => { drawn.lines = l },
  camera: () => camera,
  view: () => ({ south: camera.lat - reach, north: camera.lat + reach, west: camera.lng - reach, east: camera.lng + reach }),
}
const createTerrainOverview = vi.fn(async (_el: unknown, start: MapCamera, e: TerrainOverviewEvents) => { camera = start; events = e; return renderer })
class FakeWorker {
  static all: FakeWorker[] = []
  posted: any[] = []
  terminated = false
  onmessage: ((e: { data: unknown }) => void) | null = null
  constructor() { FakeWorker.all.push(this) }
  postMessage(m: unknown) { this.posted.push(m) }
  terminate() { this.terminated = true }
  get job() { return this.posted.find(m => m.type === 'load').job }
  answer(flags: Record<string, Uint8Array>) {
    this.onmessage!({ data: { type: 'frame', seq: this.posted.filter(m => m.type === 'compute').at(-1).seq, frame: { flags } } })
  }
}
vi.stubGlobal('Worker', FakeWorker)
vi.mock('~/map/terrainOverview', () => ({ createTerrainOverview: (...a: [unknown, MapCamera, TerrainOverviewEvents]) => createTerrainOverview(...a) }))
const track = vi.fn()
vi.mock('~/analytics/track', () => ({ track: (...a: unknown[]) => track(...a) }))

import { useMapStore } from '~/stores/map'
import { runBackHandlers } from '~/utils/nativeBack'
import MapView from './MapView.vue'

const filters = reactive({ grayscaleMap: true, useCluster: true })
const soil = reactive({ enabled: false })
vi.stubGlobal('useFiltersStore', () => filters)
vi.stubGlobal('useSoilRadarStore', () => soil)
vi.stubGlobal('watch', watch)
vi.stubGlobal('watchEffect', watchEffect)
vi.stubGlobal('useMapStore', useMapStore)
beforeEach(() => { setActivePinia(createPinia()) })
const addMode = ref<string | undefined>(undefined)
const flat = {
  openTrail: vi.fn(), flyToPlace: vi.fn(), startAddMode: vi.fn(), navigateToSpot: vi.fn(), setCamera: vi.fn(),
  getCamera: () => ({ lat: 47.7, lng: 11.7, zoom: 9 }),
}
const layerCache = {
  gpx: new Map<string, unknown>(), parking: new Map<string, unknown>(),
  load: vi.fn(async (_spots: Trail[]) => false),
}
const mapReady = ref(false)
vi.stubGlobal('useTrailMap', () => ({
  ...flat, layerCache, getCenter: () => ({ lat: 1, lon: 2 }),
  nearbyConflict: ref(null), addSpotPicked: ref(null),
  addMode, cancelAddMode() {}, mapReady,
  soilCounts: ref({ matchCount: 0, totalCount: 0 }),
}))

describe('MapView container classes', () => {
  it('toggling the radar / grayscale keeps the classes Leaflet put on the container', async () => {
    const w = mount(MapView)
    const el = w.get('[data-testid="map-container"]').element
    el.classList.add('leaflet-container') // what L.map() does after mount
    await nextTick()
    expect(el.classList.contains('map-grayscale')).toBe(true)

    soil.enabled = true
    await nextTick()
    expect(el.classList.contains('soil-radar-on')).toBe(true)
    expect(el.classList.contains('leaflet-container')).toBe(true)

    filters.grayscaleMap = false
    soil.enabled = false
    await nextTick()
    expect(el.classList.contains('leaflet-container')).toBe(true)
    expect(el.classList.contains('map-grayscale')).toBe(false)
    expect(el.classList.contains('soil-radar-on')).toBe(false)
  })
})

describe('MapView add mode', () => {
  it('re-emits the composable\'s add mode so the page can update the FAB', async () => {
    const w = mount(MapView)
    addMode.value = 'trail'
    await nextTick()
    expect(w.emitted('addMode')).toEqual([['trail']])
  })
})

describe('MapView in 3D', () => {
  const spot = (id: string, latitude: number, longitude: number, type = 'trail') =>
    ({ id, slug: id, name: `Spot ${id}`, type, latitude, longitude, approved: true }) as Trail
  const spots = [spot('a', 47.71, 11.76), spot('b', 47.7, 11.74), spot('c', 48.4, 11.1, 'bikepark')]
  const shownTypes = reactive({ bikepark: true })
  const store = () => useMapStore()
  const id = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  const marker = (key: string) => drawn.markers.find(m => m.key.startsWith(key))
  // The first load compiles the whole 3D view, which outlasts waitFor when all test files run at once.
  beforeAll(async () => { await import('./MapTerrain.vue') }, 30_000)
  let w: VueWrapper
  let page: { openTrail(id: string): void; flyToPlace(lat: number, lon: number, zoom?: number): void; getCenter(): unknown }

  beforeEach(() => {
    vi.clearAllMocks()
    reach = 1
    vi.stubGlobal('useTrailsStore', () => ({ all: spots }))
    Object.assign(filters, {
      useCluster: true, grayscaleMap: true,
      apply: (all: Trail[]) => all.filter(t => t.type !== 'bikepark' || shownTypes.bikepark),
    })
    Object.assign(soil, { enabled: false, mode: 'live', range: { lo: 0, hi: 4 }, points: [], verdictFor: () => undefined })
    shownTypes.bikepark = true
    layerCache.gpx.clear()
    layerCache.parking.clear()
    mapReady.value = false
  })
  afterEach(() => { w?.unmount(); document.body.innerHTML = '' })

  async function mountMap() {
    w = mount(MapView, { attachTo: document.body })
    mapReady.value = true
    await nextTick()
    page = w.emitted('ready')![0]![0] as typeof page
  }
  async function open3d() {
    await mountMap()
    id('map-3d')!.click()
    await vi.waitFor(() => { if (!id('map-terrain') || id('map-terrain')!.querySelector('.map-terrain-msg')) throw new Error('still loading') })
  }
  async function moveTo(next: Partial<MapCamera>) {
    camera = { ...camera, ...next }
    events.onViewChange(true)
    await flushPromises()
  }

  it('loads nothing 3D until asked, then starts where the 2D map is and hides it', async () => {
    await mountMap()
    expect(createTerrainOverview).not.toHaveBeenCalled()
    expect(id('map-container')!.style.visibility).toBe('visible')
    id('map-3d')!.click()
    // First 3D test in the file: importing the async component can take over the default 1 s on a busy machine.
    await vi.waitFor(() => expect(createTerrainOverview).toHaveBeenCalled(), { timeout: 4000 })
    expect(createTerrainOverview.mock.calls[0]![1]).toEqual({ lat: 47.7, lng: 11.7, zoom: 9 })
    expect(id('map-container')!.style.visibility).toBe('hidden')
    expect(track).toHaveBeenCalledWith('terrain_open', { surface: 'map' })
  })

  it('carries the 3D position back to 2D and releases the renderer', async () => {
    await open3d()
    await moveTo({ lat: 50, lng: 9, zoom: 12.4 })
    id('map-3d')!.click()
    await nextTick()
    expect(flat.setCamera).toHaveBeenCalledWith(expect.objectContaining({ lat: 50, lng: 9, zoom: 12.4 }))
    expect(renderer.destroy).toHaveBeenCalled()
    expect(id('map-terrain')).toBeNull()
    expect(id('map-container')!.style.visibility).toBe('visible')
  })

  it('shows clusters and pins, follows the filters, and opens a spot like 2D', async () => {
    await open3d()
    expect(marker('cluster')!.label).toBe('2 Spots, vergrößern')
    marker('cluster')!.onTap!()
    expect(renderer.fit).toHaveBeenCalled()
    marker('pin c')!.onTap!()
    expect(flat.navigateToSpot).toHaveBeenCalledWith(spots[2])

    shownTypes.bikepark = false
    await nextTick()
    expect(marker('pin c')).toBeUndefined()

    filters.useCluster = false
    await nextTick()
    expect(drawn.markers.map(m => m.key)).toEqual(['pin a', 'pin b'])
    filters.grayscaleMap = false
    await nextTick()
    expect(renderer.setGrayscale).toHaveBeenLastCalledWith(false)
  })

  it('gives pins and clusters their soil state while the Boden-Radar is on', async () => {
    Object.assign(soil, { enabled: true, verdictFor: () => 'prime' })
    await open3d()
    expect(marker('cluster')!.icon.html).toContain('soil-donut')
    expect(marker('pin c')!.icon.html).toContain('soil-badge-prime')
  })

  it('zoomed in, loads tracks near the view only, and a tap on one opens its spot', async () => {
    await open3d()
    layerCache.load.mockImplementationOnce(async (near) => {
      expect(near.map(s => s.id)).toEqual(['b', 'a', 'c']) // nearest first
      for (const s of near) { layerCache.gpx.set(s.id, { trails: [], tours: [] }); layerCache.parking.set(s.id, []) }
      const points = [[47.71, 11.76, 900], [47.715, 11.765, 800], [47.72, 11.77, 700]]
      layerCache.gpx.set('a', {
        trails: [{ name: 'Talabfahrt', difficulty: 'blue', gpx_points: points, closed_from: '2000-01-01' }],
        tours: [{ name: 'Seerunde', gpx_points: points }],
      })
      layerCache.parking.set('a', [{ id: 'p', name: 'P1', lat: 47.7, lng: 11.7 }])
      return true
    })
    await moveTo({ zoom: 13 })
    expect(drawn.lines.map(l => [l.kind, l.difficulty])).toEqual([['tour', null], ['trail', 'blue']])
    expect(drawn.names.map(n => n.text)).toEqual(['Talabfahrt', 'Seerunde'])
    expect(marker('cluster')).toBeUndefined()

    events.onLineTap(drawn.lines[1]!.key)
    expect(flat.navigateToSpot).toHaveBeenLastCalledWith(spots[0])
    marker('parking')!.onTap!()
    expect(flat.navigateToSpot).toHaveBeenLastCalledWith(spots[0], '#parking')
    marker('status')!.onTap!()
    expect(renderer.openPopup.mock.calls.length + document.querySelectorAll('.trail-status-sheet.open').length).toBe(1)

    layerCache.load.mockClear()
    await moveTo({ lat: 53, lng: 9 })
    expect(layerCache.load).toHaveBeenLastCalledWith([])
    await moveTo({ zoom: 8 })
    expect(drawn.lines).toEqual([])
    expect(drawn.names).toEqual([])
  })

  it('sends search, deep links and the location button to the map on screen', async () => {
    await mountMap()
    page.flyToPlace(48, 11, 12)
    expect(flat.flyToPlace).toHaveBeenCalledWith(48, 11, 12)

    id('map-3d')!.click()
    page.openTrail('c') // 3D is still loading
    await vi.waitFor(() => expect(renderer.flyTo).toHaveBeenCalledWith([48.4, 11.1], 13, expect.anything()))
    page.flyToPlace(50, 10, 11)
    expect(renderer.flyTo).toHaveBeenLastCalledWith([50, 10], 11, expect.anything())
    expect(flat.openTrail).not.toHaveBeenCalled()
    expect(flat.flyToPlace).toHaveBeenCalledTimes(1)
    await moveTo({ lat: 50, lng: 10 })
    expect(page.getCenter()).toEqual({ lat: 50, lon: 10 })
    id('map-3d')!.click()
    expect(page.getCenter()).toEqual({ lat: 1, lon: 2 })
  })

  it('returns to 2D to place a new spot', async () => {
    await open3d()
    ;(w.vm as unknown as { startAddMode(t: string): void }).startAddMode('trail')
    expect(store().terrainOpen).toBe(false)
    expect(flat.startAddMode).toHaveBeenCalledWith('trail')
  })

  it('shows the position marker and leaves 3D on the Android back button', async () => {
    await open3d()
    store().userLocation = [47.7, 11.7]
    await nextTick()
    expect(marker('me')).toMatchObject({ lat: 47.7, lng: 11.7 })
    expect(runBackHandlers()).toBe(true)
    expect(store().terrainOpen).toBe(false)
    await nextTick()
    expect(runBackHandlers()).toBe(false)
  })

  it('reopens in 3D at the same place after a visit to a spot page', async () => {
    store().terrainOpen = true
    store().terrainCamera = { lat: 49, lng: 8, zoom: 13, bearing: 40, pitch: 60 }
    await mountMap()
    await vi.waitFor(() => expect(createTerrainOverview).toHaveBeenCalled())
    expect(createTerrainOverview.mock.calls[0]![1]).toMatchObject({ lat: 49, bearing: 40, pitch: 60 })
  })

  it('shows aerial photos only on request, and offers them only where there are any', async () => {
    await open3d()
    expect(renderer.setPhotos).toHaveBeenLastCalledWith(false)
    expect(id('map-terrain-photos')).toBeNull()

    events.onPhotosAvailable(true)
    await nextTick()
    const button = id('map-terrain-photos')!
    expect(button.getAttribute('aria-pressed')).toBe('false')
    button.click()
    await nextTick()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(renderer.setPhotos).toHaveBeenLastCalledWith(true)
    expect(track).toHaveBeenLastCalledWith('filter_toggle', { filter: 'aerial', on: true })

    // The choice outlives a visit to 2D or a spot page.
    id('map-3d')!.click()
    await nextTick()
    renderer.setPhotos.mockClear()
    id('map-3d')!.click()
    await vi.waitFor(() => expect(renderer.setPhotos).toHaveBeenCalledWith(true))
  })

  describe('sun mode', () => {
    const worker = () => FakeWorker.all.at(-1)!
    const lit = (n: number, of: number) => Uint8Array.from({ length: of }, (_, i) => (i < n ? 1 : 0))
    const points = [[47.71, 11.76, 900], [47.715, 11.765, 800], [47.72, 11.77, 700]]

    beforeEach(() => {
      FakeWorker.all = []
      for (const s of spots) { layerCache.gpx.set(s.id, { trails: [], tours: [] }); layerCache.parking.set(s.id, []) }
      layerCache.gpx.set('a', { trails: [{ name: 'Talabfahrt', difficulty: 'blue', gpx_points: points }], tours: [] })
    })
    async function sunOn(zoom = 13) {
      await open3d()
      // The visible area comes from the size of the map.
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390)
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(844)
      await moveTo({ lat: 47.71, lng: 11.76, zoom })
      id('sun-toggle')!.click()
      await flushPromises()
    }
    afterEach(() => vi.restoreAllMocks())

    it('lights the tracks in view and writes the share on their names', async () => {
      await sunOn()
      expect(track).toHaveBeenCalledWith('sun_open')
      expect(worker().job.tracks.map((t: any) => t.id)).toEqual(['a 0'])
      worker().answer({ 'a 0': lit(3, 4) })
      await flushPromises()
      expect(renderer.setSun).toHaveBeenLastCalledWith(expect.objectContaining({ tracks: [expect.objectContaining({ id: 'a 0', share: 75 })] }))
      expect(drawn.names).toMatchObject([{ text: 'Talabfahrt', note: '75 % Sonne' }])

      id('sun-toggle')!.click()
      await nextTick()
      expect(renderer.setSun).toHaveBeenLastCalledWith(null)
      expect(drawn.names[0]!.note).toBeUndefined()
      expect(worker().terminated).toBe(true)
    })

    it('calculates again only after leaving the lit area, zooming in a level or loading new tracks', async () => {
      await sunOn()
      worker().answer({ 'a 0': lit(4, 4) })
      await moveTo({ lat: 47.72 })
      expect(FakeWorker.all).toHaveLength(1)

      renderer.setSun.mockClear()
      await moveTo({ lat: 47.8 })
      expect(FakeWorker.all).toHaveLength(2)
      expect(FakeWorker.all[0]!.terminated).toBe(true)
      expect(worker().job.lat).toBeCloseTo(47.8, 2)
      // The old picture stays until the new one is there.
      expect(renderer.setSun).not.toHaveBeenCalled()

      await moveTo({ zoom: 14.2 })
      expect(FakeWorker.all).toHaveLength(3)

      layerCache.gpx.delete('b')
      layerCache.load.mockImplementationOnce(async () => {
        layerCache.gpx.set('b', { trails: [{ name: 'Neu', difficulty: 'red', gpx_points: points.map(([la, ln, h]) => [la! + 0.09, ln!, h!]) }], tours: [] })
        return true
      })
      await moveTo({ lat: 47.8 })
      expect(FakeWorker.all).toHaveLength(4)
      expect(worker().job.tracks.map((t: any) => t.id)).toContain('b 0')
    })

    it('keeps the calculation over a small pan, also where the screen edge is near', async () => {
      reach = 0.02
      await sunOn()
      worker().answer({ 'a 0': lit(4, 4) })
      await moveTo({ lat: 47.72, lng: 11.77 })
      expect(FakeWorker.all).toHaveLength(1)
      await moveTo({ lat: 47.8 })
      expect(FakeWorker.all).toHaveLength(2)
    })

    it('keeps the calculation when the same tracks come back in another order', async () => {
      layerCache.gpx.set('b', { trails: [{ name: 'Neu', difficulty: 'red', gpx_points: points }], tours: [] })
      layerCache.gpx.delete('c')
      await sunOn()
      worker().answer({ 'a 0': lit(4, 4), 'b 0': lit(4, 4) })
      expect(worker().job.tracks.map((t: any) => t.id)).toEqual(['a 0', 'b 0'])
      // Now b is nearer, and a third spot makes the list start over.
      layerCache.gpx.set('c', { trails: [], tours: [] })
      await moveTo({ lat: 47.7, lng: 11.74 })
      expect(drawn.lines.map(l => l.key)).toEqual(['b 0', 'a 0'])
      expect(FakeWorker.all).toHaveLength(1)
    })

    it('calculates only the tracks that touch the lit area', async () => {
      layerCache.gpx.set('b', { trails: [{ name: 'Fern', difficulty: 'red', gpx_points: points.map(([la, ln, h]) => [la! + 0.5, ln!, h!]) }], tours: [] })
      await sunOn()
      expect(drawn.lines.map(l => l.key)).toContain('b 0')
      expect(worker().job.tracks.map((t: any) => t.id)).toEqual(['a 0'])
    })

    it('tries again on the next move after an error, and keeps the retry button in sight', async () => {
      await sunOn()
      worker().onmessage!({ data: { type: 'error' } })
      events.onGrab()
      await nextTick()
      expect(id('sun-retry')).not.toBeNull()
      await moveTo({ lat: 47.711 })
      expect(FakeWorker.all).toHaveLength(2)
    })

    it('puts the old date back when the field is emptied', async () => {
      await sunOn()
      const date = id('sun-date') as HTMLInputElement
      const before = date.value
      date.value = ''
      date.dispatchEvent(new Event('change'))
      await nextTick()
      expect(date.value).toBe(before)
    })

    it('opens the full card even if the map was moved before', async () => {
      await open3d()
      events.onGrab()
      id('sun-toggle')!.click()
      await nextTick()
      expect(id('sun-slider')).not.toBeNull()
    })

    it('asks to zoom in where the shadow would be too coarse, and starts by itself once close enough', async () => {
      await sunOn(9)
      expect(id('sun-far')!.textContent).toContain('Zoome näher')
      expect(FakeWorker.all).toHaveLength(0)
      await moveTo({ zoom: 13 })
      expect(id('sun-far')).toBeNull()
      expect(FakeWorker.all).toHaveLength(1)
      worker().answer({})
      await moveTo({ zoom: 9 })
      expect(renderer.setSun).toHaveBeenLastCalledWith(null)
      expect(id('sun-far')).not.toBeNull()
    })

    it('shrinks to the time when the map is moved, opens on tap and shrinks again', async () => {
      await sunOn()
      worker().answer({ 'a 0': lit(4, 4) })
      await flushPromises()
      for (let round = 0; round < 2; round++) {
        expect(id('sun-slider')).not.toBeNull()
        events.onGrab()
        await nextTick()
        expect(id('sun-slider')).toBeNull()
        expect(id('sun-time')).not.toBeNull()
        id('sun-open')!.click()
        await nextTick()
      }
    })

    it('keeps the call to zoom in while the map is moved', async () => {
      await sunOn(9)
      events.onGrab()
      await nextTick()
      expect(id('sun-far')).not.toBeNull()
    })

    it('keeps sun, date and time over a visit to 2D or a spot page', async () => {
      vi.spyOn(flat, 'getCamera').mockReturnValue({ lat: 47.71, lng: 11.76, zoom: 13 })
      await sunOn()
      const date = id('sun-date') as HTMLInputElement
      date.value = '2026-06-21'
      date.dispatchEvent(new Event('change'))
      const slider = id('sun-slider') as HTMLInputElement
      slider.value = '600'
      slider.dispatchEvent(new Event('input'))
      id('map-3d')!.click()
      await nextTick()
      expect(worker().terminated).toBe(true)

      track.mockClear()
      id('map-3d')!.click()
      await vi.waitFor(() => expect(id('sun-time')?.textContent).toBe('10:00'))
      // And the picture is calculated again for that moment (10:00 in summer = 08:00 UTC).
      await vi.waitFor(() => expect(FakeWorker.all).toHaveLength(2))
      expect(worker().posted.at(-1)).toMatchObject({ type: 'compute', utcMs: Date.parse('2026-06-21T08:00:00Z') })
      expect((id('sun-date') as HTMLInputElement).value).toBe('2026-06-21')
      expect(track).not.toHaveBeenCalledWith('sun_open')
    })
  })

  it('explains a failure in German and leads back to 2D; offline ground gets a notice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await open3d()
    events.onGroundMissing(true)
    await nextTick()
    expect(id('map-terrain-offline')!.textContent).toContain('Kartenbilder laden gerade nicht')
    events.onGroundMissing(false)
    await nextTick()
    expect(id('map-terrain-offline')).toBeNull()
    id('map-3d')!.click()
    await nextTick()

    createTerrainOverview.mockRejectedValueOnce(new Error('no WebGL'))
    id('map-3d')!.click()
    await vi.waitFor(() => expect(id('map-terrain-error')?.textContent).toContain('konnte nicht geladen werden'))
    page.flyToPlace(48, 11)
    id('map-terrain-back')!.click()
    await nextTick()
    expect(id('map-terrain')).toBeNull()
    expect(flat.flyToPlace).toHaveBeenLastCalledWith(48, 11, undefined)
  })
})
