// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { regions } from '@@/build/region'
import HomeRegionTiles from './HomeRegionTiles.vue'

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' }
const mountTiles = () => mount(HomeRegionTiles, { global: { stubs: { NuxtLink } } })

const EXPECTED_TILES = [
  { key: 'pfalz', label: 'Pfalz' },
  { key: 'schwarzwald', label: 'Schwarzwald' },
  { key: 'allgaeu', label: 'Allgäu' },
  { key: 'taunus', label: 'Taunus' },
  { key: 'odenwald', label: 'Odenwald' },
  { key: 'fraenkische-schweiz', label: 'Fränkische Schweiz' },
  { key: 'schwaebische-alb', label: 'Schwäbische Alb' },
  { key: 'tirol', label: 'Tirol' },
]

describe('HomeRegionTiles', () => {
  it('renders the heading and 8 region links in order with canonical hrefs', () => {
    const w = mountTiles()
    expect(w.get('h2').text()).toBe('Trails in deiner Region')

    const links = w.findAll('a.region-tile')
    expect(links).toHaveLength(8)
    expect(links.map((a) => ({
      href: a.attributes('href'),
      label: a.get('.region-tile-label').text(),
    }))).toEqual(
      EXPECTED_TILES.map(({ key, label }) => ({
        href: `/trails/${key}/`,
        label,
      })),
    )
  })

  it('uses only region keys that exist in build/region.ts', () => {
    const w = mountTiles()
    const keys = w.findAll('a.region-tile').map((a) => {
      const match = a.attributes('href')?.match(/^\/trails\/([^/]+)\/$/)
      return match?.[1] ?? ''
    })
    expect(keys).toHaveLength(8)
    for (const key of keys) {
      expect(regions, `region key "${key}" must exist in build/region.ts`).toHaveProperty(key)
    }
  })
})
