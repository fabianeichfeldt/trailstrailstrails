import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const RATED = JSON.stringify({ entries: [{ source_id: 'way/1', difficulty: 'red' }] })
let dir: string

/** Runs the real script with fetch replaced by one fixed Overpass answer. */
function build(overpass: object) {
  writeFileSync(join(dir, 'stub.cjs'), `global.fetch = async () => new Response(${JSON.stringify(JSON.stringify(overpass))})`)
  return spawnSync(process.execPath, ['-r', join(dir, 'stub.cjs'), resolve('scripts/build-osm-import.js'), join(dir, 'region.json'), dir], { encoding: 'utf8' })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'osm-import-'))
  writeFileSync(join(dir, 'region.json'), JSON.stringify({ bbox: [44, 8, 45, 9], maxSpotKm: 14, spots: [{ key: 'a', id: null, name: 'A', lat: 44, lng: 8 }] }))
  writeFileSync(join(dir, 'import.json'), RATED)
  mkdirSync(join(dir, 'gpx'))
  writeFileSync(join(dir, 'gpx/way_1.gpx'), '<gpx/>')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('build-osm-import', () => {
  it.each([
    ['a timeout reported with HTTP 200', { elements: [], remark: 'runtime error: Query timed out' }, 'Query timed out'],
    ['partial data with a remark', { elements: [{ id: 1, tags: {} }], remark: 'runtime error: out of memory' }, 'out of memory'],
    ['an empty answer', { elements: [] }, 'no ways'],
  ])('keeps the ratings and tracks on %s', (_, answer, message) => {
    const run = build(answer)
    expect(readFileSync(join(dir, 'import.json'), 'utf8')).toBe(RATED)
    expect(existsSync(join(dir, 'gpx/way_1.gpx'))).toBe(true)
    expect(run.status).toBe(1)
    expect(run.stderr).toContain(message)
  })
})
