import { describe, test, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  LIVE_PERF_BUDGETS,
  LIVE_PERF_CONFIG,
  isBlockedTrackingUrl,
  installContextGuards,
  extractEntryScript,
  waitForEntryScript,
  median,
  aggregateRuns,
  formatLiveReport,
} from './perf-live-lib.mjs'

describe('tracking request blocking', () => {
  test('blocks Umami (stats.eichfeldt.de) and Supabase add-visit requests', () => {
    expect(isBlockedTrackingUrl('https://stats.eichfeldt.de/script.js')).toBe(true)
    expect(isBlockedTrackingUrl('https://stats.eichfeldt.de/api/send')).toBe(true)
    expect(isBlockedTrackingUrl('https://sub.stats.eichfeldt.de/pixel')).toBe(true)
    expect(isBlockedTrackingUrl('https://example.supabase.co/functions/v1/add-visit')).toBe(true)
    expect(isBlockedTrackingUrl('https://example.supabase.co/functions/v1/add-visit?foo=1')).toBe(true)
  })

  test('allows normal app, Supabase read, and tile requests', () => {
    expect(isBlockedTrackingUrl('https://trailradar.org/map/')).toBe(false)
    expect(isBlockedTrackingUrl('https://example.supabase.co/rest/v1/trails?select=*')).toBe(false)
    expect(isBlockedTrackingUrl('https://example.supabase.co/functions/v1/trail-details')).toBe(false)
    expect(isBlockedTrackingUrl('https://a.tile.openstreetmap.org/10/543/349.png')).toBe(false)
  })

  test('installContextGuards aborts tracking requests, mocks /geo to Nuremberg, and detects response leaks', async () => {
    const routes: { matcher: any; handler: any }[] = []
    const listeners: Record<string, ((arg: any) => void)[]> = {}
    const fakeCtx = {
      route: vi.fn(async (matcher: any, handler: any) => { routes.push({ matcher, handler }) }),
      on: vi.fn((event: string, fn: (arg: any) => void) => {
        (listeners[event] ||= []).push(fn)
      }),
    }
    const blocked: string[] = []
    const leaked: string[] = []

    await installContextGuards(fakeCtx, {
      geoDelayMs: 0,
      onBlocked: url => blocked.push(url),
      onLeak: url => leaked.push(url),
    })

    // Tracking route blocks both stats.eichfeldt.de and add-visit
    const trackingRoute = routes.find(r => typeof r.matcher === 'function')!
    expect(trackingRoute.matcher('https://stats.eichfeldt.de/script.js')).toBe(true)
    expect(trackingRoute.matcher('https://example.supabase.co/functions/v1/add-visit')).toBe(true)
    const abort = vi.fn()
    await trackingRoute.handler({
      request: () => ({ url: () => 'https://example.supabase.co/functions/v1/add-visit' }),
      abort,
    })
    expect(abort).toHaveBeenCalledWith('blockedbyclient')
    expect(blocked).toEqual(['https://example.supabase.co/functions/v1/add-visit'])

    // /geo route returns Nuremberg
    const geoRoute = routes.find(r => r.matcher === '**/geo')!
    const fulfill = vi.fn()
    await geoRoute.handler({ fulfill })
    expect(fulfill).toHaveBeenCalledWith({
      json: LIVE_PERF_CONFIG.geo,
      headers: { 'access-control-allow-origin': '*' },
    })

    // Response listener flags any unblocked tracking response as a leak
    for (const fn of listeners.response || []) {
      fn({ url: () => 'https://stats.eichfeldt.de/api/send' })
      fn({ url: () => 'https://trailradar.org/map/' })
    }
    expect(leaked).toEqual(['https://stats.eichfeldt.de/api/send'])
  })
})

describe('extractEntryScript & waitForEntryScript', () => {
  test('extracts module entry script regardless of attribute order', () => {
    expect(extractEntryScript('<script type="module" src="/_nuxt/B2dxTw1-.js" crossorigin></script>'))
      .toBe('/_nuxt/B2dxTw1-.js')
    expect(extractEntryScript('<script crossorigin src="/_nuxt/e7WP37EC.js" type="module"></script>'))
      .toBe('/_nuxt/e7WP37EC.js')
    expect(extractEntryScript('<script type="importmap">{"imports":{"#entry":"/_nuxt/abc.js"}}</script>'))
      .toBe('/_nuxt/abc.js')
    expect(extractEntryScript('<html><body>nothing</body></html>')).toBeNull()
  })

  test('waits until the live page serves the expected entry script', async () => {
    const htmls = [
      '<script type="module" src="/_nuxt/old.js"></script>',
      '<script type="module" src="/_nuxt/old.js"></script>',
      '<script type="module" src="/_nuxt/new.js"></script>',
    ]
    let calls = 0
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => htmls[calls++]!,
    }))
    const sleepImpl = vi.fn(async () => {})

    const res = await waitForEntryScript({
      baseUrl: 'https://trailradar.org',
      expectedEntry: '/_nuxt/new.js',
      fetchImpl,
      sleepImpl,
      timeoutMs: 60_000,
      pollMs: 10_000,
    })

    expect(res.matched).toBe(true)
    expect(res.actual).toBe('/_nuxt/new.js')
    expect(res.attempts).toBe(3)
    expect(sleepImpl).toHaveBeenCalledTimes(2)
  })

  test('fails with a clear error when the new entry script does not appear before timeout', async () => {
    let now = 0
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => '<script type="module" src="/_nuxt/old.js"></script>',
    }))
    const sleepImpl = vi.fn(async (ms: number) => { now += ms })

    await expect(waitForEntryScript({
      baseUrl: 'https://trailradar.org',
      expectedEntry: '/_nuxt/new.js',
      fetchImpl,
      sleepImpl,
      nowImpl: () => now,
      timeoutMs: 25_000,
      pollMs: 10_000,
    })).rejects.toThrow(/\/_nuxt\/new\.js.*\/_nuxt\/old\.js/)
  })
})

describe('median & aggregateRuns', () => {
  test('computes median for odd and even run counts', () => {
    expect(median([500, 100, 300, 400, 200])).toBe(300)
    expect(median([400, 100, 300, 200])).toBe(250)
  })

  test('passes when all 5 runs succeed and medians are within budget', () => {
    const runs = [
      { run: 1, ok: true, pinsMs: 3600, pinTapMs: 800, tracksMs: 850 },
      { run: 2, ok: true, pinsMs: 3500, pinTapMs: 750, tracksMs: 800 },
      { run: 3, ok: true, pinsMs: 3700, pinTapMs: 820, tracksMs: 790 },
      { run: 4, ok: true, pinsMs: 3800, pinTapMs: 900, tracksMs: 900 },
      { run: 5, ok: true, pinsMs: 3400, pinTapMs: 700, tracksMs: 760 },
    ]
    const agg = aggregateRuns(runs, LIVE_PERF_BUDGETS)
    expect(agg.status).toBe('pass')
    expect(agg.ok).toBe(true)
    expect(agg.metrics.find(m => m.key === 'pinsMs')!.median).toBe(3600)
    expect(agg.metrics.find(m => m.key === 'pinTapMs')!.median).toBe(800)
    expect(agg.metrics.find(m => m.key === 'tracksMs')!.median).toBe(800)
  })

  test('tolerates 1 failed run out of 5 and evaluates the median of the 4 successful runs', () => {
    const runs = [
      { run: 1, ok: false, error: 'Navigation timeout' },
      { run: 2, ok: true, pinsMs: 3400, pinTapMs: 700, tracksMs: 700 },
      { run: 3, ok: true, pinsMs: 3600, pinTapMs: 800, tracksMs: 800 },
      { run: 4, ok: true, pinsMs: 3800, pinTapMs: 900, tracksMs: 900 },
      { run: 5, ok: true, pinsMs: 4000, pinTapMs: 1000, tracksMs: 1000 },
    ]
    const agg = aggregateRuns(runs, LIVE_PERF_BUDGETS)
    expect(agg.status).toBe('pass')
    expect(agg.ok).toBe(true)
    expect(agg.failedCount).toBe(1)
    expect(agg.metrics.find(m => m.key === 'pinsMs')!.median).toBe(3700)
    const report = formatLiveReport(agg, { baseUrl: 'https://trailradar.org', entryScript: '/_nuxt/x.js' })
    expect(report).toContain('1 failed run tolerated')
  })

  test('reports an error (not slow) when more than 1 run fails', () => {
    const runs = [
      { run: 1, ok: false, error: 'net::ERR_CONNECTION_RESET' },
      { run: 2, ok: false, error: 'Timeout waiting for pins' },
      { run: 3, ok: true, pinsMs: 3600, pinTapMs: 800, tracksMs: 800 },
      { run: 4, ok: true, pinsMs: 3500, pinTapMs: 790, tracksMs: 810 },
      { run: 5, ok: true, pinsMs: 3700, pinTapMs: 810, tracksMs: 790 },
    ]
    const agg = aggregateRuns(runs, LIVE_PERF_BUDGETS)
    expect(agg.status).toBe('error')
    expect(agg.ok).toBe(false)
    const report = formatLiveReport(agg, { baseUrl: 'https://trailradar.org', entryScript: '/_nuxt/x.js' })
    expect(report).toContain('ERROR')
    expect(report).toContain('net::ERR_CONNECTION_RESET')
    expect(report).not.toContain('SLOW')
  })

  test('reports slow when a median exceeds its limit', () => {
    const runs = [
      { run: 1, ok: true, pinsMs: 5500, pinTapMs: 800, tracksMs: 800 },
      { run: 2, ok: true, pinsMs: 5200, pinTapMs: 800, tracksMs: 800 },
      { run: 3, ok: true, pinsMs: 5300, pinTapMs: 800, tracksMs: 800 },
      { run: 4, ok: true, pinsMs: 5100, pinTapMs: 800, tracksMs: 800 },
      { run: 5, ok: true, pinsMs: 5400, pinTapMs: 800, tracksMs: 800 },
    ]
    const agg = aggregateRuns(runs, LIVE_PERF_BUDGETS)
    expect(agg.status).toBe('slow')
    expect(agg.ok).toBe(false)
    expect(agg.metrics.find(m => m.key === 'pinsMs')!.ok).toBe(false)
    expect(agg.metrics.find(m => m.key === 'pinTapMs')!.ok).toBe(true)
    const report = formatLiveReport(agg, { baseUrl: 'https://trailradar.org', entryScript: '/_nuxt/x.js' })
    expect(report).toContain('SLOW')
  })
})

describe('workflow wiring & concurrency invariants', () => {
  const ROOT = new URL('../', import.meta.url).pathname
  const deployYml = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8')
  const perfLiveYml = readFileSync(join(ROOT, '.github/workflows/perf-live.yml'), 'utf8')

  test('perf-live.yml supports workflow_call, workflow_dispatch, schedule and minimal permissions', () => {
    expect(perfLiveYml).toContain('workflow_call:')
    expect(perfLiveYml).toContain('workflow_dispatch:')
    expect(perfLiveYml).toContain('schedule:')
    expect(perfLiveYml).toMatch(/permissions:\n  contents: read\n/)
    expect(perfLiveYml).not.toMatch(/write/)
    expect(perfLiveYml).toContain('group: perf-live')
    expect(perfLiveYml).toContain('cancel-in-progress: false')
  })

  test('deploy.yml runs perf-budget on branches without generate, checks real build before upload, and calls perf-live after deploy', () => {
    const budgetJob = deployYml.split(/\n  perf-budget:\n/)[1]!.split(/\n  build:\n/)[0]!
    expect(budgetJob).toContain('npm run build')
    expect(budgetJob).not.toContain('generate')
    expect(budgetJob).toContain('https://placeholder.supabase.co')

    const buildJob = deployYml.split(/\n  build:\n/)[1]!.split(/\n  deploy:\n/)[0]!
    expect(buildJob.indexOf('npm run perf:budget')).toBeGreaterThan(-1)
    expect(buildJob.indexOf('npm run perf:budget')).toBeLessThan(buildJob.indexOf('upload-pages-artifact'))

    const liveCall = deployYml.split(/\n  perf-live:\n/)[1]!
    expect(liveCall).toContain('needs: [build, deploy]')
    expect(liveCall).toContain('uses: ./.github/workflows/perf-live.yml')
    expect(liveCall).toContain('expected_entry: ${{ needs.build.outputs.entry_script }}')
    expect(liveCall).toContain('contents: read')
  })
})
