import { sendEventWithQuery } from './track'

export type PerfPageType = 'map' | 'spot' | 'home' | 'other'

export interface PerfSample {
  page: PerfPageType
  pins?: number
  tap?: number
  lcp?: number
  repeat?: boolean
  conn?: string
}

// Cap before Umami's visit window so a late event never opens a new visit or stretches visit duration.
export const PERF_FLUSH_MS = 30_000

export function classifyPageType(pathname: string): PerfPageType {
  const clean = pathname.replace(/\/+$/, '') || '/'
  if (clean === '/') return 'home'
  if (clean === '/map') return 'map'
  if (clean.startsWith('/trails/') && clean.length > '/trails/'.length) return 'spot'
  return 'other'
}

const intMs = (v: number | undefined): string | null =>
  typeof v === 'number' && Number.isFinite(v) ? String(Math.max(0, Math.round(v))) : null

export function encodePerfQuery(sample: PerfSample): string {
  const params = new URLSearchParams()
  params.set('page', sample.page)
  const pins = intMs(sample.pins)
  if (pins !== null) params.set('pins', pins)
  const tap = intMs(sample.tap)
  if (tap !== null) params.set('tap', tap)
  const lcp = intMs(sample.lcp)
  if (lcp !== null) params.set('lcp', lcp)
  if (typeof sample.repeat === 'boolean') params.set('sw', sample.repeat ? '1' : '0')
  if (sample.conn) params.set('conn', sample.conn)
  return params.toString()
}

interface PerfTrackerOptions {
  pathname: string
  doc: Document
  win: Window
  nav: Record<string, unknown>
  now: () => number
  PerformanceObserverCtor?: typeof PerformanceObserver
  send: (query: string) => void
}

export interface PerfTracker {
  markMapPinsVisible: () => void
  markPinTap: () => void
  markSpotVisible: () => void
  destroy: () => void
}

const NOOP_TRACKER: PerfTracker = {
  markMapPinsVisible() {},
  markPinTap() {},
  markSpotVisible() {},
  destroy() {},
}

export function createPerfTracker(opts: PerfTrackerOptions): PerfTracker {
  // Pages loaded in a hidden tab distort timings (throttled timers, deferred paint).
  if (opts.doc.visibilityState === 'hidden') return NOOP_TRACKER

  const page = classifyPageType(opts.pathname)
  const repeat = 'serviceWorker' in opts.nav
    ? Boolean((opts.nav.serviceWorker as { controller?: unknown } | undefined)?.controller)
    : undefined
  const rawConn = (opts.nav.connection as { effectiveType?: unknown } | undefined)?.effectiveType
  const conn = typeof rawConn === 'string' && rawConn.length > 0 ? rawConn : undefined

  let pins: number | undefined
  let pinTapAt: number | undefined
  let tap: number | undefined
  let lcp: number | undefined
  let done = false
  let observer: PerformanceObserver | null = null

  const readLcp = (entries: ReadonlyArray<{ startTime: number }>) => {
    const last = entries[entries.length - 1]
    if (last && Number.isFinite(last.startTime) && last.startTime >= 0) {
      lcp = Math.round(last.startTime)
    }
  }

  if (typeof opts.PerformanceObserverCtor === 'function') {
    try {
      observer = new opts.PerformanceObserverCtor((list) => readLcp(list.getEntries()))
      observer.observe({ type: 'largest-contentful-paint', buffered: true })
    } catch {
      observer = null
    }
  }

  function cleanup() {
    clearTimeout(timer)
    opts.doc.removeEventListener('visibilitychange', onVisibilityChange)
    opts.win.removeEventListener('pagehide', flush)
    opts.win.removeEventListener('pageshow', onPageShow)
    observer?.disconnect()
    observer = null
  }

  function flush() {
    if (done) return
    done = true
    try {
      if (observer && typeof observer.takeRecords === 'function') readLcp(observer.takeRecords())
    } catch { /* ignore unsupported takeRecords */ }
    cleanup()
    opts.send(encodePerfQuery({ page, pins, tap, lcp, repeat, conn }))
  }

  function onVisibilityChange() {
    if (opts.doc.visibilityState === 'hidden') flush()
  }

  // Back/forward-cache restores are not fresh page loads; never send for them.
  function onPageShow(event: Event) {
    if ((event as PageTransitionEvent).persisted) {
      done = true
      cleanup()
    }
  }

  const remaining = Math.max(0, PERF_FLUSH_MS - Math.max(0, Math.round(opts.now())))
  const timer = setTimeout(flush, remaining)
  opts.doc.addEventListener('visibilitychange', onVisibilityChange, { passive: true })
  opts.win.addEventListener('pagehide', flush, { passive: true })
  opts.win.addEventListener('pageshow', onPageShow, { passive: true })

  return {
    markMapPinsVisible() {
      if (done || page !== 'map' || pins !== undefined) return
      pins = Math.max(0, Math.round(opts.now()))
    },
    markPinTap() {
      if (done || pinTapAt !== undefined) return
      pinTapAt = opts.now()
    },
    markSpotVisible() {
      if (done || pinTapAt === undefined || tap !== undefined) return
      tap = Math.max(0, Math.round(opts.now() - pinTapAt))
    },
    destroy() {
      done = true
      cleanup()
    },
  }
}

let active: PerfTracker = NOOP_TRACKER

export function initPerf() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  active.destroy()
  active = createPerfTracker({
    pathname: window.location.pathname,
    doc: document,
    win: window,
    nav: navigator as unknown as Record<string, unknown>,
    now: () => (typeof performance !== 'undefined' ? performance.now() : 0),
    PerformanceObserverCtor: typeof PerformanceObserver !== 'undefined' ? PerformanceObserver : undefined,
    send: (query) => sendEventWithQuery('perf', query),
  })
}

export function markMapPinsVisible() { active.markMapPinsVisible() }
export function markPinTap() { active.markPinTap() }
export function markSpotVisible() { active.markSpotVisible() }

/** Tests only: clears module-level tracker state. */
export function resetPerf() {
  active.destroy()
  active = NOOP_TRACKER
}
