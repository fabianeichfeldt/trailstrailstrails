import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

// All size limits are transfer sizes: gzip for text (JS, CSS, HTML, JSON, SVG, webmanifest),
// raw bytes for already-compressed files (woff2, webp, png, jpg, etc.).
export const PERF_BUDGETS = {
  precacheTotalBytes: 700_000,   // 0.70 MB (baseline ~0.52 MB)
  mapInitialJsBytes: 320_000,    // 320 kB (baseline ~245 kB, incl. prefetched Leaflet)
  mapInitialCssBytes: 35_000,    // 35 kB (baseline ~21 kB)
  allowedPrecacheImages: ['assets/logo.webp'],
}

const TEXT_EXT_RE = /\.(?:js|mjs|cjs|css|html|htm|json|svg|xml|txt|webmanifest|csv|map)$/i
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|ico|svg)$/i
const TOP_OFFENDERS = 5

export function isCompressibleText(filePath) {
  return TEXT_EXT_RE.test(filePath)
}

export function isImageFile(filePath) {
  return IMAGE_EXT_RE.test(filePath)
}

export function transferSize(buffer, filePath) {
  return isCompressibleText(filePath) ? gzipSync(buffer).length : buffer.length
}

function normalizeRelPath(url) {
  return url.split(/[?#]/)[0].replace(/^\/+/, '')
}

function isLocalAssetUrl(url) {
  return Boolean(url) && !/^(?:https?:)?\/\//i.test(url) && !url.startsWith('data:')
}

export function parsePrecacheEntries(swSource) {
  const match = swSource.match(/precacheAndRoute\s*\(\s*\[([\s\S]*?)\]/)
  if (!match) throw new Error('sw.js does not contain a precacheAndRoute([...]) manifest')
  const seen = new Set()
  const entries = []
  for (const m of match[1].matchAll(/\burl\s*:\s*["']([^"']+)["']/g)) {
    const rel = normalizeRelPath(m[1])
    if (!seen.has(rel)) {
      seen.add(rel)
      entries.push(rel)
    }
  }
  if (entries.length === 0) throw new Error('sw.js precacheAndRoute manifest has no entries')
  return entries
}

function parseAttributes(tag) {
  const attrs = {}
  for (const m of tag.matchAll(/([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? ''
  }
  return attrs
}

export function parseMapInitialAssets(html) {
  const jsSet = new Set()
  const cssSet = new Set()

  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttributes(m[0])
    const href = attrs.href
    if (!isLocalAssetUrl(href)) continue
    const rels = (attrs.rel || '').toLowerCase().split(/\s+/)
    const as = (attrs.as || '').toLowerCase()
    const rel = normalizeRelPath(href)
    if (rels.includes('stylesheet')) {
      cssSet.add(rel)
    } else if (rels.includes('modulepreload')) {
      jsSet.add(rel)
    } else if (rels.includes('preload') || rels.includes('prefetch')) {
      if (as === 'script' || /\.m?js$/i.test(rel)) jsSet.add(rel)
      else if (as === 'style' || /\.css$/i.test(rel)) cssSet.add(rel)
    }
  }

  for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
    const attrs = parseAttributes(m[0])
    if (!isLocalAssetUrl(attrs.src)) continue
    jsSet.add(normalizeRelPath(attrs.src))
  }

  return { js: [...jsSet], css: [...cssSet] }
}

function measureFile(outputDir, relPath) {
  const abs = join(outputDir, relPath)
  if (!existsSync(abs)) throw new Error(`Referenced build asset not found: ${relPath}`)
  const buf = readFileSync(abs)
  const gzipped = isCompressibleText(relPath)
  return {
    path: relPath,
    rawBytes: buf.length,
    transferBytes: gzipped ? gzipSync(buf).length : buf.length,
    gzipped,
  }
}

export function evaluateBudgets(outputDir, budgets = PERF_BUDGETS) {
  const swPath = join(outputDir, 'sw.js')
  if (!existsSync(swPath)) throw new Error(`Service worker not found: ${swPath}`)
  const mapHtmlPath = join(outputDir, 'map', 'index.html')
  if (!existsSync(mapHtmlPath)) throw new Error(`Prerendered /map HTML not found: ${mapHtmlPath}`)

  const precachePaths = parsePrecacheEntries(readFileSync(swPath, 'utf8'))
  const precacheFiles = precachePaths.map(p => measureFile(outputDir, p))
  const precacheTotal = precacheFiles.reduce((sum, f) => sum + f.transferBytes, 0)

  const allowedImages = new Set(budgets.allowedPrecacheImages.map(normalizeRelPath))
  const disallowedImages = precacheFiles
    .filter(f => isImageFile(f.path) && !allowedImages.has(f.path))
    .sort((a, b) => b.transferBytes - a.transferBytes)

  const mapAssets = parseMapInitialAssets(readFileSync(mapHtmlPath, 'utf8'))
  const mapJsFiles = mapAssets.js.map(p => measureFile(outputDir, p))
  const mapCssFiles = mapAssets.css.map(p => measureFile(outputDir, p))
  const mapJsTotal = mapJsFiles.reduce((sum, f) => sum + f.transferBytes, 0)
  const mapCssTotal = mapCssFiles.reduce((sum, f) => sum + f.transferBytes, 0)

  const bySizeDesc = files => [...files].sort((a, b) => b.transferBytes - a.transferBytes).slice(0, TOP_OFFENDERS)

  const checks = [
    {
      id: 'precache-total',
      label: 'SW precache total',
      actual: precacheTotal,
      limit: budgets.precacheTotalBytes,
      unit: 'bytes',
      ok: precacheTotal <= budgets.precacheTotalBytes,
      offenders: bySizeDesc(precacheFiles),
    },
    {
      id: 'precache-images',
      label: 'SW precache non-logo images',
      actual: disallowedImages.length,
      limit: 0,
      unit: 'count',
      ok: disallowedImages.length === 0,
      offenders: disallowedImages,
    },
    {
      id: 'map-initial-js',
      label: '`/map` initial JS',
      actual: mapJsTotal,
      limit: budgets.mapInitialJsBytes,
      unit: 'bytes',
      ok: mapJsTotal <= budgets.mapInitialJsBytes,
      offenders: bySizeDesc(mapJsFiles),
    },
    {
      id: 'map-initial-css',
      label: '`/map` initial CSS',
      actual: mapCssTotal,
      limit: budgets.mapInitialCssBytes,
      unit: 'bytes',
      ok: mapCssTotal <= budgets.mapInitialCssBytes,
      offenders: bySizeDesc(mapCssFiles),
    },
  ]

  return {
    ok: checks.every(c => c.ok),
    checks,
    precacheCount: precacheFiles.length,
    mapJsCount: mapJsFiles.length,
    mapCssCount: mapCssFiles.length,
  }
}

export function formatBytes(bytes) {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(2)} MB`
  return `${(bytes / 1_000).toFixed(1)} kB`
}

function formatCheckValue(value, unit) {
  if (unit === 'count') return String(value)
  if (value >= 500_000 && value < 1_000_000) return `${formatBytes(value)} (${(value / 1_000_000).toFixed(2)} MB)`
  return formatBytes(value)
}

export function formatBudgetReport(result) {
  const lines = [
    '### Build Size Budget',
    '',
    'Transfer sizes: gzip for text (JS, CSS, HTML, JSON, SVG, webmanifest), raw bytes for already-compressed files (woff2, images).',
    '',
    '| Check | Actual | Limit | Status |',
    '|---|---:|---:|---|',
  ]

  for (const c of result.checks) {
    lines.push(`| ${c.label} | ${formatCheckValue(c.actual, c.unit)} | ${formatCheckValue(c.limit, c.unit)} | ${c.ok ? 'PASS' : 'FAIL'} |`)
  }

  const failed = result.checks.filter(c => !c.ok)
  if (failed.length > 0) {
    lines.push('', '#### Largest offenders')
    for (const c of failed) {
      lines.push('', `**${c.label}** (${formatCheckValue(c.actual, c.unit)} > ${formatCheckValue(c.limit, c.unit)}):`)
      const shown = c.offenders.slice(0, 10)
      for (const o of shown) {
        const kind = o.gzipped ? 'gzip' : 'raw'
        lines.push(`- \`${o.path}\` — ${formatBytes(o.transferBytes)} (${kind})`)
      }
      if (c.offenders.length > shown.length) {
        lines.push(`- ... and ${c.offenders.length - shown.length} more`)
      }
    }
  }

  return lines.join('\n') + '\n'
}
