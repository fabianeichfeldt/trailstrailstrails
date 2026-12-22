<template>
  <div ref="mapBox" class="spot-map" :class="{ 'is-3d': is3d }">
    <SpotDetailMiniMap :spot="spot" :data="data" :parking="parking" :focus="focus" :inert="is3d" />

    <SpotDetailTerrain
      v-if="is3d && imagery && data"
      :name="spot.name"
      :data="data"
      :parking="parking"
      :imagery="imagery"
      :selected-id="spotPanelStore.selectedItemId"
      :focus="focus"
      :seek="spotPanelStore.rideSeek"
      v-model:ride="spotPanelStore.ridePosition"
      @select="select"
    />

    <!-- Client data only (GPX loads after mount), so SSR renders no switch. -->
    <div v-if="imagery" class="spot-map-switch" role="group" aria-label="Kartenansicht">
      <button type="button" :aria-pressed="!is3d" data-testid="map-2d" @click="is3d = false">2D</button>
      <button type="button" :aria-pressed="is3d" data-testid="map-3d" @click="show3d">
        <IconMountain aria-hidden="true" />3D
      </button>
    </div>
  </div>
  <p v-if="imagery" class="spot-map-hint">
    <strong>Neu:</strong> Flieg die Trails in 3D ab. Lädt etwa 10–25 MB, am besten im WLAN.
  </p>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref } from 'vue'
import type { Trail } from '~/types/Trail'
import type { SpotMtbData } from '~/types/MtbTypes'
import type { SpotParkingLot } from '~/communication/trails'
import { aerialImageryFor } from '~/map/aerialImagery'
import { track } from '~/analytics/track'
import SpotDetailMiniMap from '~/components/trail_detail/SpotDetailMiniMap.vue'
import IconMountain from '~/assets/icons/mountain.svg'

const SpotDetailTerrain = defineAsyncComponent(() => import('~/components/trail_detail/SpotDetailTerrain.vue'))

const props = defineProps<{
  spot: Trail
  data: SpotMtbData | null
  parking: SpotParkingLot[]
  focus: { lat: number; lng: number; zoom?: number } | null
}>()

const spotPanelStore = useSpotPanelStore()

const imagery = computed(() => aerialImageryFor(
  (props.data?.trails ?? []).filter(t => t.gpxPoints?.length > 1).flatMap(t => t.gpxPoints),
))

// On phones the list sits above the map: its profile unfolding would push the map away under the finger.
const mapBox = ref<HTMLElement | null>(null)
async function select(id: string, kind: 'trail' | 'tour') {
  const top = mapBox.value?.getBoundingClientRect().top ?? 0
  spotPanelStore.selectItem(id, kind)
  await nextTick()
  const moved = (mapBox.value?.getBoundingClientRect().top ?? 0) - top
  if (moved) window.scrollBy({ top: moved, behavior: 'instant' })
}

const is3d = ref(false)
function show3d() {
  if (is3d.value) return
  is3d.value = true
  track('terrain_open')
}
</script>

<style scoped>
/* The 3D view lies over the 2D map, which keeps its size: Leaflet breaks when hidden. */
.spot-map { position: relative; isolation: isolate; }
/* Covers the page's own button on the map corner. */
.spot-map.is-3d { z-index: 3; }
.spot-map-switch {
  position: absolute;
  top: 10px;
  left: 54px;
  z-index: 4;
  display: flex;
  padding: 3px;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
}
.spot-map-switch button {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 44px;
  min-height: 38px;
  justify-content: center;
  padding: 0 12px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: #1a2035;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}
.spot-map-switch button[aria-pressed='true'] { background: #1b4332; color: #fff; }
.spot-map-switch button:focus-visible { outline: 3px solid #2f9bff; outline-offset: 2px; }
.spot-map-switch svg { width: 18px; height: 18px; }
.spot-map-hint { margin: 0; padding: 0.7em 1em; font-size: 0.82em; line-height: 1.4; color: #5a6678; }
</style>
