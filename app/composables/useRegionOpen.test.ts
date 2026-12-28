// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { markRouteChange, resetSpotViews } from '~/analytics/spotView'
import { useRegionOpen } from './useRegionOpen'

const umami = vi.fn()
const open = (key: string | null) => mount(defineComponent({ setup() { useRegionOpen(key); return () => h('div') } }))
const events = () => umami.mock.calls.map(c => c[0]).filter(e => e !== 'engaged')

beforeEach(() => {
  umami.mockClear()
  resetSpotViews()
  window.umami = { track: umami }
  markRouteChange() // the page load's own route
})

describe('useRegionOpen', () => {
  it('reports region_open when a region page is reached by a link', () => {
    markRouteChange()
    open('pfalz')
    expect(events()).toEqual(['region_open'])
  })
  it('reports nothing for a cold open or a spot page', () => {
    open('pfalz')
    markRouteChange()
    open(null)
    expect(events()).toEqual([])
  })
  it('reports a remounted page once', () => {
    markRouteChange()
    open('pfalz')
    open('pfalz')
    expect(events()).toEqual(['region_open'])
  })
})
