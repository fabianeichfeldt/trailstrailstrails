// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { groundColors } from './paintedGround'
import { createTerrainOverview } from './terrainOverview'
import { toLeafletZoom, toTerrainZoom } from './terrainView'

// Minimal MapLibre stand-in: drives createTerrainOverview's DOM markers and fit() without WebGL.
const state = {
  zoom: toTerrainZoom(6),
  bearing: 0,
  pitch: 20,
  center: { lat: 48, lng: 11 },
  cameraForBoundsResult: undefined as { center?: [number, number]; zoom?: number; bearing?: number } | undefined,
  easeToCalls: [] as Array<Record<string, any>>,
  handlers: {} as Record<string, (e: any) => void>,
  paint: {} as Record<string, unknown>,
  layout: {} as Record<string, unknown>,
  /** What was asked for again after a failure. */
  reloads: [] as string[],
}

vi.mock('./maplibre', () => {
  class FakeMap {
    private container: HTMLElement
    constructor(opts: { container: HTMLElement; zoom: number; center: [number, number]; bearing: number; pitch: number }) {
      this.container = opts.container
      state.zoom = opts.zoom
      state.center = { lng: opts.center[0], lat: opts.center[1] }
      state.bearing = opts.bearing
      state.pitch = opts.pitch
    }
    addControl() {}
    on(type: string, handler: any) { if (typeof handler === 'function') state.handlers[type] = handler }
    once(type: string, handler: any) { state.handlers[type] = handler }
    getSource(id: string) { return { setData() {}, setUrl() { state.reloads.push(id) } } }
    refreshTiles(id: string) { state.reloads.push(id) }
    setPaintProperty(layer: string, key: string, value: unknown) { state.paint[`${layer} ${key}`] = value }
    setLayoutProperty(layer: string, key: string, value: unknown) { state.layout[`${layer} ${key}`] = value }
    getZoom() { return state.zoom }
    getBearing() { return state.bearing }
    getPitch() { return state.pitch }
    getCenter() { return state.center }
    getBounds() { return { getSouth: () => 46, getNorth: () => 52, getWest: () => 6, getEast: () => 15 } }
    getCanvasContainer() { return this.container }
    getCanvas() { return this.container }
    touchPitch = { disable() {} }
    cameraForBounds() { return state.cameraForBoundsResult }
    easeTo(opts: Record<string, any>) {
      state.easeToCalls.push(opts)
      if (typeof opts.zoom === 'number') state.zoom = opts.zoom
    }
    flyTo() {}
    stop() {}
    remove() {}
  }

  class FakeMarker {
    private el: HTMLElement
    constructor(opts: { element: HTMLElement }) { this.el = opts.element }
    setLngLat() { return this }
    addTo(map: FakeMap) { map.getCanvasContainer().appendChild(this.el); return this }
    remove() { this.el.remove() }
  }

  return {
    DEM_SOURCE: {},
    EXAGGERATION: 1,
    LOCALE: {},
    SKY: {},
    TERRAIN_COLOR: { black: '#000' },
    loadMapLibre: async () => ({
      addProtocol() {},
      Map: FakeMap,
      Marker: FakeMarker,
      AttributionControl: class {},
      NavigationControl: class {},
      Popup: class { setLngLat() { return this } setDOMContent() { return this } addTo() { return this } remove() {} },
    }),
  }
})

vi.mock('./sunLayer', () => ({
  createSunLayer: () => ({ show() {}, hide() {} }),
}))

vi.mock('./paintedGround', async original => ({ ...await original<object>(), addGroundImages() {} }))

vi.mock('./terrainGestures', () => ({
  bindTouchTilt: () => () => {},
  bindTrackpad: () => () => {},
}))

const noopEvents = {
  onViewChange() {}, onGrab() {}, onTilt() {}, onLineTap() {},
  onGroundTap() {}, onGroundMissing() {}, onPhotosAvailable() {},
}

describe('createTerrainOverview cluster click', () => {
  beforeEach(() => {
    state.easeToCalls = []
    state.cameraForBoundsResult = undefined
    window.matchMedia = (() => ({ matches: true })) as any
  })

  async function setupCluster(startZoom: number) {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const handle = await createTerrainOverview(el, { lat: 48, lng: 11, zoom: startZoom, pitch: 20 }, noopEvents)
    const bounds = { south: 47.0, north: 49.5, west: 7.5, east: 10.5 }
    handle.setMarkers([{
      key: 'cluster 48,9', lat: 48, lng: 9,
      icon: { html: '<div><span>100</span></div>', className: 'marker-cluster', iconSize: [44, 44], iconAnchor: [22, 22] },
      label: '100 Spots, vergrößern',
      onTap: () => handle.fit(bounds, 12),
    }])
    const button = el.querySelector<HTMLButtonElement>('button.terrain-marker')!
    return { el, handle, button }
  }

  it('zooms into the next cluster level when a narrow screen fits the bounds below it', async () => {
    // Reproduces the 390px phone case: cameraForBounds fits the 100-spot cluster at Leaflet zoom 6.78,
    // which still floors to cluster bucket 6 so the exact same cluster stayed on screen and stuck.
    state.cameraForBoundsResult = { center: [8.67, 48.16], zoom: toTerrainZoom(6.78), bearing: 0 }
    const { el, handle, button } = await setupCluster(6)

    button.click()

    expect(state.easeToCalls).toHaveLength(1)
    expect(toLeafletZoom(state.easeToCalls[0]!.zoom)).toBeGreaterThanOrEqual(7)
    handle.destroy()
    el.remove()
  })

  it('still zooms in when already at a fractional zoom deeper than cameraForBounds', async () => {
    state.cameraForBoundsResult = { center: [8.67, 48.16], zoom: toTerrainZoom(6.78), bearing: 0 }
    const { el, handle, button } = await setupCluster(6.8)

    button.click()

    expect(state.easeToCalls).toHaveLength(1)
    expect(toLeafletZoom(state.easeToCalls[0]!.zoom)).toBeGreaterThanOrEqual(7.8)
    handle.destroy()
    el.remove()
  })

  it('still zooms in when cameraForBounds cannot fit (returns undefined)', async () => {
    state.cameraForBoundsResult = undefined
    const { el, handle, button } = await setupCluster(6)

    button.click()

    expect(state.easeToCalls).toHaveLength(1)
    expect(toLeafletZoom(state.easeToCalls[0]!.zoom)).toBeGreaterThanOrEqual(7)
    expect(state.easeToCalls[0]!.center).toEqual([9, 48.25])
    handle.destroy()
    el.remove()
  })

  it('keeps cameraForBounds zoom when it already zooms deeper than one level', async () => {
    state.cameraForBoundsResult = { center: [8.67, 48.16], zoom: toTerrainZoom(8.27), bearing: 0 }
    const { el, handle, button } = await setupCluster(6)

    button.click()

    expect(state.easeToCalls).toHaveLength(1)
    expect(toLeafletZoom(state.easeToCalls[0]!.zoom)).toBeCloseTo(8.27)
    handle.destroy()
    el.remove()
  })
})

describe('createTerrainOverview ground', () => {
  let missing: boolean[]
  let handle: Awaited<ReturnType<typeof createTerrainOverview>>

  beforeEach(async () => {
    vi.useFakeTimers()
    Object.assign(state, { handlers: {}, paint: {}, layout: {}, reloads: [] })
    window.matchMedia = (() => ({ matches: true })) as any
    missing = []
    handle = await createTerrainOverview(document.createElement('div'), { lat: 48, lng: 11, zoom: 12, pitch: 20 },
      { ...noopEvents, onGroundMissing: (m: boolean) => { missing.push(m) } })
    state.handlers['style.load']!({})
  })
  afterEach(() => {
    handle.destroy()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  const indexFails = () => state.handlers.error!({ sourceId: 'ground', error: new Error('offline') })
  const tilesFail = (sourceId: string, n = 4) => { for (let i = 0; i < n; i++) state.handlers.error!({ sourceId, tile: {}, error: new Error('offline') }) }
  const tileLoads = (sourceId: string) => state.handlers.sourcedata!({ sourceId, tile: { state: 'loaded' } })

  it('says at once that the ground is missing when its index fails, and asks again', () => {
    indexFails()
    expect(missing).toEqual([true])
    vi.advanceTimersByTime(5000)
    expect(state.reloads).toEqual(['ground'])
    tileLoads('ground')
    expect(missing).toEqual([true, false])
  })

  it('back online, reloads everything that failed, so the notice goes away', () => {
    indexFails()
    tilesFail('dem')
    tilesFail('dem-terrain')
    window.dispatchEvent(new Event('online'))
    expect(state.reloads.sort()).toEqual(['dem', 'dem-terrain', 'ground'])
    for (const id of ['ground', 'dem', 'dem-terrain']) tileLoads(id)
    expect(missing).toEqual([true, false])
    vi.advanceTimersByTime(300_000)
    expect(state.reloads).toHaveLength(3)
  })

  it('waits longer after each failed attempt', () => {
    indexFails()
    vi.advanceTimersByTime(5000)
    indexFails()
    vi.advanceTimersByTime(9999)
    expect(state.reloads).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(state.reloads).toHaveLength(2)
  })

  it('does not keep trying while the device is offline', () => {
    vi.stubGlobal('navigator', { onLine: false })
    indexFails()
    vi.advanceTimersByTime(300_000)
    expect(state.reloads).toEqual([])
  })

  it('asks for nothing after it is gone', () => {
    indexFails()
    handle.destroy()
    vi.advanceTimersByTime(300_000)
    window.dispatchEvent(new Event('online'))
    expect(state.reloads).toEqual([])
  })

  it('mutes the ground for „Graustufen“ and brings the colours back', () => {
    for (const mute of [true, false]) {
      handle.setGrayscale(mute)
      expect(state.paint).toEqual(Object.fromEntries(groundColors(mute).map(c => [`${c.layer} ${c.property}`, c.value])))
    }
  })

  it('switches its own light off while the sun shines', () => {
    const light = () => ['relief-form', 'relief-side'].map(l => state.layout[`${l} visibility`])
    handle.setSun({} as any)
    expect(light()).toEqual(['none', 'none'])
    handle.setSun(null)
    expect(light()).toEqual(['visible', 'visible'])
  })
})
