// Trackpad control for the 3D view. Browsers report no twist gesture (except Safari), so a
// sideways two-finger swipe turns the map; MapLibre itself ignores horizontal scrolling.
export interface TrackpadActions {
  rotate(degrees: number): void
  /** Zoom levels, at a viewport position. */
  zoom(levels: number, at: { clientX: number; clientY: number }): void
  /** True while plain scrolling belongs to the page (map not in fullscreen). */
  sharesScroll(): boolean
}

const DEG_PER_PX = 0.25
const GESTURE_GAP_MS = 180

export function bindTrackpad(el: HTMLElement, actions: TrackpadActions): () => void {
  let turning = false
  let lastWheel = -Infinity
  let lastRotation = 0

  function onWheel(e: WheelEvent) {
    // One swipe keeps one meaning, so a wobbly finger doesn't mix turning and zooming.
    if (e.timeStamp - lastWheel > GESTURE_GAP_MS) turning = !e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)
    lastWheel = e.timeStamp
    // A trackpad pinch arrives as ctrl+wheel; MapLibre's page-friendly mode on Mac only accepts ⌘.
    const pinch = e.ctrlKey && actions.sharesScroll()
    if (!turning && !pinch) return
    e.preventDefault()
    e.stopPropagation()
    if (turning) actions.rotate(e.deltaX * DEG_PER_PX)
    else actions.zoom(-e.deltaY * 0.01, e)
  }
  function onGestureStart(e: Event) { e.preventDefault(); lastRotation = 0 }
  function onGestureChange(e: Event) {
    e.preventDefault()
    const { rotation = 0 } = e as Event & { rotation?: number }
    actions.rotate(lastRotation - rotation)
    lastRotation = rotation
  }

  const capture = { capture: true, passive: false }
  el.addEventListener('wheel', onWheel, capture)
  // iOS fires gesture events too, where MapLibre already handles the twist itself.
  const safariDesktop = 'GestureEvent' in window && navigator.maxTouchPoints === 0
  if (safariDesktop) {
    el.addEventListener('gesturestart', onGestureStart, capture)
    el.addEventListener('gesturechange', onGestureChange, capture)
  }
  return () => {
    el.removeEventListener('wheel', onWheel, capture)
    el.removeEventListener('gesturestart', onGestureStart, capture)
    el.removeEventListener('gesturechange', onGestureChange, capture)
  }
}

export interface TouchTiltActions {
  /** Before the first step. MapLibre saw the fingers land but no move: without `map.stop()` it takes a quick tilt for a tap and zooms out. */
  start(): void
  tilt(degrees: number): void
  end(): void
  /** False while two fingers have to move the map (inline, where one finger scrolls the page). */
  enabled(): boolean
}

const DECIDE_PX = 10
const TILT_DEG_PER_PX = 0.5
interface Point { x: number; y: number }

/** Both fingers up or both down, by a similar amount. */
function together(a: Point, b: Point): boolean {
  const steep = (p: Point) => Math.abs(p.y) > Math.abs(p.x)
  const [less, more] = [Math.abs(a.y), Math.abs(b.y)].sort((x, y) => x - y) as [number, number]
  return a.y * b.y > 0 && steep(a) && steep(b) && less >= more * 0.4
}

/** Two fingers up or down tilt the map. MapLibre's own gesture gives up unless they lie side by side and start at once. */
export function bindTouchTilt(el: HTMLElement, actions: TouchTiltActions): () => void {
  let mode: 'off' | 'waiting' | 'other' | 'tilting' = 'off'
  let from: Point[] = []
  let landed: Point[] = []

  const fingers = (e: TouchEvent): Point[] => [...e.touches]
    .filter(t => el.contains(t.target as Node))
    .sort((a, b) => a.identifier - b.identifier)
    .map(t => ({ x: t.clientX, y: t.clientY }))

  function onCount(e: TouchEvent) {
    if (mode === 'tilting') actions.end()
    from = landed = fingers(e)
    mode = e.type === 'touchstart' && from.length === 2 && actions.enabled() ? 'waiting' : 'off'
  }
  function onMove(e: TouchEvent) {
    if (mode === 'off') return
    const now = fingers(e)
    if (now.length !== 2) return
    const [a, b] = now.map((p, i) => ({ x: p.x - from[i]!.x, y: p.y - from[i]!.y })) as [Point, Point]
    if (mode === 'tilting') {
      actions.tilt(-(a.y + b.y) / 2 * TILT_DEG_PER_PX)
      from = now
    } else if (Math.max(Math.hypot(a.x, a.y), Math.hypot(b.x, b.y)) >= DECIDE_PX) {
      from = now
      if (together(a, b)) {
        mode = 'tilting'
        actions.start()
      } else {
        // Judged again only while one finger still rests: it may just start late. A running pinch or twist stays one.
        mode = now.every((p, i) => Math.hypot(p.x - landed[i]!.x, p.y - landed[i]!.y) >= DECIDE_PX) ? 'off' : 'other'
      }
    }
    if (mode === 'off' || mode === 'other') return
    if (e.cancelable) e.preventDefault()
    e.stopPropagation()
  }

  const capture = { capture: true, passive: false }
  const counting = ['touchstart', 'touchend', 'touchcancel'] as const
  for (const type of counting) el.addEventListener(type, onCount, { capture: true, passive: true })
  el.addEventListener('touchmove', onMove, capture)
  return () => {
    for (const type of counting) el.removeEventListener(type, onCount, { capture: true })
    el.removeEventListener('touchmove', onMove, capture)
  }
}
