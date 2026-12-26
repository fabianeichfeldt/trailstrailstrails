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
    <MapModeSwitch v-if="imagery" class="spot-map-switch" :is3d="is3d" @flat="is3d = false" @terrain="show3d" />
  </div>
  <p v-if="imagery" class="spot-map-hint">
    <strong>Neu:</strong> Flieg die Trails in 3D ab. Lädt etwa 5–20 MB, am besten im WLAN.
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
import MapModeSwitch from '~/components/map/MapModeSwitch.vue'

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
}
.spot-map-hint { margin: 0; padding: 0.7em 1em; font-size: 0.82em; line-height: 1.4; color: #5a6678; }
</style>
