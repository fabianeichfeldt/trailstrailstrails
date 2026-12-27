// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindTouchTilt, bindTrackpad } from './terrainGestures'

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

describe('two-finger tilt on the 3D map', () => {
  type Finger = [x: number, y: number]
  const tilt = vi.fn(), end = vi.fn()
  let map: HTMLElement, on = true, release: () => void

  const begin = vi.fn()
  function touch(type: string, fingers: Finger[]) {
    const e = new Event(type, { bubbles: true, cancelable: true })
    const touches = fingers.map(([clientX, clientY], identifier) => ({ clientX, clientY, identifier, target: map.firstElementChild }))
    Object.assign(e, { touches })
    map.firstElementChild!.dispatchEvent(e)
    return e
  }
  /** Moves both fingers through these offsets from their start. */
  function follow(start: [Finger, Finger], steps: [Finger, Finger][]) {
    touch('touchstart', start)
    for (const step of steps) touch('touchmove', start.map(([x, y], i) => [x + step[i]![0], y + step[i]![1]] as Finger))
  }
  /** Moves both fingers in ten steps; `late`: steps the second one waits. */
  function drag(start: [Finger, Finger], a: Finger, b: Finger, late = 0) {
    touch('touchstart', start)
    for (let i = 1; i <= 10 + late; i++) {
      const at = ([x, y]: Finger, [dx, dy]: Finger, n: number): Finger => [x + dx * n / 10, y + dy * n / 10]
      touch('touchmove', [at(start[0], a, Math.min(i, 10)), at(start[1], b, Math.max(0, i - late))])
    }
  }
  const tilted = () => tilt.mock.calls.reduce((sum, [d]) => sum + d, 0)

  beforeEach(() => {
    vi.clearAllMocks()
    on = true
    map = document.createElement('div')
    map.append(document.createElement('canvas'))
    map.addEventListener('touchmove', mapLibre)
    release = bindTouchTilt(map, { start: begin, tilt, end, enabled: () => on })
  })
  afterEach(() => release())

  const beside: [Finger, Finger] = [[130, 420], [260, 420]]
  const above: [Finger, Finger] = [[170, 340], [220, 500]]

  it.each([['side by side', beside], ['one above the other', above]])('tilts with the fingers %s, without moving the map', (_, start) => {
    drag(start, [0, -100], [0, -100])
    expect(tilted()).toBeGreaterThan(35)
    expect(mapLibre).not.toHaveBeenCalled()
    touch('touchend', [start[0]])
    expect(end).toHaveBeenCalledTimes(1)
  })
  it('tilts back when dragged down, also with a slanted, uneven drag', () => {
    drag(above, [40, 100], [25, 70])
    expect(tilted()).toBeLessThan(-25)
  })
  it('still tilts when the second finger starts late', () => {
    drag(above, [0, -100], [0, -100], 5)
    expect(tilted()).toBeGreaterThan(10)
  })
  it.each<[string, Finger, Finger]>([
    ['a pinch', [0, -80], [0, 80]],
    ['a pinch around a resting finger', [0, -80], [0, 0]],
    ['a sideways drag', [80, 10], [80, 10]],
  ])('leaves %s to MapLibre', (_, a, b) => {
    drag(above, a, b)
    expect(tilt).not.toHaveBeenCalled()
    expect(mapLibre).toHaveBeenCalled()
  })
  it('announces the tilt once, before the first step, so the map can drop the tap it has seen begin', () => {
    drag(above, [0, -100], [0, -100])
    expect(begin).toHaveBeenCalledTimes(1)
    expect(begin.mock.invocationCallOrder[0]).toBeLessThan(tilt.mock.invocationCallOrder[0]!)
  })
  it('never turns a running pinch into a tilt, even if the hand drifts up', () => {
    const apart = Array.from({ length: 6 }, (_, i): [Finger, Finger] => [[0, -8 * (i + 1)], [0, 8 * (i + 1)]])
    const drift = Array.from({ length: 10 }, (_, i): [Finger, Finger] => [[0, -48 - 8 * (i + 1)], [0, 48 - 8 * (i + 1)]])
    follow(above, [...apart, ...drift])
    expect(tilt).not.toHaveBeenCalled()
    expect(mapLibre.mock.calls.length).toBeGreaterThanOrEqual(drift.length)
  })
  it('leaves a twist to MapLibre', () => {
    drag(beside, [0, -80], [0, 80])
    expect(tilt).not.toHaveBeenCalled()
  })
  it('leaves one finger alone, and two where they have to move the map', () => {
    touch('touchstart', [[100, 400]])
    touch('touchmove', [[100, 300]])
    on = false
    drag(beside, [0, -100], [0, -100])
    expect(tilt).not.toHaveBeenCalled()
    expect(mapLibre).toHaveBeenCalledTimes(11)
  })
})
