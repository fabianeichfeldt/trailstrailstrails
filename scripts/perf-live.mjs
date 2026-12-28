#!/usr/bin/env node
// Measures live first-visit speed on Pixel 7 + slow 4G + 4x CPU, blocking all analytics/visit calls.
// Usage:
//   node scripts/perf-live.mjs <baseUrl> [--runs 5] [--expect-entry /_nuxt/x.js] [--wait-seconds 300] [--out file.json]
//   node scripts/perf-live.mjs --print-entry <htmlPath>
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { chromium, devices } from '@playwright/test'
import {
  LIVE_PERF_BUDGETS,
  LIVE_PERF_CONFIG,
  aggregateRuns,
  extractEntryScript,
  formatLiveReport,
  installContextGuards,
  waitForEntryScript,
} from './perf-live-lib.mjs'

class TrackingLeakError extends Error {}

function parseArgs(argv) {
  const opts = {
    baseUrl: null,
    printEntry: null,
    runs: LIVE_PERF_CONFIG.runs,
    expectEntry: null,
    waitSeconds: LIVE_PERF_CONFIG.waitDeployTimeoutSeconds,
    out: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--print-entry') opts.printEntry = argv[++i]
    else if (a === '--runs') opts.runs = Number(argv[++i])
    else if (a === '--expect-entry') opts.expectEntry = argv[++i]
    else if (a === '--wait-seconds') opts.waitSeconds = Number(argv[++i])
    else if (a === '--out') opts.out = argv[++i]
    else if (!a.startsWith('-') && !opts.baseUrl) opts.baseUrl = a
    else throw new Error(`Unknown argument: ${a}`)
  }
  return opts
}

async function openThrottledPage(browser, blockedUrls, leakedUrls) {
  const ctx = await browser.newContext({
    ...devices['Pixel 7'],
    // Keep cache empty and avoid SW install jitter; precache size is guarded separately by perf-budget.
    serviceWorkers: 'block',
  })
  await installContextGuards(ctx, {
    onBlocked: url => blockedUrls.push(url),
    onLeak: url => leakedUrls.push(url),
  })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await cdp.send('Network.emulateNetworkConditions', LIVE_PERF_CONFIG.network)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: LIVE_PERF_CONFIG.cpuThrottleRate })
  return { ctx, page }
}

async function findClickablePin(page, selector) {
  const handles = await page.locator(selector).all()
  let fallback = null
  for (const h of handles) {
    const box = await h.boundingBox()
    if (!box) continue
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    const clickable = await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest('.leaflet-marker-icon'),
      [cx, cy],
    )
    if (!clickable) continue
    if (box.x > 70 && box.x < 320 && box.y > 180 && box.y < 620) return { cx, cy }
    if (!fallback) fallback = { cx, cy }
  }
  return fallback
}

async function measureOnce(browser, baseUrl, blockedUrls, leakedUrls) {
  const timeout = LIVE_PERF_CONFIG.selectorTimeoutMs
  const pinSel = '.leaflet-marker-icon.leaflet-interactive:not(.marker-cluster)'

  // Pass 1: cold /map load until pins show, then immediate pin tap to spot heading.
  let pinsMs
  let pinTapMs
  {
    const { ctx, page } = await openThrottledPage(browser, blockedUrls, leakedUrls)
    try {
      const t0 = Date.now()
      await page.goto(`${baseUrl}/map/`, { waitUntil: 'commit', timeout })
      await page.waitForSelector(pinSel, { state: 'attached', timeout })
      pinsMs = Date.now() - t0

      const pin = await findClickablePin(page, pinSel)
      if (!pin) throw new Error('No clickable spot pin found in viewport')
      const tTap = Date.now()
      await page.mouse.click(pin.cx, pin.cy)
      await page.waitForSelector('.trails-page h1', { state: 'visible', timeout })
      pinTapMs = Date.now() - tTap
    } finally {
      await ctx.close()
    }
  }

  // Pass 2: cold /map load, zoom in twice, measure time until GPX tracks render.
  let tracksMs
  {
    const { ctx, page } = await openThrottledPage(browser, blockedUrls, leakedUrls)
    try {
      await page.goto(`${baseUrl}/map/`, { waitUntil: 'commit', timeout })
      await page.waitForSelector('.leaflet-marker-icon', { state: 'attached', timeout })
      for (let i = 0; i < 2; i++) {
        await page.locator('.leaflet-control-zoom-in').dispatchEvent('click')
        await page.waitForTimeout(600)
      }
      const tZoom = Date.now()
      await page.waitForSelector('.leaflet-overlay-pane path', { state: 'attached', timeout })
      tracksMs = Date.now() - tZoom
    } finally {
      await ctx.close()
    }
  }

  if (leakedUrls.length > 0) {
    throw new TrackingLeakError(`Blocked tracking request leaked through: ${leakedUrls.join(', ')}`)
  }
  return { pinsMs, pinTapMs, tracksMs }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  if (opts.printEntry) {
    const entry = extractEntryScript(readFileSync(resolve(opts.printEntry), 'utf8'))
    if (!entry) throw new Error(`No module entry script found in ${opts.printEntry}`)
    process.stdout.write(entry + '\n')
    return
  }

  if (!opts.baseUrl) {
    throw new Error('Usage: node scripts/perf-live.mjs <baseUrl> [--runs 5] [--expect-entry <script>] [--wait-seconds 300] [--out <file>]')
  }
  const baseUrl = opts.baseUrl.replace(/\/+$/, '')

  let entryScript = null
  if (opts.expectEntry) {
    console.log(`Waiting for ${baseUrl}/map/ to serve ${opts.expectEntry} (up to ${opts.waitSeconds}s)...`)
    const waited = await waitForEntryScript({
      baseUrl,
      expectedEntry: opts.expectEntry,
      timeoutMs: opts.waitSeconds * 1000,
    })
    entryScript = waited.actual
    console.log(`Live site serves ${entryScript} after ${Math.round(waited.elapsedMs / 1000)}s (${waited.attempts} check(s)).`)
  } else {
    const res = await fetch(`${baseUrl}/map/`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`Failed to fetch ${baseUrl}/map/: HTTP ${res.status}`)
    entryScript = extractEntryScript(await res.text())
  }

  const browser = await chromium.launch()
  const runs = []
  const blockedUrls = []
  const leakedUrls = []

  try {
    for (let i = 1; i <= opts.runs; i++) {
      try {
        const m = await measureOnce(browser, baseUrl, blockedUrls, leakedUrls)
        runs.push({ run: i, ok: true, ...m })
        console.log(`Run ${i}/${opts.runs}: pins=${m.pinsMs}ms, pinTap=${m.pinTapMs}ms, tracks=${m.tracksMs}ms`)
      } catch (err) {
        if (err instanceof TrackingLeakError) throw err
        const message = err instanceof Error ? err.message : String(err)
        runs.push({ run: i, ok: false, error: message })
        console.error(`Run ${i}/${opts.runs} ERROR: ${message}`)
      }
    }
  } finally {
    await browser.close()
  }

  const result = aggregateRuns(runs, LIVE_PERF_BUDGETS)
  const report = formatLiveReport(result, { baseUrl, entryScript, blockedCount: blockedUrls.length })

  process.stdout.write('\n' + report)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n')
  }

  if (opts.out) {
    const outPath = resolve(opts.out)
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, JSON.stringify({
      timestamp: new Date().toISOString(),
      baseUrl,
      entryScript,
      budgets: LIVE_PERF_BUDGETS,
      blockedTrackingCount: blockedUrls.length,
      result,
    }, null, 2) + '\n')
  }

  if (result.status === 'error') {
    console.error(`\nLive performance check failed with errors (${result.failedCount}/${runs.length} runs errored).`)
    process.exit(1)
  }
  if (result.status === 'slow') {
    const slow = result.metrics.filter(m => !m.ok).map(m => `${m.label} (${m.median} ms > ${m.limit} ms)`).join(', ')
    console.error(`\nLive performance budget exceeded: ${slow}`)
    process.exit(1)
  }
}

main().catch(err => {
  console.error(`perf-live: ${err.message}`)
  process.exit(1)
})
