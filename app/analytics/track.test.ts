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

  it('sendEventWithQuery uses Umami function form with pathname only and never triggers engaged', async () => {
    const { sendEventWithQuery, track, umami } = await load()
    window.history.replaceState(null, '', '/map?trail=secret')
    sendEventWithQuery('perf', 'page=map&pins=500')
    sendEventWithQuery('perf', 'page=map&pins=500')
    track('like')
    expect(umami.track.mock.calls.filter(([e]) => e === 'engaged')).toHaveLength(0)

    const mapper = umami.track.mock.calls[0][0]
    expect(typeof mapper).toBe('function')
    expect(mapper({ website: 'w1', url: 'https://trailradar.org/map?trail=secret' })).toEqual({
      website: 'w1',
      name: 'perf',
      url: '/map?page=map&pins=500',
    })
  })
})
