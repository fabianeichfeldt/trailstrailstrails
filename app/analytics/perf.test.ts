// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PERF_FLUSH_MS,
  classifyPageType,
  createPerfTracker,
  encodePerfQuery,
  initPerf,
  markMapPinsVisible,
  markPinTap,
  markSpotVisible,
  resetPerf,
} from './perf'

describe('classifyPageType', () => {
  it.each([
    ['/', 'home'],
    ['', 'home'],
    ['/map', 'map'],
    ['/map/', 'map'],
    ['/trails/flowtrail-tegernsee', 'spot'],
    ['/trails/flowtrail-tegernsee/', 'spot'],
    ['/trails/', 'other'],
    ['/about', 'other'],
    ['/privacy/', 'other'],
    ['/plans', 'other'],
  ])('maps %s to %s', (pathname, expected) => {
    expect(classifyPageType(pathname)).toBe(expected)
  })
})

describe('encodePerfQuery', () => {
  it('encodes only defined fields as integer ms and compact tokens', () => {
    expect(encodePerfQuery({
      page: 'map',
      pins: 1234.6,
      tap: 412.2,
      lcp: 1899.4,
      repeat: true,
      conn: '4g',
    })).toBe('page=map&pins=1235&tap=412&lcp=1899&sw=1&conn=4g')
  })

  it('omits unknown fields', () => {
    expect(encodePerfQuery({ page: 'home', repeat: false })).toBe('page=home&sw=0')
    expect(encodePerfQuery({ page: 'other' })).toBe('page=other')
  })

  it('clamps negative durations to 0 and drops non-finite values', () => {
    expect(encodePerfQuery({ page: 'map', pins: -5, tap: Number.NaN, lcp: Infinity })).toBe('page=map&pins=0')
  })
})

describe('createPerfTracker', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  function makeEnv(opts: {
    pathname?: string
    visibilityState?: DocumentVisibilityState
    sw?: 'controller' | 'none' | 'unsupported'
    effectiveType?: string
    startMs?: number
    withObserver?: boolean
  } = {}) {
    let clock = opts.startMs ?? 100
    let vis: DocumentVisibilityState = opts.visibilityState ?? 'visible'
    const doc = new EventTarget() as unknown as Document
    Object.defineProperty(doc, 'visibilityState', { get: () => vis, configurable: true })
    const win = new EventTarget() as unknown as Window
    const sent: string[] = []
    let observerCb: ((list: { getEntries: () => Array<{ startTime: number }> }) => void) | null = null
    let bufferedEntries: Array<{ startTime: number }> = []
    const disconnect = vi.fn()
    const ObserverCtor = opts.withObserver === false ? undefined : class {
      constructor(cb: (list: { getEntries: () => Array<{ startTime: number }> }) => void) { observerCb = cb }
      observe() {}
      takeRecords() { const r = bufferedEntries; bufferedEntries = []; return r }
      disconnect() { disconnect() }
    }
    const nav: Record<string, unknown> = {}
    if (opts.sw === 'controller') nav.serviceWorker = { controller: {} }
    else if (opts.sw === 'none') nav.serviceWorker = { controller: null }
    if (opts.effectiveType !== undefined) nav.connection = { effectiveType: opts.effectiveType }

    const tracker = createPerfTracker({
      pathname: opts.pathname ?? '/map',
      doc,
      win,
      nav,
      now: () => clock,
      PerformanceObserverCtor: ObserverCtor as never,
      send: (query) => sent.push(query),
    })

    return {
      tracker,
      sent,
      disconnect,
      setTime: (ms: number) => { clock = ms },
      hide: () => { vis = 'hidden'; doc.dispatchEvent(new Event('visibilitychange')) },
      show: () => { vis = 'visible'; doc.dispatchEvent(new Event('visibilitychange')) },
      pagehide: () => { win.dispatchEvent(new Event('pagehide')) },
      bfcacheRestore: () => {
        const e = new Event('pageshow') as PageTransitionEvent
        Object.defineProperty(e, 'persisted', { value: true })
        win.dispatchEvent(e)
      },
      emitLcp: (startTime: number) => observerCb?.({ getEntries: () => [{ startTime }] }),
      queueLcp: (startTime: number) => { bufferedEntries.push({ startTime }) },
    }
  }

  it('sends once on first hide with map pins, first pin tap, LCP, sw and connection', () => {
    const env = makeEnv({ pathname: '/map', sw: 'none', effectiveType: '4g', startMs: 100 })
    env.setTime(950)
    env.tracker.markMapPinsVisible()
    env.setTime(1500)
    env.tracker.markMapPinsVisible() // ignored: first render only
    env.emitLcp(1200.4)
    env.emitLcp(1450.6) // latest LCP wins

    env.setTime(2000)
    env.tracker.markPinTap()
    env.setTime(2380)
    env.tracker.markSpotVisible()

    // Second pin tap must be ignored (first tap only).
    env.setTime(5000)
    env.tracker.markPinTap()
    env.setTime(5900)
    env.tracker.markSpotVisible()

    env.hide()
    expect(env.sent).toEqual(['page=map&pins=950&tap=380&lcp=1451&sw=0&conn=4g'])
    expect(env.disconnect).toHaveBeenCalledTimes(1)

    // Subsequent hide, pagehide, bfcache restore, or 30 s timer never send a second event.
    env.show()
    env.hide()
    env.pagehide()
    env.bfcacheRestore()
    vi.advanceTimersByTime(60_000)
    expect(env.sent).toHaveLength(1)
  })

  it('records repeat visit when a service worker already controlled the page at load', () => {
    const env = makeEnv({ pathname: '/map', sw: 'controller' })
    env.setTime(400)
    env.tracker.markMapPinsVisible()
    env.hide()
    expect(env.sent).toEqual(['page=map&pins=400&sw=1'])
  })

  it('omits pins when /map was not the first page', () => {
    const env = makeEnv({ pathname: '/trails/tegernsee', sw: 'none' })
    env.setTime(1200)
    env.tracker.markMapPinsVisible()
    env.tracker.markSpotVisible() // no prior pin tap -> omitted
    env.hide()
    expect(env.sent).toEqual(['page=spot&sw=0'])
  })

  it('flushes at 30 s after navigation start if the page stays visible', () => {
    const env = makeEnv({ pathname: '/map', startMs: 500, sw: 'none' })
    env.setTime(1100)
    env.tracker.markMapPinsVisible()
    vi.advanceTimersByTime(PERF_FLUSH_MS - 501)
    expect(env.sent).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(env.sent).toEqual(['page=map&pins=1100&sw=0'])
    env.hide()
    expect(env.sent).toHaveLength(1)
  })

  it('sends nothing if the page was loaded in a hidden tab', () => {
    const env = makeEnv({ pathname: '/map', visibilityState: 'hidden', sw: 'none' })
    env.show()
    env.setTime(1000)
    env.tracker.markMapPinsVisible()
    env.hide()
    vi.advanceTimersByTime(60_000)
    expect(env.sent).toHaveLength(0)
  })

  it('excludes back/forward-cache restores', () => {
    const env = makeEnv({ pathname: '/map', sw: 'none' })
    env.bfcacheRestore()
    env.hide()
    vi.advanceTimersByTime(60_000)
    expect(env.sent).toHaveLength(0)
  })

  it('flushes buffered LCP entries via takeRecords on hide and tolerates missing browser APIs', () => {
    const env = makeEnv({ pathname: '/', sw: 'unsupported', withObserver: true })
    env.queueLcp(810)
    env.hide()
    expect(env.sent).toEqual(['page=home&lcp=810'])

    const noObs = makeEnv({ pathname: '/about', sw: 'unsupported', withObserver: false })
    noObs.hide()
    expect(noObs.sent).toEqual(['page=other'])
  })
})

describe('module singleton helpers', () => {
  beforeEach(() => {
    resetPerf()
    vi.useFakeTimers()
    window.history.replaceState(null, '', '/map?trail=abc')
  })
  afterEach(() => {
    resetPerf()
    vi.useRealTimers()
    delete window.umami
  })

  it('marks are silent no-ops before initPerf', () => {
    expect(() => { markMapPinsVisible(); markPinTap(); markSpotVisible() }).not.toThrow()
  })

  it('sends via Umami function form with pathname only (no visitor query) and never triggers engaged', () => {
    const calls: unknown[] = []
    window.umami = {
      track: (arg) => {
        if (typeof arg === 'function') {
          calls.push(arg({ website: 'w1', url: 'https://trailradar.org/map?trail=abc', tag: 'exp:a' }))
        } else {
          calls.push(arg)
        }
      },
    }
    initPerf()
    markMapPinsVisible()
    vi.advanceTimersByTime(PERF_FLUSH_MS)

    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      website: 'w1',
      tag: 'exp:a',
      name: 'perf',
    })
    const url = (calls[0] as { url: string }).url
    expect(url).toMatch(/^\/map\?page=map&pins=\d+/)
    expect(url).not.toContain('trail=abc')
  })
})
