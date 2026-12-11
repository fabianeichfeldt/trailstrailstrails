// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import SpotDetailTop from './SpotDetailTop.vue'

const slots = {
  hero: '<div data-t="hero"></div>',
  photos: '<div data-t="photos"></div>',
  default: '<div data-t="status"></div>',
}
const order = (photosFirst: boolean) =>
  mount(SpotDetailTop, { props: { photosFirst }, slots }).findAll('[data-t]').map((e) => e.attributes('data-t'))

describe('SpotDetailTop', () => {
  it('variant b: photos directly after the hero, exactly once', () => {
    expect(order(true)).toEqual(['hero', 'photos', 'status'])
  })
  it('control: photos stay after the status block', () => {
    expect(order(false)).toEqual(['hero', 'status', 'photos'])
  })
})
