// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import TiltHint from './TiltHint.vue'

let touch = true
async function show() {
  const w = mount(TiltHint, { props: { tilted: false } })
  await nextTick()
  return { w, visible: () => w.find('[data-testid="tilt-hint"]').exists() }
}

describe('tilt hint', () => {
  beforeEach(() => {
    touch = true
    localStorage.clear()
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: touch }))
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('explains both gestures once, until the first tilt', async () => {
    const { w, visible } = await show()
    expect(w.text()).toContain('zwei Finger hoch oder runter')
    await w.setProps({ tilted: true })
    expect(visible()).toBe(false)
    expect((await show()).visible()).toBe(false)
  })
  it('goes away by itself', async () => {
    const { visible } = await show()
    vi.advanceTimersByTime(8000)
    await nextTick()
    expect(visible()).toBe(false)
  })
  it('stays away on a mouse', async () => {
    touch = false
    expect((await show()).visible()).toBe(false)
  })
})
