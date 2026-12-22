<template>
  <Teleport to="body">
    <div
      ref="dialogEl"
      class="terrain"
      role="dialog"
      aria-modal="true"
      :aria-label="`${name} in 3D`"
      tabindex="-1"
      @keydown.esc="emit('close')"
    >
      <div ref="mapEl" class="terrain-map" data-testid="terrain-map" />

      <div class="terrain-top">
        <button type="button" class="terrain-close" data-testid="terrain-close" @click="emit('close')">
          <span aria-hidden="true">←</span> Zurück
        </button>
        <span class="terrain-name">{{ name }}</span>
      </div>

      <p v-if="state === 'loading'" class="terrain-msg" role="status">3D-Ansicht wird geladen …</p>
      <p v-else-if="state === 'error'" class="terrain-msg" role="alert" data-testid="terrain-error">
        Die 3D-Ansicht konnte nicht geladen werden. Prüfe deine Verbindung oder versuche es mit einem anderen Browser.
      </p>

      <div v-if="state === 'ready'" class="terrain-panel">
        <div class="terrain-chips" role="group" aria-label="Trail auswählen">
          <button
            v-for="t in trails"
            :key="t.id"
            type="button"
            :aria-pressed="t.id === selectedId"
            :data-trail="t.id"
            @click="select(t.id)"
          >
            <span class="terrain-dot" :style="{ background: TERRAIN_COLOR[t.difficulty] ?? '#888' }" aria-hidden="true" />
            {{ t.name }}
            <span v-if="isClosed(t)" class="terrain-closed">gesperrt</span>
          </button>
        </div>
        <div v-if="selected" class="terrain-ride">
          <button type="button" class="terrain-play" data-testid="terrain-play" :aria-label="playing ? 'Pause' : 'Abfahrt starten'" @click="toggle">
            <component :is="playing ? IconPause : IconPlay" aria-hidden="true" />
          </button>
          <div class="terrain-profile">
            <p class="terrain-stats" data-testid="terrain-stats">{{ stats }}</p>
            <div class="terrain-scrub">
              <svg viewBox="0 0 300 56" preserveAspectRatio="none" aria-hidden="true">
                <defs><clipPath id="terrain-profile-clip"><path :d="profile" /></clipPath></defs>
                <path :d="profile" fill="#ffffff40" />
                <rect clip-path="url(#terrain-profile-clip)" height="56" :width="fraction * 300" fill="#fff" />
              </svg>
              <input
                type="range" min="0" max="1000" :value="Math.round(fraction * 1000)"
                aria-label="Position auf dem Trail" :aria-valuetext="stats"
                @input="handle?.seek(Number(($event.target as HTMLInputElement).value) / 1000)"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { MtbTrail, SpotMtbData } from '~/types/MtbTypes'
import { deriveTrailStatus } from '~/types/TrailStatus'
import type { AerialImagery } from '~/map/aerialImagery'
import { createTerrainMap, TERRAIN_COLOR, type TerrainHandle } from '~/map/terrainMap'
import { buildFlightPath, smoothTrack } from '~/map/trailFlight'
import IconPlay from '~/assets/icons/play.svg'
import IconPause from '~/assets/icons/pause.svg'

const props = defineProps<{ name: string; data: SpotMtbData; imagery: AerialImagery; initialTrailId?: string | null }>()
const emit = defineEmits<{ close: [] }>()

const trails = props.data.trails.filter(t => t.gpxPoints?.length > 1)
const now = new Date()
const isClosed = (t: MtbTrail) => deriveTrailStatus(t, now).state === 'closed'

const dialogEl = ref<HTMLElement | null>(null)
const mapEl = ref<HTMLElement | null>(null)
const handle = shallowRef<TerrainHandle | null>(null)
const state = ref<'loading' | 'ready' | 'error'>('loading')
const selectedId = ref<string | null>(null)
const playing = ref(false)
const fraction = ref(0)
const altitude = ref(0)

const selected = computed(() => trails.find(t => t.id === selectedId.value) ?? null)

const km = (v: number) => v.toFixed(2).replace('.', ',')
const stats = computed(() => {
  const total = selected.value?.distance_km ?? 0
  return `${km(fraction.value * total)} / ${km(total)} km · ${Math.round(altitude.value)} m ü. NN`
})

const profile = computed(() => {
  if (!selected.value) return ''
  const { points, dist, length } = buildFlightPath(smoothTrack(selected.value.gpxPoints))
  const alts = points.map(p => p[2])
  const lo = Math.min(...alts), span = Math.max(...alts) - lo || 1
  const xy = points.map((p, i) => `${((dist[i]! / (length || 1)) * 300).toFixed(1)},${(52 - ((p[2] - lo) / span) * 46).toFixed(1)}`)
  return `M0,56 L${xy.join(' L')} L300,56 Z`
})

function select(id: string) {
  selectedId.value = id
  handle.value?.select(id)
}
function toggle() {
  if (playing.value) handle.value?.pause()
  else handle.value?.play()
}

let destroyed = false
let previousOverflow = ''
let previousFocus: HTMLElement | null = null

onMounted(async () => {
  previousFocus = document.activeElement as HTMLElement | null
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  dialogEl.value?.focus()
  try {
    const h = await createTerrainMap(mapEl.value!, {
      trails: trails.map(t => ({ id: t.id, difficulty: t.difficulty, points: t.gpxPoints })),
      tours: props.data.tours.map(t => t.gpxPoints).filter(p => p?.length > 1),
      imagery: props.imagery,
    }, {
      onProgress: (f, alt) => { fraction.value = f; altitude.value = alt },
      onPlaying: (p) => { playing.value = p },
      onTrailTap: select,
    })
    if (destroyed) return h.destroy()
    handle.value = h
    state.value = 'ready'
    if (props.initialTrailId && trails.some(t => t.id === props.initialTrailId)) select(props.initialTrailId)
  } catch (err) {
    console.error('3D view failed', err)
    state.value = 'error'
  }
})
onBeforeUnmount(() => {
  destroyed = true
  handle.value?.destroy()
  document.body.style.overflow = previousOverflow
  previousFocus?.focus?.()
})
</script>

<style scoped>
.terrain {
  position: fixed;
  inset: 0;
  z-index: 9000;
  background: #0d1512;
  color: #fff;
  font-size: 15px;
  line-height: 1.35;
  outline: none;
}
.terrain-map { position: absolute; inset: 0; }
.terrain button { font: inherit; color: inherit; border: 0; cursor: pointer; }
.terrain button:focus-visible, .terrain-scrub input:focus-visible { outline: 3px solid #2f9bff; outline-offset: 2px; }

.terrain-top {
  position: absolute;
  top: calc(12px + env(safe-area-inset-top));
  left: calc(12px + env(safe-area-inset-left));
  right: 64px;
  display: flex;
  align-items: center;
  gap: 12px;
  pointer-events: none;
}
.terrain-close { flex: none; min-height: 44px; padding: 0 16px; border-radius: 12px; background: #0d1512cc; pointer-events: auto; }
.terrain-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 700; text-shadow: 0 1px 4px #000; }

.terrain-msg { position: absolute; top: 45%; left: 24px; right: 24px; max-width: 34em; margin: 0 auto; text-align: center; }

.terrain-panel {
  position: absolute;
  inset: auto 0 0;
  padding: 44px 12px calc(20px + env(safe-area-inset-bottom));
  background: linear-gradient(transparent, #0d1512e6 45%);
  pointer-events: none;
}
.terrain-panel > * { max-width: 760px; margin-inline: auto; pointer-events: auto; }
.terrain-chips { display: flex; gap: 8px; overflow-x: auto; padding: 4px; scrollbar-width: none; }
.terrain-chips button { flex: none; display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 14px; border-radius: 12px; background: #ffffff24; }
.terrain-chips button[aria-pressed='true'] { background: #fff; color: #0d1512; }
.terrain-dot { width: 12px; height: 12px; border: 2px solid #fff; border-radius: 50%; box-shadow: 0 0 0 1px #0005; }
.terrain-closed { padding: 1px 7px; border-radius: 6px; background: #b3261e; color: #fff; font-size: 12px; }

.terrain-ride { display: flex; align-items: center; gap: 12px; margin-top: 8px; padding: 0 4px; }
.terrain-play { flex: none; display: grid; place-items: center; width: 56px; height: 56px; padding: 0; border-radius: 50%; background: #fff; }
.terrain .terrain-play { color: #0d1512; }
.terrain-play svg { width: 24px; height: 24px; }
.terrain-profile { flex: 1; min-width: 0; }
.terrain-stats { margin: 0 0 2px; font-size: 13px; font-variant-numeric: tabular-nums; }
.terrain-scrub { position: relative; height: 56px; }
.terrain-scrub svg { display: block; width: 100%; height: 100%; }
/* The native slider gives drag and keyboard control; the profile is its visible track. */
.terrain-scrub input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; appearance: none; background: none; cursor: pointer; touch-action: none; }
.terrain-scrub input::-webkit-slider-thumb { appearance: none; width: 3px; height: 56px; background: #fff; }
.terrain-scrub input::-moz-range-thumb { width: 3px; height: 56px; border: 0; border-radius: 0; background: #fff; }

.terrain-map :deep(.maplibregl-ctrl-top-right) { top: env(safe-area-inset-top); right: env(safe-area-inset-right); }
.terrain-map :deep(.maplibregl-ctrl-top-left) { top: calc(62px + env(safe-area-inset-top)); left: calc(12px + env(safe-area-inset-left)); right: 64px; }
.terrain-map :deep(.maplibregl-ctrl-attrib) { margin: 0; padding: 2px 8px; border-radius: 6px; background: #0d1512b3; color: #fff; font-size: 11px; }
.terrain-map :deep(.maplibregl-ctrl-attrib a) { color: #fff; }
</style>
