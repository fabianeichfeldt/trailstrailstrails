<template>
  <div class="map-terrain">
    <div ref="mapEl" class="map-terrain-canvas" />
    <div v-if="ready" class="map-terrain-tools">
      <SunControl
        class="map-terrain-sun" :class="{ 'has-notice': groundMissing }" :compact="sunSmall" :on="sun.on.value" :status="sun.status.value"
        :date="sun.date.value" :minutes="sun.minutes.value" :day="sun.day.value"
        @toggle="toggleSun" @open="sunSmall = false" @date="sun.setDate" @minutes="sun.setMinutes" @retry="sun.restart"
      />
      <!-- Only where it changes something: zoomed in, in a state with open photos. -->
      <button v-if="photosAvailable" type="button" class="map-terrain-photos" :aria-pressed="mapStore.terrainPhotos" aria-label="Luftbild" title="Luftbild" data-testid="map-terrain-photos" @click="togglePhotos">
        <IconLayers aria-hidden="true" />
      </button>
      <div v-if="groundMissing" class="map-terrain-offline" role="status" data-testid="map-terrain-offline">
        Kartenbilder laden gerade nicht. Prüfe deine Verbindung.
        <button type="button" @click="emit('leave')">Zur 2D-Karte</button>
      </div>
    </div>
    <TiltHint v-if="ready" :tilted="tilted" />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import 'maplibre-gl/dist/maplibre-gl.css'
import SunControl from '~/components/map/SunControl.vue'
import TiltHint from '~/components/map/TiltHint.vue'
import { track } from '~/analytics/track'
import IconLayers from '~/assets/icons/layers.svg'
import { useTerrainOverview } from '~/composables/useTerrainOverview'
import type { SpotLayerCache } from '~/map/spotLayerCache'
import type { MapCamera } from '~/map/terrainView'
import type { Trail } from '~/types/Trail'

const props = defineProps<{
  start: MapCamera
  layerCache: SpotLayerCache
  navigateToSpot: (spot: Trail, hash?: string) => unknown
}>()
const emit = defineEmits<{
  ready: [flyers: { openTrail(id: string): void; flyToPlace(lat: number, lon: number, zoom?: number): void }]
  failed: []
  leave: []
}>()

const mapStore = useMapStore()
function togglePhotos() {
  mapStore.terrainPhotos = !mapStore.terrainPhotos
  track('filter_toggle', { filter: 'aerial', on: mapStore.terrainPhotos })
}

const mapEl = ref<HTMLElement | null>(null)
// Moving the map shrinks the sun card to its time.
const sunSmall = ref(false)
const { ready, failed, groundMissing, photosAvailable, tilted, flyers, sun } = useTerrainOverview(mapEl, {
  start: props.start,
  layerCache: props.layerCache,
  navigateToSpot: props.navigateToSpot,
  leave: () => emit('leave'),
  onGrab: () => { sunSmall.value = true },
})
function toggleSun() {
  sunSmall.value = false
  sun.toggle()
}
watch(ready, () => emit('ready', flyers))
watch(failed, () => emit('failed'))
</script>

<style scoped>
.map-terrain, .map-terrain-canvas { position: absolute; inset: 0; }

.map-terrain-tools {
  position: absolute;
  /* One column with the 3D button. */
  top: calc(124px + env(safe-area-inset-top));
  left: 16px;
  right: 16px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  max-width: 340px;
  pointer-events: none;
}
.map-terrain-tools > * { pointer-events: auto; }
/* The card hangs over the map beside the column, so the next button stays right below the sun. */
.map-terrain-sun {
  --sun-button: #fff;
  --sun-icon: #1a2035;
  height: 44px;
  margin: 0;
  font-size: 14px;
}
.map-terrain-sun.is-on:not(.is-small) { width: 100%; }
/* The notice is as wide as the card, so it goes below it. */
.map-terrain-sun.has-notice { height: auto; }
.map-terrain-photos {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: #fff;
  color: #1a2035;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
  cursor: pointer;
}
.map-terrain-photos[aria-pressed='true'] { background: #1b4332; color: #fff; }
.map-terrain-photos:focus-visible { outline: 3px solid #2f9bff; outline-offset: 2px; }
.map-terrain-photos svg { width: 20px; height: 20px; }

.map-terrain-offline {
  padding: 10px 14px;
  border-radius: 12px;
  background: #fff;
  color: #1a2035;
  font-size: 14px;
  line-height: 1.4;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
}
.map-terrain-offline button {
  display: block;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: #1b4332;
  font: inherit;
  font-weight: 700;
  text-decoration: underline;
  cursor: pointer;
}

.map-terrain :deep(.terrain-marker) {
  position: relative;
  box-sizing: border-box;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
}
.map-terrain :deep(button.terrain-marker) { display: block; cursor: pointer; }
/* Small icons, finger-sized targets. */
.map-terrain :deep(button.terrain-marker)::before {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 44px;
  height: 44px;
  transform: translate(-50%, -50%);
}
.map-terrain :deep(button.terrain-marker:focus-visible), .map-terrain :deep(.terrain-name:focus-visible) { outline: 3px solid #2f9bff; outline-offset: 3px; border-radius: 12px; }
.map-terrain :deep(button.trail-status-hit) { display: flex; z-index: 1; }

.map-terrain :deep(.terrain-name) {
  position: relative;
  display: block;
  max-width: 170px;
  margin-bottom: 22px;
  padding: 3px 9px;
  border: 1.5px solid #fff;
  border-radius: 20px;
  background: var(--name-color);
  color: #fff;
  font: 700 12px/1.3 system-ui, sans-serif;
  white-space: nowrap;
  box-shadow: 0 3px 10px #0006;
  cursor: pointer;
  transition: opacity 0.2s;
}
.map-terrain :deep(.terrain-name)::after { content: ''; position: absolute; top: 100%; left: 50%; width: 2px; height: 22px; margin-left: -1px; background: #fff; box-shadow: 0 0 4px #0008; }
.map-terrain :deep(.terrain-name)::before { content: ''; position: absolute; inset: -10px 0; }
.map-terrain :deep(.terrain-note) { display: block; color: #ffd966; font-size: 11px; }
.map-terrain :deep(.terrain-name.is-hidden) { opacity: 0; pointer-events: none; }

.map-terrain :deep(.terrain-me) {
  box-sizing: border-box;
  width: 22px;
  height: 22px;
  border: 3px solid #fff;
  border-radius: 50%;
  background: #4285f4;
  box-shadow: 0 0 0 2px #1e40af, 0 2px 8px #0006;
}

/* Below the avatar, above the button stack. */
.map-terrain :deep(.maplibregl-ctrl-top-right) { top: calc(62px + env(safe-area-inset-top)); right: env(safe-area-inset-right); }
.map-terrain :deep(.maplibregl-ctrl-group) { border-radius: 0.4em; }
.map-terrain :deep(.maplibregl-ctrl-group button) { width: 44px; height: 44px; }
/* Two fingers zoom on touch screens. */
@media (pointer: coarse) {
  .map-terrain :deep(.maplibregl-ctrl-zoom-in), .map-terrain :deep(.maplibregl-ctrl-zoom-out) { display: none; }
  .map-terrain :deep(.maplibregl-ctrl-compass) { border: 0; }
}
/* The licences want the credits readable, so they stay clear of the Boden-Radar panel. */
.map-terrain :deep(.maplibregl-ctrl-bottom-right) { bottom: calc(var(--soil-lift, 0px) + env(safe-area-inset-bottom)); left: 0; pointer-events: none; }
.map-terrain :deep(.maplibregl-ctrl-attrib) { margin: 0; padding: 1px 6px; background: #ffffffd9; font-size: 10.5px; line-height: 1.35; pointer-events: auto; }
</style>
