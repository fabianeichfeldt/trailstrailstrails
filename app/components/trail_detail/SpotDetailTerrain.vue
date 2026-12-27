<template>
  <!-- Moving the live element keeps the loaded map; fullscreen has to leave the page's stacking contexts. -->
  <Teleport to="body" :disabled="!full">
    <div
      ref="rootEl"
      class="terrain"
      :class="{ 'is-full': full }"
      data-testid="terrain"
      :role="full ? 'dialog' : 'group'"
      :aria-modal="full || undefined"
      :aria-label="`${name} in 3D`"
      tabindex="-1"
      @keydown.esc="leaveFull"
    >
      <div ref="mapEl" class="terrain-map" />

      <div v-if="full" class="terrain-top">
        <button type="button" class="terrain-close" data-testid="terrain-close" @click="leaveFull">
          <span aria-hidden="true">←</span> Zurück
        </button>
        <span class="terrain-name">{{ name }}</span>
      </div>

      <p v-if="state === 'loading'" class="terrain-msg" role="status">3D-Ansicht wird geladen …</p>
      <p v-else-if="state === 'error'" class="terrain-msg" role="alert" data-testid="terrain-error">
        Die 3D-Ansicht konnte nicht geladen werden. Prüfe deine Verbindung oder versuche es mit einem anderen Browser.
      </p>

      <TiltHint v-if="full && state === 'ready'" :tilted="tilted" />
      <template v-if="state === 'ready'">
        <div class="terrain-tools">
          <button type="button" data-testid="terrain-full" :aria-label="full ? 'Vollbild beenden' : 'Vollbild'" @click="full ? leaveFull() : enterFull()">
            <component :is="full ? IconMinimize : IconMaximize" aria-hidden="true" />
          </button>
          <button type="button" class="terrain-turn" aria-label="Nach links drehen" title="Nach links drehen (oder seitlich wischen)" @click="handle?.rotate(-45)">
            <IconRotateLeft aria-hidden="true" />
          </button>
          <button type="button" class="terrain-turn" aria-label="Nach rechts drehen" title="Nach rechts drehen (oder seitlich wischen)" @click="handle?.rotate(45)">
            <IconRotateRight aria-hidden="true" />
          </button>
        </div>

        <div class="terrain-panel">
          <SunControl
            :compact="playing || (!full && fraction > 0)" :on="sun.on.value" :status="sun.status.value" :date="sun.date.value" :minutes="sun.minutes.value" :day="sun.day.value"
            @toggle="sun.toggle" @date="sun.setDate" @minutes="sun.setMinutes" @retry="sun.restart"
          />
          <!-- Inline, the page's own trail list is the picker. -->
          <div v-if="full" class="terrain-picker">
            <button v-if="canScroll.left" type="button" class="terrain-arrow" aria-label="Vorherige Trails" @click="scrollPicker(-1)">‹</button>
            <div ref="pickerEl" class="terrain-chips" role="group" aria-label="Trail auswählen" @scroll.passive="measurePicker" @wheel="wheelPicker">
              <button
                v-for="t in tracks"
                :key="t.id"
                type="button"
                :aria-pressed="t.id === selectedId"
                :data-track="t.id"
                @click="emit('select', t.id, t.kind)"
              >
                <span class="terrain-dot" :style="{ background: colorOf(t) }" aria-hidden="true" />
                {{ t.name }}
                <span v-if="t.closed" class="terrain-closed">gesperrt</span>
                <span v-if="sun.shares.value[t.id] !== undefined" class="terrain-chip-share">{{ sun.shares.value[t.id] }} % Sonne</span>
              </button>
            </div>
            <button v-if="canScroll.right" type="button" class="terrain-arrow" aria-label="Weitere Trails" @click="scrollPicker(1)">›</button>
          </div>

          <!-- Same card as the 2D map's track tooltip (trail-tooltip.css), with a live profile. -->
          <div v-if="selected" class="ttr-card terrain-card" data-testid="terrain-card" :style="{ '--ttr-color': colorOf(selected) }">
            <button type="button" class="terrain-play" data-testid="terrain-play" :aria-label="playing ? 'Pause' : 'Abfahrt starten'" @click="toggle">
              <component :is="playing ? IconPause : IconPlay" aria-hidden="true" />
            </button>
            <div class="terrain-ride">
              <div class="ttr-top">
                <span class="ttr-badge">{{ selected.kind === 'tour' ? 'Tour' : DIFF_LABEL[selected.difficulty ?? ''] ?? selected.difficulty }}</span>
                <span class="ttr-name">{{ selected.name }}</span>
                <span v-if="selected.closed" class="terrain-closed">gesperrt</span>
                <button type="button" class="terrain-tempo" data-testid="terrain-tempo" :aria-label="`Tempo ${tempoLabel}`" @click="nextTempo">{{ tempoLabel }}</button>
              </div>
              <div class="ttr-chart terrain-scrub">
                <svg class="ttr-svg" viewBox="0 0 260 44" preserveAspectRatio="none" aria-hidden="true">
                  <defs><clipPath id="terrain-done"><rect height="44" :width="fraction * 260" /></clipPath></defs>
                  <path :d="stats!.profilePath" fill="#ffffff38" />
                  <path :d="stats!.profilePath" fill="#ffffffd9" clip-path="url(#terrain-done)" />
                </svg>
                <input
                  type="range" min="0" max="1000" :value="Math.round(fraction * 1000)"
                  aria-label="Position auf dem Track" :aria-valuetext="position"
                  @input="handle?.seek(Number(($event.target as HTMLInputElement).value) / 1000)"
                >
              </div>
              <div class="terrain-stats">
                <span v-if="selected.id in sun.shares.value" class="terrain-sunshare" data-testid="sun-share">{{ sun.shares.value[selected.id] }} % in der Sonne</span>
                <span data-testid="terrain-position">{{ position }}</span>
                <span>↑ {{ stats!.elevGain }} m</span>
                <span>↓ {{ stats!.elevLoss }} m</span>
              </div>
            </div>
          </div>
          <button v-else type="button" class="terrain-start" data-testid="terrain-start" @click="flyFirst">
            <IconPlay aria-hidden="true" /> {{ tracks[0]!.name }} abfliegen
          </button>
        </div>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { SpotMtbData } from '~/types/MtbTypes'
import { deriveTrailStatus } from '~/types/TrailStatus'
import type { SpotParkingLot } from '~/communication/trails'
import type { AerialImagery } from '~/map/aerialImagery'
import { createTerrainMap, type TerrainHandle, type TerrainTrack } from '~/map/terrainMap'
import { useSunMode } from '~/composables/useSunMode'
import SunControl from '~/components/map/SunControl.vue'
import TiltHint from '~/components/map/TiltHint.vue'
import { computeTrailStats, DIFF_COLOR, DIFF_LABEL, TOUR_COLOR } from '~/map/trailTooltip'
import IconPlay from '~/assets/icons/play.svg'
import IconPause from '~/assets/icons/pause.svg'
import IconMaximize from '~/assets/icons/maximize.svg'
import IconMinimize from '~/assets/icons/minimize.svg'
import IconRotateLeft from '~/assets/icons/rotate-left.svg'
import IconRotateRight from '~/assets/icons/rotate-right.svg'

const props = defineProps<{
  name: string
  data: SpotMtbData
  parking: SpotParkingLot[]
  imagery: AerialImagery
  selectedId: string | null
  focus: { lat: number; lng: number } | null
  /** Where the pointer is on the list's profile. */
  seek: number | null
}>()
const emit = defineEmits<{ select: [id: string, kind: 'trail' | 'tour'] }>()
/** 0–1 along the selected track; shared with the profile in the page's list. */
const ride = defineModel<number | null>('ride', { required: true })
const fraction = computed(() => ride.value ?? 0)

type Track = TerrainTrack & { closed: boolean }
const now = new Date()
const tracks: Track[] = [
  ...props.data.trails.map(t => ({
    id: t.id, kind: 'trail' as const, name: t.name, difficulty: t.difficulty, points: t.gpxPoints,
    closed: deriveTrailStatus(t, now).state === 'closed',
  })),
  ...props.data.tours.map(t => ({ id: t.id, kind: 'tour' as const, name: t.name, difficulty: null, points: t.gpxPoints, closed: false })),
].filter(t => t.points?.length > 1)
const colorOf = (t: Track) => (t.kind === 'tour' ? TOUR_COLOR : DIFF_COLOR[t.difficulty ?? ''] ?? '#1a1a1a')

const rootEl = ref<HTMLElement | null>(null)
const mapEl = ref<HTMLElement | null>(null)
const handle = shallowRef<TerrainHandle | null>(null)
const state = ref<'loading' | 'ready' | 'error'>('loading')
const playing = ref(false)
const tilted = ref(false)
const altitude = ref(0)

const selected = computed(() => tracks.find(t => t.id === props.selectedId) ?? null)
const stats = computed(() => (selected.value ? computeTrailStats(selected.value.points) : null))
const km = (v: number) => v.toFixed(1).replace('.', ',')
const position = computed(() => {
  const total = Number(stats.value?.distanceKm ?? 0)
  return `${km(fraction.value * total)} / ${km(total)} km · ${Math.round(altitude.value)} m ü. NN`
})

// The trails set the area; a long tour would coarsen the grid for everyone.
const sunTrails = tracks.filter(t => t.kind === 'trail')
const sunArea = (sunTrails.length ? sunTrails : tracks).flatMap(t => t.points.map(([lat, lng]): [number, number] => [lat, lng]))
const sun = useSunMode(() => ({ area: sunArea, tracks }), scene => handle.value?.setSun(scene))

function toggle() {
  if (playing.value) handle.value?.pause()
  else handle.value?.play()
}
async function flyFirst() {
  emit('select', tracks[0]!.id, tracks[0]!.kind)
  await nextTick()
  handle.value?.play()
}

const TEMPOS = [1, 2, 0.5]
const tempo = ref(1)
const tempoLabel = computed(() => `${String(tempo.value).replace('.', ',')}×`)
function nextTempo() {
  tempo.value = TEMPOS[(TEMPOS.indexOf(tempo.value) + 1) % TEMPOS.length]!
  handle.value?.setTempo(tempo.value)
}

// The page (list row, parking lot) and the map share one selection.
watch(() => [props.selectedId, props.focus] as const, ([id, focus], [previousId]) => {
  if (id !== previousId) handle.value?.select(id)
  if (!id && focus) handle.value?.lookAt(focus.lat, focus.lng)
})

watch(() => props.seek, (to) => { if (to !== null && !playing.value) handle.value?.seek(to) })

// ── Trail picker (fullscreen) ──
const pickerEl = ref<HTMLElement | null>(null)
const canScroll = reactive({ left: false, right: false })
function measurePicker() {
  const el = pickerEl.value
  if (!el) return
  canScroll.left = el.scrollLeft > 4
  canScroll.right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
}
function scrollPicker(direction: 1 | -1) {
  const el = pickerEl.value
  el?.scrollBy({ left: direction * el.clientWidth * 0.7, behavior: 'smooth' })
}
/** A mouse wheel only scrolls vertically; let it move the row. */
function wheelPicker(e: WheelEvent) {
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
  e.preventDefault()
  pickerEl.value!.scrollLeft += e.deltaY
}

// ── Fullscreen ──
// System back must leave fullscreen, not the page. Same URL + the router's own state keeps
// vue-router and the page-view count out of it.
const full = ref(false)
let previousOverflow = ''
function enterFull() {
  window.history.pushState({ ...window.history.state, terrain: true }, '')
  window.addEventListener('popstate', exitFull)
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  full.value = true
}
function exitFull() {
  if (!full.value) return
  window.removeEventListener('popstate', exitFull)
  document.body.style.overflow = previousOverflow
  full.value = false
}
function leaveFull() {
  if (!full.value) return
  if (window.history.state?.terrain) window.history.back()
  else exitFull()
}
watch(full, async (on) => {
  handle.value?.setFullscreen(on)
  await nextTick()
  if (on) rootEl.value?.focus()
  else rootEl.value?.querySelector<HTMLElement>('[data-testid="terrain-full"]')?.focus({ preventScroll: true })
  measurePicker()
}, { flush: 'post' })

let destroyed = false
onMounted(async () => {
  window.addEventListener('resize', measurePicker)
  try {
    const h = await createTerrainMap(mapEl.value!, { tracks, parking: props.parking, imagery: props.imagery }, {
      onProgress: (f, alt) => { ride.value = f; altitude.value = alt },
      onPlaying: (p) => { playing.value = p },
      onTilt: () => { tilted.value = true },
      onTrackTap: (id) => {
        const t = tracks.find(x => x.id === id)
        if (t) emit('select', t.id, t.kind)
      },
    })
    if (destroyed) return h.destroy()
    handle.value = h
    state.value = 'ready'
    if (props.selectedId) h.select(props.selectedId)
  } catch (err) {
    console.error('3D view failed', err)
    state.value = 'error'
  }
})
onBeforeUnmount(() => {
  destroyed = true
  window.removeEventListener('resize', measurePicker)
  exitFull()
  ride.value = null
  handle.value?.destroy()
})
</script>

<style scoped>
.terrain {
  position: absolute;
  inset: 0;
  z-index: 3;
  overflow: hidden;
  background: #0d1512;
  color: #fff;
  font-size: 15px;
  line-height: 1.35;
  outline: none;
}
.terrain.is-full { position: fixed; z-index: 9000; }
.terrain-map { position: absolute; inset: 0; }
.terrain button { font: inherit; color: inherit; border: 0; cursor: pointer; }
.terrain button:focus-visible, .terrain-scrub input:focus-visible { outline: 3px solid #2f9bff; outline-offset: 2px; }

.terrain-top {
  position: absolute;
  top: calc(12px + env(safe-area-inset-top));
  left: calc(12px + env(safe-area-inset-left));
  right: 72px;
  display: flex;
  align-items: center;
  gap: 12px;
  pointer-events: none;
}
.terrain-close { flex: none; min-height: 44px; padding: 0 16px; border-radius: 12px; background: #0d1512cc; pointer-events: auto; }
.terrain-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 700; text-shadow: 0 1px 4px #000; }
.terrain-msg { position: absolute; top: 42%; left: 24px; right: 24px; max-width: 34em; margin: 0 auto; text-align: center; }

.terrain-tools {
  position: absolute;
  top: calc(10px + env(safe-area-inset-top));
  right: calc(10px + env(safe-area-inset-right));
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.terrain-tools button { display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border-radius: 12px; background: #0d1512cc; }
.terrain-tools button:hover { background: #0d1512; }
.terrain-tools svg { width: 20px; height: 20px; }
/* Two fingers turn the map on touch screens. */
@media (pointer: coarse) { .terrain-turn { display: none !important; } }

.terrain-panel {
  position: absolute;
  inset: auto 0 0;
  padding: 0 10px calc(10px + env(safe-area-inset-bottom));
  pointer-events: none;
}
.terrain-panel > * { max-width: 640px; margin-inline: auto; pointer-events: auto; }

.terrain-picker { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
.terrain-arrow { flex: none; width: 36px; height: 44px; padding: 0; border-radius: 12px; background: #0d1512cc; font-size: 24px !important; line-height: 1; }
.terrain-chips { flex: 1; min-width: 0; display: flex; gap: 8px; overflow-x: auto; overscroll-behavior-x: contain; padding: 3px; scrollbar-width: none; touch-action: pan-x; }
.terrain-chips::-webkit-scrollbar { display: none; }
.terrain-chips button { flex: none; display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 14px; border-radius: 12px; background: #0d1512cc; }
.terrain-chips button[aria-pressed='true'] { background: #fff; color: #0d1512; }
.terrain-dot { width: 12px; height: 12px; border: 2px solid #fff; border-radius: 50%; box-shadow: 0 0 0 1px #0005; }
.terrain-closed { flex: none; padding: 1px 7px; border-radius: 6px; background: #b3261e; color: #fff; font-size: 12px; }

.terrain-card { display: flex; align-items: center; gap: 12px; padding: 10px 14px 8px 10px; text-align: left; }
.terrain-play { flex: none; display: grid; place-items: center; width: 52px; height: 52px; padding: 0; border-radius: 50%; background: #fff; }
.terrain .terrain-play { color: var(--ttr-color); }
.terrain-play svg { width: 24px; height: 24px; }
.terrain-ride { flex: 1; min-width: 0; }
.terrain-tempo { flex: none; min-width: 44px; min-height: 32px; margin: -4px -4px -4px auto; padding: 0 8px; border-radius: 8px; background: #ffffff38; font-size: 13px !important; font-weight: 700 !important; }
.terrain-scrub { position: relative; margin: 0 0 5px; overflow: visible; }
/* The native slider gives drag and keyboard control; the profile is its visible track. */
.terrain-scrub input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; appearance: none; background: none; cursor: pointer; touch-action: none; }
.terrain-scrub input::-webkit-slider-thumb { appearance: none; width: 3px; height: 44px; background: #fff; }
.terrain-scrub input::-moz-range-thumb { width: 3px; height: 44px; border: 0; border-radius: 0; background: #fff; }
.terrain-stats { display: flex; flex-wrap: wrap; gap: 0 12px; font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
.terrain-start { display: flex; align-items: center; gap: 8px; width: fit-content; min-height: 48px; padding: 0 20px 0 14px; border-radius: 24px; background: #fff; font-weight: 700 !important; box-shadow: 0 4px 18px #0007; }
.terrain .terrain-start { color: #1b4332; }
.terrain-start svg { width: 22px; height: 22px; }

.terrain-map :deep(.terrain-label) {
  position: relative;
  display: block;
  max-width: 170px;
  margin-bottom: 26px;
  padding: 4px 10px;
  overflow: visible;
  border: 1.5px solid #fff;
  border-radius: 20px;
  background: var(--ttr-color);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.3;
  white-space: nowrap;
  box-shadow: 0 3px 10px #0008;
  transition: opacity 0.2s;
}
.terrain-map :deep(.terrain-share) { display: block; font-variant-numeric: tabular-nums; text-shadow: 0 1px 3px #000; }
.terrain-chip-share, .terrain-sunshare { color: #ffd966; font-weight: 700; white-space: nowrap; }
.terrain-chips button[aria-pressed='true'] .terrain-chip-share { color: #6b4e00; }
/* The pole that plants the name on its trail. */
.terrain-map :deep(.terrain-label)::after { content: ''; position: absolute; top: 100%; left: 50%; width: 2px; height: 26px; margin-left: -1px; background: #fff; box-shadow: 0 0 4px #0008; }
.terrain-map :deep(.terrain-label[aria-pressed='true']) { font-size: 14px; }
.terrain-map :deep(.terrain-label.is-hidden) { opacity: 0; pointer-events: none; }

.terrain-map :deep(.maplibregl-ctrl-top-right) { top: calc(156px + env(safe-area-inset-top)); right: env(safe-area-inset-right); }
.terrain-map :deep(.maplibregl-ctrl-group) { border-radius: 12px; }
@media (pointer: coarse) {
  .terrain-map :deep(.maplibregl-ctrl-top-right) { top: calc(56px + env(safe-area-inset-top)); }
  .terrain-map :deep(.maplibregl-ctrl-zoom-in), .terrain-map :deep(.maplibregl-ctrl-zoom-out) { display: none; }
  .terrain-map :deep(.maplibregl-ctrl-compass) { width: 44px; height: 44px; border: 0; }
}
.terrain-map :deep(.maplibregl-ctrl-top-left) { top: calc(62px + env(safe-area-inset-top)); left: calc(10px + env(safe-area-inset-left)); right: 72px; }
.terrain-map :deep(.maplibregl-ctrl-attrib) { margin: 0; padding: 1px 7px; border-radius: 6px; background: #0d1512b3; color: #fff; font-size: 10px; }
.terrain-map :deep(.maplibregl-ctrl-attrib a) { color: #fff; }
</style>
