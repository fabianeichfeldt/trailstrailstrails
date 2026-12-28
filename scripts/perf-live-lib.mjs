import { setTimeout as delay } from 'node:timers/promises'

// Starting speed limits on Pixel 7 + slow 4G (1.6 Mbit/s, 150 ms) + 4x CPU throttle.
export const LIVE_PERF_BUDGETS = {
  pinsMs: 5000,   // baseline ~3.6 s
  pinTapMs: 2000, // baseline ~0.8 s
  tracksMs: 2000, // baseline ~0.8 s
}

export const LIVE_PERF_CONFIG = {
  runs: 5,
  maxFailedRuns: 1,
  geo: { lat: 49.45, lon: 11.08 },
  geoDelayMs: 160,
  network: {
    offline: false,
    downloadThroughput: 1.6e6 / 8,
    uploadThroughput: 750e3 / 8,
    latency: 150,
  },
  cpuThrottleRate: 4,
  selectorTimeoutMs: 30_000,
  waitDeployTimeoutSeconds: 300,
  waitDeployPollMs: 10_000,
}

const METRIC_META = [
  { key: 'pinsMs', label: 'Pins visible on `/map/`' },
  { key: 'pinTapMs', label: 'Pin tap to spot heading' },
  { key: 'tracksMs', label: 'Zoom in to tracks visible' },
]

export function isBlockedTrackingUrl(rawUrl) {
  try {
    const u = new URL(rawUrl)
    if (u.hostname === 'stats.eichfeldt.de' || u.hostname.endsWith('.stats.eichfeldt.de')) return true
    if (/\/add-visit(?:\/|$)/i.test(u.pathname)) return true
    return false
  } catch {
    return /stats\.eichfeldt\.de|\/add-visit/i.test(String(rawUrl))
  }
}

export async function installContextGuards(ctx, {
  geo = LIVE_PERF_CONFIG.geo,
  geoDelayMs = LIVE_PERF_CONFIG.geoDelayMs,
  onBlocked,
  onLeak,
} = {}) {
  // Never create fake visits in Umami or Supabase when benchmarking the live site.
  await ctx.route(isBlockedTrackingUrl, route => {
    onBlocked?.(route.request().url())
    return route.abort('blockedbyclient')
  })

  await ctx.route('**/geo', async route => {
    if (geoDelayMs > 0) await delay(geoDelayMs)
    return route.fulfill({
      json: geo,
      headers: { 'access-control-allow-origin': '*' },
    })
  })

  ctx.on('response', res => {
    const url = res.url()
    if (isBlockedTrackingUrl(url)) onLeak?.(url)
  })
}

function parseAttributes(tag) {
  const attrs = {}
  for (const m of tag.matchAll(/([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? ''
  }
  return attrs
}

export function extractEntryScript(html) {
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
    const attrs = parseAttributes(m[0])
    if (attrs.type === 'module' && attrs.src) return attrs.src
  }
  const importMap = html.match(/<script\b[^>]*type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i)
  if (importMap) {
    try {
      const parsed = JSON.parse(importMap[1])
      if (parsed?.imports?.['#entry']) return parsed.imports['#entry']
    } catch { /* ignore malformed importmap */ }
  }
  return null
}

export async function waitForEntryScript({
  baseUrl,
  expectedEntry,
  fetchImpl = fetch,
  sleepImpl = delay,
  nowImpl = Date.now,
  timeoutMs = LIVE_PERF_CONFIG.waitDeployTimeoutSeconds * 1000,
  pollMs = LIVE_PERF_CONFIG.waitDeployPollMs,
}) {
  const target = `${baseUrl.replace(/\/+$/, '')}/map/`
  const started = nowImpl()
  let attempts = 0
  let lastActual = null
  let lastError = null

  while (true) {
    attempts++
    try {
      const res = await fetchImpl(target, { cache: 'no-store' })
      if (!res.ok) {
        lastError = `HTTP ${res.status}`
      } else {
        lastActual = extractEntryScript(await res.text())
        lastError = null
        if (lastActual === expectedEntry) {
          return { matched: true, actual: lastActual, elapsedMs: nowImpl() - started, attempts }
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }

    const elapsed = nowImpl() - started
    if (elapsed >= timeoutMs) {
      const seen = lastActual ?? (lastError ? `error: ${lastError}` : 'none')
      throw new Error(
        `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for entry script ${expectedEntry} at ${target} (last seen: ${seen})`,
      )
    }
    await sleepImpl(Math.min(pollMs, timeoutMs - elapsed))
  }
}

export function median(values) {
  if (!values.length) throw new Error('Cannot compute median of empty array')
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

export function aggregateRuns(
  runs,
  budgets = LIVE_PERF_BUDGETS,
  maxFailedRuns = LIVE_PERF_CONFIG.maxFailedRuns,
) {
  const succeeded = runs.filter(r => r.ok)
  const failed = runs.filter(r => !r.ok)

  if (failed.length > maxFailedRuns || succeeded.length === 0) {
    return {
      status: 'error',
      ok: false,
      failedCount: failed.length,
      succeededCount: succeeded.length,
      maxFailedRuns,
      failedRuns: failed,
      metrics: [],
      runs,
    }
  }

  const metrics = METRIC_META.map(({ key, label }) => {
    const values = succeeded.map(r => r[key])
    const med = median(values)
    const limit = budgets[key]
    return { key, label, values, median: med, limit, ok: med <= limit }
  })

  const allWithinBudget = metrics.every(m => m.ok)
  return {
    status: allWithinBudget ? 'pass' : 'slow',
    ok: allWithinBudget,
    failedCount: failed.length,
    succeededCount: succeeded.length,
    maxFailedRuns,
    failedRuns: failed,
    metrics,
    runs,
  }
}

export function formatLiveReport(result, { baseUrl, entryScript, blockedCount = 0 } = {}) {
  const lines = [
    '### Live Performance Check',
    '',
    `- **Target:** ${baseUrl || 'unknown'}`,
    `- **Entry script:** \`${entryScript || 'unknown'}\``,
    '- **Conditions:** Pixel 7, empty cache, 1.6 Mbit/s down, 750 kbit/s up, 150 ms latency, 4x CPU, `/geo` mocked to Nuremberg (49.45, 11.08)',
    `- **Tracking blocked:** \`stats.eichfeldt.de\` + \`add-visit\` (${blockedCount} requests blocked)`,
    '',
  ]

  if (result.status === 'error') {
    lines.push(`**Result: ERROR** (${result.failedCount} of ${result.runs.length} runs failed; tolerance is ${result.maxFailedRuns}).`, '')
    for (const r of result.failedRuns) {
      lines.push(`- Run ${r.run}: ${r.error}`)
    }
    return lines.join('\n') + '\n'
  }

  lines.push('| Metric | Median | Limit | Runs (ms) | Status |')
  lines.push('|---|---:|---:|---|---|')
  for (const m of result.metrics) {
    lines.push(`| ${m.label} | ${m.median} ms | ${m.limit} ms | ${m.values.join(', ')} | ${m.ok ? 'PASS' : 'SLOW'} |`)
  }

  if (result.failedCount > 0) {
    lines.push('', `> Note: ${result.failedCount} failed run tolerated (median from ${result.succeededCount} successful runs):`)
    for (const r of result.failedRuns) {
      lines.push(`> - Run ${r.run}: ${r.error}`)
    }
  }

  return lines.join('\n') + '\n'
}
