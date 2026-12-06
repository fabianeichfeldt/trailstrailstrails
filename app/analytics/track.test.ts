// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Module state is per page load, so each test gets a fresh module.
async function load() {
  vi.resetModules()
  const umami = { track: vi.fn() }
  vi.stubGlobal('umami', umami)
  ;(window as any).umami = umami
  return { umami, ...(await import('./track')) }
}

beforeEach(() => { delete (window as any).umami })

describe('engaged event', () => {
  it('fires once after the 2nd counted action, not on funnel events', async () => {
    const { track, umami } = await load()
    const engagedCalls = () => umami.track.mock.calls.filter(([e]) => e === 'engaged').length
    track('radar_open'); track('locked_view', { logged_in: false }); track('signup_start'); track('signup_done')
    track('like')
    expect(engagedCalls()).toBe(0)
    track('share')
    expect(engagedCalls()).toBe(1)
    track('photo_open')
    expect(engagedCalls()).toBe(1)
  })
})
