// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, onMounted, ref, Suspense } from 'vue'

const variant = ref<string | null>(null)

vi.stubGlobal('computed', computed)
vi.stubGlobal('ref', ref)
vi.stubGlobal('onMounted', onMounted)
vi.stubGlobal('useSeoMeta', vi.fn())
vi.stubGlobal('useHead', vi.fn())
vi.stubGlobal('useAsyncData', async () => ({ data: ref([]) }))
vi.stubGlobal('useExperiment', (id: string) => computed(() => (id === 'home-region-tiles' ? variant.value : null)))
vi.mock('~/communication/activity', () => ({ getRecentActivity: vi.fn().mockResolvedValue([]) }))

import IndexPage from './index.vue'

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' }

async function mountHome() {
  const Host = defineComponent({
    setup: () => () => h(Suspense, null, { default: () => h(IndexPage) }),
  })
  const w = mount(Host, {
    global: {
      stubs: {
        NuxtLink,
        MapTeaser: { template: '<div data-testid="map-teaser" />' },
        HomeRegionTiles: { template: '<div data-testid="home-region-tiles" />' },
        SoilRadarPromo: { template: '<div data-testid="soil-promo" />' },
      },
    },
  })
  await flushPromises()
  return w
}

beforeEach(() => {
  variant.value = null
})

describe('home page: home-region-tiles experiment', () => {
  it('shows HomeRegionTiles directly between MapTeaser and SoilRadarPromo for variant b', async () => {
    variant.value = 'b'
    const w = await mountHome()

    const order = w.findAll('[data-testid]').map((el) => el.attributes('data-testid'))
    expect(order).toEqual(['map-teaser', 'home-region-tiles', 'soil-promo'])
    // Existing region links at the bottom stay in variant b too.
    expect(w.find('.region-links').exists()).toBe(true)
  })

  it('hides HomeRegionTiles for control variant a', async () => {
    variant.value = 'a'
    const w = await mountHome()

    expect(w.find('[data-testid="home-region-tiles"]').exists()).toBe(false)
    expect(w.find('.region-links').exists()).toBe(true)
  })

  it('hides HomeRegionTiles when assignment is null (SSR / no active experiment)', async () => {
    variant.value = null
    const w = await mountHome()

    expect(w.find('[data-testid="home-region-tiles"]').exists()).toBe(false)
    expect(w.find('.region-links').exists()).toBe(true)
  })
})
