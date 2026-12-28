import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { isPrefetched } from './prefetch'

test('only the 2D map engine gets a prefetch hint', () => {
  expect(isPrefetched('map/leafletBundle.ts')).toBe(true)
  expect(isPrefetched('../node_modules/leaflet/dist/leaflet-src.js')).toBe(true)
  expect(existsSync(join(__dirname, '../app/map/leafletBundle.ts'))).toBe(true)
  for (const id of ['components/map/MapTerrain.vue', 'pages/index.vue', 'assets/hero-desktop.webp', '../node_modules/maplibre-gl/dist/maplibre-gl.mjs']) {
    expect(isPrefetched(id), id).toBe(false)
  }
})
