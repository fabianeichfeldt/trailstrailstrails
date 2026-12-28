import { describe, test, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { gzipSync } from 'node:zlib'
import {
  PERF_BUDGETS,
  isCompressibleText,
  isImageFile,
  transferSize,
  parsePrecacheEntries,
  parseMapInitialAssets,
  evaluateBudgets,
  formatBudgetReport,
} from './perf-budget-lib.mjs'

function makeOutputDir(files: Record<string, string | Buffer>) {
  const dir = mkdtempSync(join(tmpdir(), 'perf-budget-test-'))
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content)
  }
  return dir
}

describe('transferSize & file classification', () => {
  test('gzips text assets and keeps already-compressed binaries raw', () => {
    const text = Buffer.from('const x = "trailradar";\n'.repeat(200))
    expect(isCompressibleText('_nuxt/app.js')).toBe(true)
    expect(isCompressibleText('_nuxt/entry.css')).toBe(true)
    expect(isCompressibleText('assets/icon.svg')).toBe(true)
    expect(isCompressibleText('manifest.webmanifest')).toBe(true)
    expect(transferSize(text, '_nuxt/app.js')).toBe(gzipSync(text).length)
    expect(transferSize(text, '_nuxt/app.js')).toBeLessThan(text.length)

    const binary = Buffer.alloc(1024, 0xab)
    expect(isCompressibleText('assets/logo.webp')).toBe(false)
    expect(isCompressibleText('_nuxt/fa-solid.woff2')).toBe(false)
    expect(transferSize(binary, 'assets/logo.webp')).toBe(1024)
    expect(transferSize(binary, '_nuxt/fa-solid.woff2')).toBe(1024)
  })

  test('detects image extensions case-insensitively', () => {
    expect(isImageFile('assets/logo.webp')).toBe(true)
    expect(isImageFile('assets/hero.PNG')).toBe(true)
    expect(isImageFile('assets/photo.jpg')).toBe(true)
    expect(isImageFile('assets/icon.svg')).toBe(true)
    expect(isImageFile('_nuxt/app.js')).toBe(false)
    expect(isImageFile('_nuxt/fa-solid.woff2')).toBe(false)
  })
})

describe('parsePrecacheEntries', () => {
  test('extracts normalized paths from Workbox precacheAndRoute', () => {
    const sw = `define(["./workbox-123"],function(n){n.precacheAndRoute([{url:"_nuxt/app.js",revision:null},{revision:"abc",url:"/assets/logo.webp"},{url:"_nuxt/app.js",revision:null}],{})})`
    expect(parsePrecacheEntries(sw)).toEqual(['_nuxt/app.js', 'assets/logo.webp'])
  })

  test('throws when precacheAndRoute is missing or empty', () => {
    expect(() => parsePrecacheEntries('self.addEventListener("fetch", () => {})')).toThrow(/precacheAndRoute/)
    expect(() => parsePrecacheEntries('n.precacheAndRoute([],{})')).toThrow(/no entries/i)
  })
})

describe('parseMapInitialAssets', () => {
  test('collects stylesheets, modulepreload, module scripts, and prefetch assets without duplicates', () => {
    const html = [
      '<link rel="stylesheet" href="/_nuxt/entry.css" crossorigin>',
      '<link crossorigin href="/_nuxt/search.css" rel="stylesheet">',
      '<link rel="modulepreload" as="script" crossorigin href="/_nuxt/entry.js">',
      '<link rel="modulepreload" as="script" href="/_nuxt/chunk.js">',
      '<script type="module" src="/_nuxt/entry.js" crossorigin></script>',
      '<link rel="prefetch" as="script" href="/_nuxt/leaflet.js">',
      '<link rel="prefetch" as="style" href="/_nuxt/extra.css">',
      '<script defer src="https://stats.eichfeldt.de/script.js"></script>',
      '<link rel="stylesheet" href="https://cdn.example.com/ext.css">',
    ].join('')
    expect(parseMapInitialAssets(html)).toEqual({
      js: ['_nuxt/entry.js', '_nuxt/chunk.js', '_nuxt/leaflet.js'],
      css: ['_nuxt/entry.css', '_nuxt/search.css', '_nuxt/extra.css'],
    })
  })
})

describe('evaluateBudgets', () => {
  const baseFiles = {
    'sw.js': 'n.precacheAndRoute([{url:"_nuxt/entry.js",revision:null},{url:"_nuxt/entry.css",revision:null},{url:"assets/logo.webp",revision:"1"}],{})',
    'map/index.html': '<link rel="stylesheet" href="/_nuxt/entry.css"><link rel="modulepreload" href="/_nuxt/entry.js"><script type="module" src="/_nuxt/entry.js"></script>',
    '_nuxt/entry.js': 'console.log("hello");',
    '_nuxt/entry.css': 'body{color:#000}',
    'assets/logo.webp': Buffer.alloc(7000, 1),
  }

  test('passes when all metrics are within budget and only logo.webp is precached', () => {
    const dir = makeOutputDir(baseFiles)
    try {
      const res = evaluateBudgets(dir)
      expect(res.ok).toBe(true)
      expect(res.checks.every(c => c.ok)).toBe(true)
      const report = formatBudgetReport(res)
      expect(report).toContain('gzip for text')
      expect(report).toContain('PASS')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('fails and names largest offending images when non-logo images enter the precache', () => {
    const dir = makeOutputDir({
      ...baseFiles,
      'sw.js': 'n.precacheAndRoute([{url:"_nuxt/entry.js",revision:null},{url:"assets/logo.webp",revision:"1"},{url:"assets/hero-desktop.webp",revision:"2"},{url:"assets/icon-512.png",revision:"3"}],{})',
      'assets/hero-desktop.webp': Buffer.alloc(300_000, 2),
      'assets/icon-512.png': Buffer.alloc(150_000, 3),
    })
    try {
      const res = evaluateBudgets(dir)
      expect(res.ok).toBe(false)
      const imgCheck = res.checks.find(c => c.id === 'precache-images')!
      expect(imgCheck.ok).toBe(false)
      expect(imgCheck.actual).toBe(2)
      expect(imgCheck.offenders.map(o => o.path)).toEqual([
        'assets/hero-desktop.webp',
        'assets/icon-512.png',
      ])
      const report = formatBudgetReport(res)
      expect(report).toContain('FAIL')
      expect(report).toContain('assets/hero-desktop.webp')
      expect(report).toContain('assets/icon-512.png')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('fails and names the largest offenders when precache total or /map JS/CSS exceed limits', () => {
    // Random-like incompressible payload so gzip stays large
    const bigJs = Buffer.from(Array.from({ length: 4000 }, (_, i) => ((i * 2654435761) >>> 0).toString(36)).join(' '))
    const bigCss = Buffer.from(Array.from({ length: 1500 }, (_, i) => `.c${i}{content:"${((i * 1597334677) >>> 0).toString(36)}"}`).join(''))
    const dir = makeOutputDir({
      ...baseFiles,
      'sw.js': 'n.precacheAndRoute([{url:"_nuxt/entry.js",revision:null},{url:"_nuxt/huge.js",revision:null},{url:"_nuxt/entry.css",revision:null}],{})',
      'map/index.html': '<link rel="stylesheet" href="/_nuxt/entry.css"><link rel="modulepreload" href="/_nuxt/huge.js"><script type="module" src="/_nuxt/entry.js"></script>',
      '_nuxt/huge.js': bigJs,
      '_nuxt/entry.css': bigCss,
    })
    try {
      const tight = {
        ...PERF_BUDGETS,
        precacheTotalBytes: 10_000,
        mapInitialJsBytes: 5_000,
        mapInitialCssBytes: 1_000,
      }
      const res = evaluateBudgets(dir, tight)
      expect(res.ok).toBe(false)
      expect(res.checks.find(c => c.id === 'precache-total')!.ok).toBe(false)
      expect(res.checks.find(c => c.id === 'map-initial-js')!.ok).toBe(false)
      expect(res.checks.find(c => c.id === 'map-initial-css')!.ok).toBe(false)
      const report = formatBudgetReport(res)
      expect(report).toContain('_nuxt/huge.js')
      expect(report).toContain('_nuxt/entry.css')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('fails clearly when a precached file is missing from the output directory', () => {
    const dir = makeOutputDir({
      ...baseFiles,
      'sw.js': 'n.precacheAndRoute([{url:"_nuxt/ghost.js",revision:null}],{})',
    })
    try {
      expect(() => evaluateBudgets(dir)).toThrow(/_nuxt\/ghost\.js/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
