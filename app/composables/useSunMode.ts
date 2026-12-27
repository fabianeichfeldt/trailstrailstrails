import { computed, onBeforeUnmount, ref, shallowRef, type Ref } from 'vue'
import { createSunClient, type SunClient } from '~/map/sunClient'
import { sunSamples, type SunScene } from '~/map/sunLayer'
import { sunShare, type LatLng } from '~/map/sunShade'
import { clampToDay, defaultTime, sunDay, berlinToUtc } from '~/map/sunlight'
import type { TrackPoint } from '~/map/trailFlight'
import { track } from '~/analytics/track'

/** `far`: the map shows too much land for a meaningful shadow. */
export type SunStatus = 'loading' | 'ready' | 'error' | 'far'

export interface SunSource {
  /** Points around the area to light. */
  area: LatLng[]
  tracks: { id: string; kind: 'trail' | 'tour'; points: readonly TrackPoint[] }[]
  tooFar?: boolean
  maxCells?: number
}

/**
 * State of the sun mode in a 3D view. Nothing is loaded or computed while it is off.
 * `source` is read on every (re)start; a map that moves calls `restart` when it no longer fits.
 */
export function useSunMode(
  source: () => SunSource,
  draw: (scene: SunScene | null) => void,
  state: Ref<{ on: boolean; date: string; minutes: number }> = ref({ on: false, date: '', minutes: 0 }),
) {
  const on = computed(() => state.value.on)
  const date = computed(() => state.value.date)
  const minutes = computed(() => state.value.minutes)
  const status = ref<SunStatus>('loading')
  const shares = shallowRef<Record<string, number>>({})
  const place = shallowRef({ lat: 51, lng: 10 })
  let client: SunClient | null = null

  const day = computed(() => (date.value ? sunDay(date.value, place.value.lat, place.value.lng) : { min: 0, noon: 720, max: 1435 }))

  function request() {
    client?.request(berlinToUtc(date.value, minutes.value))
  }

  function clear() {
    client?.destroy()
    client = null
    shares.value = {}
  }

  /** The last picture stays until the new one is there. */
  function start() {
    const { area, tracks, tooFar, maxCells } = source()
    const lat = area.reduce((sum, p) => sum + p[0], 0) / area.length
    const lng = area.reduce((sum, p) => sum + p[1], 0) / area.length
    place.value = { lat, lng }
    if (date.value) state.value.minutes = clampToDay(minutes.value, day.value)
    else Object.assign(state.value, defaultTime(Date.now(), lat, lng))

    if (tooFar) {
      status.value = 'far'
      clear()
      return draw(null)
    }
    status.value = 'loading'
    client?.destroy()
    const samples = tracks.map(t => ({ id: t.id, kind: t.kind, samples: sunSamples(t.points) }))
    client = createSunClient(
      { area, lat, lng, maxCells, tracks: samples.map(({ id, samples }) => ({ id, samples })) },
      {
        frame(frame) {
          status.value = 'ready'
          const next: Record<string, number> = {}
          for (const t of samples) {
            const flags = frame.flags[t.id]
            if (flags) next[t.id] = sunShare(flags)
          }
          shares.value = next
          draw({ frame, tracks: samples.map(t => ({ ...t, share: next[t.id] ?? null })) })
        },
        error() {
          status.value = 'error'
          shares.value = {}
          draw(null)
        },
      },
    )
    request()
  }

  function toggle() {
    state.value.on = !on.value
    if (!on.value) {
      clear()
      return draw(null)
    }
    track('sun_open')
    start()
  }

  function setDate(next: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) return
    state.value.date = next
    state.value.minutes = clampToDay(minutes.value, day.value)
    request()
  }
  function setMinutes(next: number) {
    state.value.minutes = clampToDay(next, day.value)
    request()
  }

  onBeforeUnmount(clear)

  return { on, status, date, minutes, day, shares, toggle, setDate, setMinutes, restart: start }
}
