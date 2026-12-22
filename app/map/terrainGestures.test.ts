// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindTrackpad } from './terrainGestures'

const rotate = vi.fn(), zoom = vi.fn(), mapLibre = vi.fn()
let el: HTMLElement, shares = true, unbind: () => void

function wheel(init: WheelEventInit, at = 0) {
  const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
  Object.defineProperty(e, 'ctrlKey', { value: init.ctrlKey ?? false })
  Object.defineProperty(e, 'timeStamp', { value: at })
  el.firstElementChild!.dispatchEvent(e)
  return e
}

describe('trackpad on the 3D map', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    shares = true
    el = document.createElement('div')
    el.append(document.createElement('canvas'))
    el.addEventListener('wheel', mapLibre)
    unbind = bindTrackpad(el, { rotate, zoom, sharesScroll: () => shares })
  })
  afterEach(() => unbind())

  it('turns the map on a sideways swipe and keeps the browser from going back', () => {
    const e = wheel({ deltaX: 40, deltaY: 5 })
    expect(rotate).toHaveBeenCalledWith(10)
    expect(e.defaultPrevented).toBe(true)
    expect(mapLibre).not.toHaveBeenCalled()
  })
  it('leaves vertical scrolling to the page or MapLibre', () => {
    const e = wheel({ deltaX: 5, deltaY: 40 })
    expect(rotate).not.toHaveBeenCalled()
    expect(e.defaultPrevented).toBe(false)
    expect(mapLibre).toHaveBeenCalled()
  })
  it('keeps one meaning per swipe, then decides again', () => {
    wheel({ deltaX: 40, deltaY: 0 }, 1000)
    wheel({ deltaX: 4, deltaY: 20 }, 1050)
    expect(rotate).toHaveBeenCalledTimes(2)
    wheel({ deltaX: 4, deltaY: 20 }, 2000)
    expect(rotate).toHaveBeenCalledTimes(2)
  })
  it('zooms on a pinch inline, and leaves it to MapLibre in fullscreen', () => {
    wheel({ deltaY: -50, ctrlKey: true })
    expect(zoom).toHaveBeenCalledWith(0.5, expect.anything())
    shares = false
    wheel({ deltaY: -50, ctrlKey: true }, 1000)
    expect(zoom).toHaveBeenCalledTimes(1)
    expect(mapLibre).toHaveBeenCalledTimes(1)
  })
})
