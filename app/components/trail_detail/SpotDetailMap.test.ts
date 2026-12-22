// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSpotPanelStore } from '~/stores/spotPanel'
import type { SpotMtbData } from '~/types/MtbTypes'
import type { TerrainEvents, TerrainInput } from '~/map/terrainMap'

// Both renderers need a real browser: mock them, test the UI around them.
const handle = {
  select: vi.fn(), lookAt: vi.fn(), play: vi.fn(), pause: vi.fn(), seek: vi.fn(),
  setTempo: vi.fn(), rotate: vi.fn(), setFullscreen: vi.fn(), destroy: vi.fn(),
}
let events: TerrainEvents
let input: TerrainInput
const createTerrainMap = vi.fn(async (_el: unknown, i: TerrainInput, e: TerrainEvents) => { input = i; events = e; return handle })
vi.mock('~/map/terrainMap', () => ({
  createTerrainMap: (...a: [unknown, TerrainInput, TerrainEvents]) => createTerrainMap(...a),
}))
vi.mock('~/map/miniMap', () => ({ createMiniMap: async () => ({ flyTo: vi.fn(), setData: vi.fn(), destroy: vi.fn() }) }))
const track = vi.fn()
vi.mock('~/analytics/track', () => ({ track: (...a: unknown[]) => track(...a) }))
vi.stubGlobal('useSpotPanelStore', useSpotPanelStore)

import SpotDetailMap from './SpotDetailMap.vue'

const at = (lat: number, lng: number) => [[lat, lng, 500], [lat + 0.002, lng + 0.002, 460], [lat + 0.004, lng, 400]]
const spotData = (lat = 50.111, lng = 11.461) => ({
  spotId: 's',
  tours: [{ id: 'tour', name: 'Hopfenrunde', gpxPoints: at(lat, lng) }],
  trails: [
    { id: 'a', name: 'Hopfentorpedo', difficulty: 'blue', gpxPoints: at(lat, lng) },
    { id: 'b', name: 'Sackhüpfer', difficulty: 'red', gpxPoints: at(lat, lng), closed_from: '2000-01-01T00:00:00Z' },
  ],
}) as unknown as SpotMtbData
const spot = { id: 's', name: 'Bierstadttrails', type: 'trail', latitude: 50.11, longitude: 11.46 }

const q = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)
const id = (testId: string) => q(`[data-testid="${testId}"]`)
let wrapper: VueWrapper
let store: ReturnType<typeof useSpotPanelStore>

function mountMap(data: SpotMtbData | null = spotData()) {
  wrapper = mount(SpotDetailMap, { props: { spot, data, parking: [], focus: null } as any, attachTo: document.body })
  return wrapper
}
async function open3d() {
  mountMap()
  id('map-3d')!.click()
  await vi.waitFor(() => { if (!id('terrain-full') && !id('terrain-error')) throw new Error('not open') })
}
async function click(testId: string) {
  id(testId)!.click()
  await flushPromises()
}

describe('2D/3D map on the spot page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    store = useSpotPanelStore()
    window.history.replaceState({ position: 3 }, '')
  })
  afterEach(() => { wrapper?.unmount(); document.body.innerHTML = '' })

  it('offers 3D only where aerial photos cover the trails', () => {
    for (const [data, offered] of [
      [spotData(), true], [spotData(52.5, 13.4), false], [null, false], [{ ...spotData(), trails: [] }, false],
    ] as const) {
      mountMap(data)
      expect(!!id('map-3d')).toBe(offered)
      wrapper.unmount()
    }
    expect(createTerrainMap).not.toHaveBeenCalled()
  })

  it('switches to 3D in place, without covering the page, and back', async () => {
    await open3d()
    expect(wrapper.element.parentElement!.contains(id('terrain'))).toBe(true)
    expect(q('[role="dialog"]')).toBeNull()
    expect(document.body.style.overflow).toBe('')
    expect(window.history.state).toEqual({ position: 3 })
    expect(input.tracks.map(t => t.name)).toEqual(['Hopfentorpedo', 'Sackhüpfer', 'Hopfenrunde'])
    expect(track).toHaveBeenCalledWith('terrain_open')

    await click('map-2d')
    expect(id('terrain')).toBeNull()
    expect(handle.destroy).toHaveBeenCalled()
    expect(id('spot-minimap')).not.toBeNull()
  })

  it('shares the selection with the page list in both directions', async () => {
    store.selectItem('b', 'trail')
    await open3d()
    expect(handle.select).toHaveBeenCalledWith('b')
    expect(id('terrain-card')!.textContent).toContain('Sackhüpfer')
    expect(id('terrain-card')!.textContent).toContain('gesperrt')

    store.selectItem('tour', 'tour')
    await flushPromises()
    expect(handle.select).toHaveBeenLastCalledWith('tour')

    events.onTrackTap('a')
    await flushPromises()
    expect([store.selectedItemId, store.selectedItemKind]).toEqual(['a', 'trail'])

    store.clearSelection()
    await wrapper.setProps({ focus: { lat: 50, lng: 11 } } as any)
    expect(handle.select).toHaveBeenLastCalledWith(null)
    expect(handle.lookAt).toHaveBeenCalledWith(50, 11)
  })

  it('starts the first trail with one tap when nothing is selected', async () => {
    await open3d()
    await click('terrain-start')
    expect(handle.select).toHaveBeenCalledWith('a')
    expect(handle.play).toHaveBeenCalled()
    expect(handle.select.mock.invocationCallOrder[0]).toBeLessThan(handle.play.mock.invocationCallOrder[0]!)
  })

  it('shows the 2D card with a live position, and scrubs, pauses and changes tempo', async () => {
    store.selectItem('a', 'trail')
    await open3d()
    events.onProgress(0.5, 447.6)
    events.onPlaying(true)
    await flushPromises()
    expect(id('terrain-card')!.textContent).toContain('Blau')
    expect(id('terrain-position')!.textContent).toMatch(/^0,3 \/ 0,5 km · 448 m ü\. NN$/)

    await click('terrain-play')
    expect(handle.pause).toHaveBeenCalled()
    await click('terrain-tempo')
    expect(handle.setTempo).toHaveBeenCalledWith(2)
    const slider = q<HTMLInputElement>('.terrain-scrub input')!
    slider.value = '250'
    slider.dispatchEvent(new Event('input'))
    expect(handle.seek).toHaveBeenCalledWith(0.25)
  })

  it('shares the ride position with the list profile, whose pointer moves only a paused rider', async () => {
    store.selectItem('a', 'trail')
    await open3d()
    events.onProgress(0.4, 460)
    expect(store.ridePosition).toBe(0.4)

    store.rideSeek = 0.7
    await flushPromises()
    expect(handle.seek).toHaveBeenLastCalledWith(0.7)
    events.onPlaying(true)
    store.rideSeek = 0.1
    await flushPromises()
    expect(handle.seek).toHaveBeenCalledTimes(1)

    await click('map-2d')
    expect(store.ridePosition).toBeNull()
  })

  it('enlarges the same map to fullscreen, and system back only leaves fullscreen', async () => {
    await open3d()
    await click('terrain-full')
    expect(q('[role="dialog"]')).toBe(id('terrain'))
    expect(id('terrain')!.parentElement).toBe(document.body)
    expect(document.body.style.overflow).toBe('hidden')
    expect(window.history.state).toMatchObject({ position: 3, terrain: true })
    expect(handle.setFullscreen).toHaveBeenLastCalledWith(true)
    q('[data-track="b"]')!.click()
    expect(store.selectedItemId).toBe('b')

    window.dispatchEvent(new PopStateEvent('popstate'))
    await flushPromises()
    expect(q('[role="dialog"]')).toBeNull()
    expect(id('terrain')).not.toBeNull()
    expect(document.body.style.overflow).toBe('')
    expect(handle.setFullscreen).toHaveBeenLastCalledWith(false)
    expect(createTerrainMap).toHaveBeenCalledTimes(1)
    expect(handle.destroy).not.toHaveBeenCalled()
  })

  it('says so when the device cannot render it, with 2D still one tap away', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createTerrainMap.mockRejectedValueOnce(new Error('no WebGL'))
    await open3d()
    expect(id('terrain-error')!.textContent).toContain('konnte nicht geladen werden')
    await click('map-2d')
    expect(id('terrain')).toBeNull()
  })
})
