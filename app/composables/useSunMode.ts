import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { createSunClient, type SunClient } from '~/map/sunClient'
import { sunSamples, type SunScene } from '~/map/sunLayer'
import { sunShare, type LatLng } from '~/map/sunShade'
import { clampToDay, defaultTime, sunDay, berlinToUtc } from '~/map/sunlight'
import type { TerrainTrack } from '~/map/terrainMap'
import { track } from '~/analytics/track'

/** State of the sun mode in the 3D view. Nothing is loaded or computed while it is off. */
export function useSunMode(tracks: TerrainTrack[], draw: (scene: SunScene | null) => void) {
  const on = ref(false)
  const status = ref<'loading' | 'ready' | 'error'>('loading')
  const date = ref('')
  const minutes = ref(0)
  const shares = shallowRef<Record<string, number>>({})
  let client: SunClient | null = null

  // The trails set the area; a long tour would coarsen the grid for everyone.
  const trails = tracks.filter(t => t.kind === 'trail')
  const area: LatLng[] = (trails.length ? trails : tracks).flatMap(t => t.points.map(([lat, lng]): LatLng => [lat, lng]))
  const lat = area.reduce((sum, p) => sum + p[0], 0) / area.length
  const lng = area.reduce((sum, p) => sum + p[1], 0) / area.length
  const day = computed(() => (date.value ? sunDay(date.value, lat, lng) : { min: 0, noon: 720, max: 1435 }))

  function request() {
    client?.request(berlinToUtc(date.value, minutes.value))
  }

  function start() {
    status.value = 'loading'
    const samples = tracks.map(t => ({ id: t.id, kind: t.kind, samples: sunSamples(t.points) }))
    client = createSunClient(
      { area, lat, lng, tracks: samples.map(({ id, samples }) => ({ id, samples })) },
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

  function stop() {
    client?.destroy()
    client = null
    shares.value = {}
  }

  function toggle() {
    on.value = !on.value
    if (!on.value) {
      stop()
      return draw(null)
    }
    if (!date.value) ({ date: date.value, minutes: minutes.value } = defaultTime(Date.now(), lat, lng))
    track('sun_open')
    start()
  }

  function setDate(next: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) return
    date.value = next
    minutes.value = clampToDay(minutes.value, day.value)
    request()
  }
  function setMinutes(next: number) {
    minutes.value = clampToDay(next, day.value)
    request()
  }
  function retry() {
    stop()
    start()
  }

  onBeforeUnmount(stop)

  return { on, status, date, minutes, day, shares, toggle, setDate, setMinutes, retry }
}
