// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { SpotMtbData } from '~/types/MtbTypes'
import type { TerrainEvents } from '~/map/terrainMap'

// MapLibre needs WebGL: mock the renderer, test the UI around it.
const handle = { select: vi.fn(), play: vi.fn(), pause: vi.fn(), seek: vi.fn(), destroy: vi.fn() }
let events: TerrainEvents
const createTerrainMap = vi.fn(async (_el: unknown, _input: unknown, e: TerrainEvents) => { events = e; return handle })
vi.mock('~/map/terrainMap', () => ({
  createTerrainMap: (...a: [unknown, unknown, TerrainEvents]) => createTerrainMap(...a),
  TERRAIN_COLOR: { blue: '#00f' },
}))
const track = vi.fn()
vi.mock('~/analytics/track', () => ({ track: (...a: unknown[]) => track(...a) }))

import SpotDetailTerrainTeaser from './SpotDetailTerrainTeaser.vue'

const at = (lat: number, lng: number) => [[lat, lng, 500], [lat + 0.002, lng + 0.002, 460], [lat + 0.004, lng, 400]]
const spotData = (lat = 50.111, lng = 11.461) => ({
  spotId: 's', tours: [],
  trails: [
    { id: 'a', name: 'Hopfentorpedo', difficulty: 'blue', distance_km: 0.5, gpxPoints: at(lat, lng) },
    { id: 'b', name: 'Sackhüpfer', difficulty: 'blue', distance_km: 0.3, gpxPoints: at(lat, lng), closed_from: '2000-01-01T00:00:00Z' },
  ],
}) as unknown as SpotMtbData

const q = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)
let wrapper: VueWrapper
async function open(props: Record<string, unknown> = {}) {
  wrapper = mount(SpotDetailTerrainTeaser, { props: { name: 'Bierstadttrails', data: spotData(), ...props }, attachTo: document.body })
  await wrapper.get('[data-testid="terrain-open"]').trigger('click')
  await vi.waitFor(() => { if (!q('.terrain-chips') && !q('[data-testid="terrain-error"]')) throw new Error('not open') })
}

describe('3D view on the spot page', () => {
  beforeEach(() => { vi.clearAllMocks(); window.history.replaceState({ position: 3 }, '') })
  afterEach(() => { wrapper?.unmount(); document.body.innerHTML = '' })

  it('is offered only where aerial photos cover the trails', () => {
    const teaser = (data: SpotMtbData | null) =>
      mount(SpotDetailTerrainTeaser, { props: { name: 'x', data } }).find('[data-testid="terrain-open"]').exists()
    expect(teaser(spotData())).toBe(true)
    expect(teaser(spotData(52.5, 13.4))).toBe(false)
    expect(teaser(null)).toBe(false)
    expect(teaser({ ...spotData(), trails: [] })).toBe(false)
    expect(createTerrainMap).not.toHaveBeenCalled()
  })

  it('opens with every trail, marks closed ones and counts the open', async () => {
    await open()
    expect(q('[data-trail="a"]')!.textContent).toContain('Hopfentorpedo')
    expect(q('[data-trail="a"]')!.textContent).not.toContain('gesperrt')
    expect(q('[data-trail="b"]')!.textContent).toContain('gesperrt')
    expect(document.body.style.overflow).toBe('hidden')
    expect(track).toHaveBeenCalledWith('terrain_open')
  })

  it('starts on the trail already selected on the page', async () => {
    await open({ initialTrailId: 'b' })
    await flushPromises()
    expect(handle.select).toHaveBeenCalledWith('b')
  })

  it('selects, plays, reports the stored length and pauses', async () => {
    await open()
    q('[data-trail="a"]')!.click()
    await flushPromises()
    expect(handle.select).toHaveBeenCalledWith('a')

    events.onProgress(0.5, 447.6)
    await flushPromises()
    expect(q('[data-testid="terrain-stats"]')!.textContent).toBe('0,25 / 0,50 km · 448 m ü. NN')

    q('[data-testid="terrain-play"]')!.click()
    expect(handle.play).toHaveBeenCalled()
    events.onPlaying(true)
    await flushPromises()
    expect(q('[data-testid="terrain-play"]')!.getAttribute('aria-label')).toBe('Pause')
    q('[data-testid="terrain-play"]')!.click()
    expect(handle.pause).toHaveBeenCalled()
  })

  it('seeks with the profile slider', async () => {
    await open({ initialTrailId: 'a' })
    await flushPromises()
    const slider = q<HTMLInputElement>('.terrain-scrub input')!
    slider.value = '250'
    slider.dispatchEvent(new Event('input'))
    expect(handle.seek).toHaveBeenCalledWith(0.25)
  })

  it('closes on system back, keeps the router state and frees the map', async () => {
    await open()
    expect(window.history.state).toMatchObject({ position: 3, terrain: true })
    window.dispatchEvent(new PopStateEvent('popstate'))
    await flushPromises()
    expect(q('[role="dialog"]')).toBeNull()
    expect(handle.destroy).toHaveBeenCalled()
    expect(document.body.style.overflow).toBe('')
  })

  it('says so when the device cannot render it, and can still be closed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createTerrainMap.mockRejectedValueOnce(new Error('no WebGL'))
    await open()
    expect(q('[data-testid="terrain-error"]')!.textContent).toContain('konnte nicht geladen werden')
    expect(q('[data-testid="terrain-close"]')).not.toBeNull()
  })
})
