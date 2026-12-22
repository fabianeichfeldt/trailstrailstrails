<template>
  <!-- Client data only (GPX loads after mount), so SSR renders nothing here. -->
  <button v-if="imagery" type="button" class="terrain-teaser" data-testid="terrain-open" @click="show">
    <IconMountain class="terrain-teaser-icon" aria-hidden="true" />
    <span>
      <strong>In 3D ansehen</strong>
      <small>Flieg die Trails im echten Gelände ab. Lädt etwa 10–25 MB, am besten im WLAN.</small>
    </span>
  </button>
  <SpotDetailTerrain
    v-if="open && imagery && data"
    :name="name"
    :data="data"
    :imagery="imagery"
    :initial-trail-id="initialTrailId"
    @close="close"
  />
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref } from 'vue'
import type { SpotMtbData } from '~/types/MtbTypes'
import { aerialImageryFor } from '~/map/aerialImagery'
import { track } from '~/analytics/track'
import IconMountain from '~/assets/icons/mountain.svg'

const SpotDetailTerrain = defineAsyncComponent(() => import('~/components/trail_detail/SpotDetailTerrain.vue'))

const props = defineProps<{ name: string; data: SpotMtbData | null; initialTrailId?: string | null }>()

const flyable = computed(() => (props.data?.trails ?? []).filter(t => t.gpxPoints?.length > 1))
const imagery = computed(() => aerialImageryFor(flyable.value.flatMap(t => t.gpxPoints)))

const open = ref(false)

// The view fills the screen, so system back must close it rather than leave the page.
// Same URL + the router's own state keeps vue-router and the page-view count out of it.
function show() {
  window.history.pushState({ ...window.history.state, terrain: true }, '')
  window.addEventListener('popstate', onPopState)
  open.value = true
  track('terrain_open')
}
function onPopState() {
  window.removeEventListener('popstate', onPopState)
  open.value = false
}
function close() {
  if (window.history.state?.terrain) window.history.back()
  else onPopState()
}
onBeforeUnmount(() => window.removeEventListener('popstate', onPopState))
</script>

<style scoped>
.terrain-teaser {
  display: flex;
  align-items: center;
  gap: 0.9em;
  width: 100%;
  min-height: 64px;
  margin-bottom: 1.2em;
  padding: 0.8em 1.1em;
  border: 0;
  border-radius: 12px;
  background: #1b4332;
  color: #fff;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s;
}
.terrain-teaser:hover { background: #24573f; }
.terrain-teaser:focus-visible { outline: 3px solid #2f9bff; outline-offset: 2px; }
.terrain-teaser-icon { flex: none; width: 34px; height: 34px; }
.terrain-teaser strong { display: block; font-size: 1.05em; }
.terrain-teaser small { display: block; margin-top: 0.15em; font-size: 0.82em; line-height: 1.35; color: #d5e6dc; }
</style>
