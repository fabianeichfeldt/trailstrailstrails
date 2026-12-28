// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineNuxtPlugin', (fn: () => void) => fn)

const initPerf = vi.fn()
vi.mock('~/analytics/perf', () => ({ initPerf: (...a: unknown[]) => initPerf(...a) }))

const load = async () => (await import('./perf.client')).default as unknown as () => void

beforeEach(() => {
  initPerf.mockClear()
  window.history.replaceState(null, '', '/map')
})
afterEach(() => { vi.restoreAllMocks() })

describe('perf plugin', () => {
  it('initialises perf measurement on normal pages', async () => {
    ;(await load())()
    expect(initPerf).toHaveBeenCalledOnce()
  })

  it('skips /embed/* iframe pages', async () => {
    window.history.replaceState(null, '', '/embed/tok/?parentHost=trailradar.org')
    ;(await load())()
    expect(initPerf).not.toHaveBeenCalled()
  })
})
