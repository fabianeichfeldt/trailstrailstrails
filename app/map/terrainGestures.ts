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
