// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.stubGlobal('useHead', vi.fn())
vi.stubGlobal('useSeoMeta', vi.fn())

import AboutPage from './about.vue'

const stubs = {
  NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
  PageHero: { template: '<div><slot /></div>' },
}
const section = () => mount(AboutPage, { global: { stubs } }).get('.built-with')

const expected: Record<string, string> = {
  Claude: 'https://claude.ai',
  WebStorm: 'https://www.jetbrains.com/webstorm/',
  Orca: 'https://onorca.dev',
  BranchEagle: 'https://brancheagle.com/',
  Nuxt: 'https://nuxt.com',
  Supabase: 'https://supabase.com',
  Cloudflare: 'https://www.cloudflare.com',
  GitHub: 'https://github.com',
  Hetzner: 'https://www.hetzner.com',
  OpenStreetMap: 'https://www.openstreetmap.org',
  Leaflet: 'https://leafletjs.com',
}

describe('about: Gebaut mit', () => {
  it('renders heading and intro', () => {
    const s = section()
    expect(s.get('h2').text()).toBe('Gebaut mit')
    expect(s.text()).toContain('nach Feierabend')
  })

  it('lists every tool with its href and safe external-link attributes', () => {
    const links = section().findAll('a')
    expect(links).toHaveLength(Object.keys(expected).length)
    for (const a of links) {
      const name = a.get('.built-with__name').text()
      expect(a.attributes('href')).toBe(expected[name])
      expect(a.attributes('target')).toBe('_blank')
      expect(a.attributes('rel')).toContain('noopener')
    }
  })

  it('says BranchEagle reviews, never that it built anything', () => {
    const be = section().findAll('a').find(a => a.text().includes('BranchEagle'))!
    expect(be.text()).toContain('geprüft')
    expect(be.text().toLowerCase()).not.toContain('gebaut')
  })
})
