// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { SunReply } from '~/map/sunClient'
import type { SunFrame } from '~/map/sunEngine'
import type { TerrainEvents } from '~/map/terrainMap'
import type { SpotMtbData } from '~/types/MtbTypes'

// The map needs WebGL and the calculation a worker: fake both, test everything between.
const handle = {
  select: vi.fn(), lookAt: vi.fn(), play: vi.fn(), pause: vi.fn(), seek: vi.fn(),
  setTempo: vi.fn(), rotate: vi.fn(), setFullscreen: vi.fn(), destroy: vi.fn(), setSun: vi.fn(),
}
let events: TerrainEvents
vi.mock('~/map/terrainMap', () => ({
  createTerrainMap: async (_el: unknown, _input: unknown, e: TerrainEvents) => { events = e; return handle },
}))
const track = vi.fn()
vi.mock('~/analytics/track', () => ({ track: (...a: unknown[]) => track(...a) }))

class FakeWorker {
  static all: FakeWorker[] = []
  posted: any[] = []
  terminated = false
  onmessage: ((e: { data: SunReply }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() { FakeWorker.all.push(this) }
  postMessage(m: unknown) { this.posted.push(m) }
  terminate() { this.terminated = true }
  computes() { return this.posted.filter(m => m.type === 'compute') }
  answer(share: number[] = [1, 0]) {
    const frame = { flags: { a: Uint8Array.from(share) } } as unknown as SunFrame
    this.onmessage!({ data: { type: 'frame', seq: this.computes().at(-1).seq, frame } })
  }
}

import SpotDetailTerrain from './SpotDetailTerrain.vue'

const data = {
  spotId: 's', tours: [],
  trails: [{ id: 'a', name: 'Borderline', difficulty: 'red', gpxPoints: [[48.01, 7.9, 600], [48.012, 7.902, 560]] }],
} as unknown as SpotMtbData

const q = <T extends HTMLElement>(testId: string) => document.querySelector<T>(`[data-testid="${testId}"]`)
let wrapper: VueWrapper
const worker = () => FakeWorker.all.at(-1)!

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  // 28 Dec, 09:35 German time.
  vi.setSystemTime(new Date('2026-12-28T08:35:00Z'))
  vi.stubGlobal('Worker', FakeWorker)
  FakeWorker.all = []
  vi.clearAllMocks()
  wrapper = mount(SpotDetailTerrain, {
    attachTo: document.body,
    props: { name: 'Rosskopf', data, parking: [], imagery: {} as any, selectedId: 'a', focus: null, seek: null, ride: null },
  })
  await flushPromises()
})
afterEach(() => {
  wrapper.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function click(testId: string) {
  q(testId)!.click()
  await flushPromises()
}
async function input(testId: string, value: string, event = 'input') {
  const el = q<HTMLInputElement>(testId)!
  el.value = value
  el.dispatchEvent(new Event(event))
  await flushPromises()
}

describe('sun mode', () => {
  it('computes nothing until it is switched on', () => {
    expect(FakeWorker.all).toHaveLength(0)
    expect(q('sun-toggle')!.getAttribute('aria-pressed')).toBe('false')
    expect(q('sun-slider')).toBeNull()
    expect(q('sun-share')).toBeNull()
  })

  it('switches on for now, shows the share, and off again restores the map', async () => {
    await click('sun-toggle')
    expect(q('sun-toggle')!.getAttribute('aria-pressed')).toBe('true')
    expect(track).toHaveBeenCalledWith('sun_open')
    expect(q<HTMLInputElement>('sun-date')!.value).toBe('2026-12-28')
    expect(q('sun-time')!.textContent).toBe('09:35')
    expect(worker().computes()[0].utcMs).toBe(Date.parse('2026-12-28T08:35:00Z'))

    worker().answer([1, 1, 1, 0])
    await flushPromises()
    expect(q('sun-share')!.textContent).toBe('75 % in der Sonne')
    expect(handle.setSun).toHaveBeenLastCalledWith(expect.objectContaining({ tracks: [expect.objectContaining({ id: 'a', share: 75 })] }))

    await click('sun-toggle')
    expect(handle.setSun).toHaveBeenLastCalledWith(null)
    expect(worker().terminated).toBe(true)
    expect(q('sun-share')).toBeNull()
    expect(q('sun-slider')).toBeNull()
  })

  it('recomputes for another time and date, keeping the time within the day', async () => {
    await click('sun-toggle')
    worker().answer()
    await input('sun-slider', '960')
    expect(q('sun-time')!.textContent).toBe('16:00')
    expect(worker().computes().at(-1).utcMs).toBe(Date.parse('2026-12-28T15:00:00Z'))
    worker().answer()

    await input('sun-date', '2026-06-21', 'change')
    expect(q('sun-time')!.textContent).toBe('16:00')
    expect(worker().computes().at(-1).utcMs).toBe(Date.parse('2026-06-21T14:00:00Z'))
    worker().answer()
    await input('sun-slider', '1260')
    worker().answer()
    await input('sun-date', '2026-12-28', 'change')
    // 21:00 does not exist in winter daylight: clamped to sunset.
    expect(q('sun-time')!.textContent).toBe('16:45')
  })

  it('shrinks to a pill with time and limits during a ride, and opens again on tap', async () => {
    await click('sun-toggle')
    worker().answer()
    events.onPlaying(true)
    await flushPromises()
    expect(q('sun-time')).not.toBeNull()
    expect(q('sun-slider')).toBeNull()
    expect(q('sun-open')!.textContent).toContain('ohne Bäume/Wolken')

    // Paused halfway inline, the rider stays visible; a tap brings the controls back.
    events.onProgress(0.5, 500)
    await wrapper.setProps({ ride: 0.5 })
    events.onPlaying(false)
    await flushPromises()
    expect(q('sun-slider')).toBeNull()
    await click('sun-open')
    expect(q('sun-slider')).not.toBeNull()
  })

  it('shows an error and starts over on retry', async () => {
    await click('sun-toggle')
    worker().onmessage!({ data: { type: 'error' } })
    await flushPromises()
    expect(q('sun-error')!.textContent).toContain('Geländedaten konnten nicht geladen werden')
    expect(handle.setSun).toHaveBeenLastCalledWith(null)

    await click('sun-retry')
    expect(FakeWorker.all).toHaveLength(2)
    worker().answer([1])
    await flushPromises()
    expect(q('sun-error')).toBeNull()
    expect(q('sun-share')!.textContent).toBe('100 % in der Sonne')
  })

  it('explains the tilt in fullscreen only, until the map is tilted', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    localStorage.clear()
    expect(q('tilt-hint')).toBeNull()
    await click('terrain-full')
    expect(q('tilt-hint')).not.toBeNull()
    events.onTilt()
    await flushPromises()
    expect(q('tilt-hint')).toBeNull()
  })

  it('terminates the worker when the view is destroyed', async () => {
    await click('sun-toggle')
    wrapper.unmount()
    expect(worker().terminated).toBe(true)
  })
})
