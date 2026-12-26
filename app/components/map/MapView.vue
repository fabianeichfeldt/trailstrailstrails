<template>
  <!-- Hidden, not removed, under the 3D map: Leaflet needs its size, and its controls would show through. -->
  <div
    ref="mapEl"
    data-testid="map-container"
    class="map-container"
    :style="{ visibility: mapStore.terrainOpen ? 'hidden' : 'visible' }"
  />

  <div v-if="mapStore.terrainOpen" class="map-terrain-layer" data-testid="map-terrain">
    <MapTerrain
      v-if="terrainState !== 'error'"
      :start="terrainStart"
      :layer-cache="layerCache"
      :navigate-to-spot="navigateToSpot"
      @ready="onTerrainReady"
      @failed="terrainState = 'error'"
      @leave="showFlat"
    />
    <p v-if="terrainState === 'loading'" class="map-terrain-msg" role="status">
      <strong>3D-Karte wird geladen …</strong>
      Lädt mehr Daten als die 2D-Karte, am besten im WLAN.
    </p>
    <div v-else-if="terrainState === 'error'" class="map-terrain-msg" role="alert" data-testid="map-terrain-error">
      <strong>Die 3D-Karte konnte nicht geladen werden.</strong>
      Prüfe deine Verbindung oder versuche es mit einem anderen Browser.
      <button type="button" data-testid="map-terrain-back" @click="showFlat">Zur 2D-Karte</button>
    </div>
  </div>

  <MapModeSwitch class="map-mode" :is3d="mapStore.terrainOpen" @flat="showFlat" @terrain="showTerrain" />
</template>

<script setup lang="ts">
import { defineAsyncComponent, ref, shallowRef } from 'vue'
import '../../css/soil_radar.css'
import { track } from '~/analytics/track'
import MapModeSwitch from '~/components/map/MapModeSwitch.vue'
import type { MapCamera } from '~/map/terrainView'

const filtersStore = useFiltersStore()
const soilStore = useSoilRadarStore()
const mapStore = useMapStore()

const MapTerrain = defineAsyncComponent({
  loader: () => import('~/components/map/MapTerrain.vue'),
  // Offline or after a deploy the chunk itself can be missing.
  onError(_err, _retry, fail) {
    terrainState.value = 'error'
    fail()
  },
})

const props = defineProps<{
  onOpenTrail?: (id: string) => void
  onFlyTo?: (lat: number, lon: number) => void
}>()

const emit = defineEmits<{
  ready: [{
    openTrail: (id: string) => void
    flyToPlace: (lat: number, lon: number, zoom?: number) => void
    getCenter: () => { lat: number; lon: number } | null
  }]
  soilCounts: [{ matchCount: number; totalCount: number }]
  nearbyConflict: [{ trail: any; resolve: (proceed: boolean) => void }]
  spotPicked: [{ lat: number; lng: number; type: string }]
  addMode: [string | undefined]
}>()

const mapEl = ref<HTMLElement | null>(null)

// classList, not a :class binding: Vue would overwrite the whole class attribute and wipe the `leaflet-*` classes Leaflet added.
watchEffect(() => {
  const el = mapEl.value
  if (!el) return
  el.classList.toggle('map-grayscale', filtersStore.grayscaleMap)
  el.classList.toggle('soil-radar-on', soilStore.enabled)
}, { flush: 'post' })
const {
  openTrail, flyToPlace, nearbyConflict, addSpotPicked, addMode, startAddMode, cancelAddMode,
  mapReady, soilCounts, getCenter, layerCache, navigateToSpot, getCamera, setCamera,
} = useTrailMap(mapEl)

// ── 2D / 3D ──
// Search, deep links and the location button act on the map the user sees; while 3D still loads, the last one waits.
interface Flyers {
  openTrail(id: string): void
  flyToPlace(lat: number, lon: number, zoom?: number): void
}
const flat: Flyers = { openTrail, flyToPlace }
const terrain = shallowRef<Flyers | null>(null)
const terrainState = ref<'loading' | 'ready' | 'error'>('loading')
const GERMANY: MapCamera = { lat: 51.163, lng: 10.447, zoom: 6 }
const terrainStart = shallowRef<MapCamera>(mapStore.terrainCamera ?? GERMANY)
let waiting: ((map: Flyers) => void) | null = null

function onVisibleMap(act: (map: Flyers) => void) {
  if (!mapStore.terrainOpen) act(flat)
  else if (terrain.value) act(terrain.value)
  else waiting = act
}
const visibleCenter = () => {
  const c = mapStore.terrainOpen ? mapStore.terrainCamera : null
  return c ? { lat: c.lat, lon: c.lng } : getCenter()
}

function showTerrain() {
  if (mapStore.terrainOpen) return
  terrainStart.value = getCamera() ?? GERMANY
  mapStore.terrainCamera = terrainStart.value
  terrainState.value = 'loading'
  mapStore.terrainOpen = true
  track('terrain_open', { surface: 'map' })
}
function onTerrainReady(flyers: Flyers) {
  terrain.value = flyers
  terrainState.value = 'ready'
  waiting?.(flyers)
  waiting = null
}
function showFlat() {
  if (!mapStore.terrainOpen) return
  mapStore.terrainOpen = false
  terrain.value = null
  if (mapStore.terrainCamera) setCamera(mapStore.terrainCamera)
  waiting?.(flat)
  waiting = null
}
/** A new spot is placed on the flat map, where a tap means one exact point. */
function startAddModeFlat(type: string) {
  showFlat()
  startAddMode(type)
}

// The FAB lives in pages/map.vue; it arms/cancels add mode through this handle and mirrors the state.
defineExpose({ startAddMode: startAddModeFlat, cancelAddMode })
watch(addMode, m => emit('addMode', m))

watch(nearbyConflict, (v) => {
  if (v) emit('nearbyConflict', v)
})

watch(addSpotPicked, (v) => {
  if (v) {
    emit('spotPicked', v)
    addSpotPicked.value = null
  }
})

// Emitted off mapReady (true once useTrailMap's openTrail/flyToPlace are
// actually callable), not a plain onMounted — see mapReady's comment in
// useTrailMap.ts for the race that would otherwise cause.
watch(mapReady, (ready) => {
  if (!ready) return
  emit('ready', {
    openTrail: id => onVisibleMap(m => m.openTrail(id)),
    flyToPlace: (lat, lon, zoom) => onVisibleMap(m => m.flyToPlace(lat, lon, zoom)),
    getCenter: visibleCenter,
  })
})

watch(soilCounts, c => emit('soilCounts', c), { immediate: true })
</script>

<style scoped>
.map-container {
  width: 100%;
  height: 100%;
  position: absolute;
  inset: 0;
}

.map-terrain-layer {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: #dfe5dc;
}
.map-terrain-msg {
  position: absolute;
  top: 40%;
  left: 24px;
  right: 24px;
  max-width: 22em;
  margin: 0 auto;
  padding: 16px 18px;
  border-radius: 14px;
  background: #fff;
  color: #1a2035;
  font-size: 15px;
  line-height: 1.45;
  text-align: center;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.2);
}
.map-terrain-msg strong { display: block; margin-bottom: 2px; }
.map-terrain-msg button {
  display: block;
  min-height: 44px;
  margin: 14px auto 0;
  padding: 0 20px;
  border: 0;
  border-radius: 10px;
  background: #1b4332;
  color: #fff;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
/* Below the burger, clear of the search bar at every width. */
.map-mode {
  position: absolute;
  top: calc(72px + env(safe-area-inset-top));
  left: 0.75em;
  z-index: 1000;
}

/* Tiles get the strong tint; markers only a light one so status colors stay readable. GPX polylines and popups keep full color. */
.map-grayscale :deep(.leaflet-tile-pane) {
  filter: grayscale(0.65);
}
.map-grayscale :deep(.leaflet-marker-pane) {
  filter: grayscale(0.2);
}
/* Badge colours and glow must stay true while the radar is on. */
.map-grayscale.soil-radar-on :deep(.leaflet-marker-pane) {
  filter: none;
}
</style>
