<template>
  <div class="map-page" :class="{ 'soil-open': soilStore.enabled }">
    <!-- Mobile top bar background — gives burger + search a clean backing -->
    <div class="mobile-topbar" />

    <ClientOnly>
      <MapView
        ref="mapView"
        @add-mode="addMode = $event"
        @ready="onMapReady"
        @nearby-conflict="onNearbyConflict"
        @spot-picked="onSpotPicked"
      />

      <SearchBar @open-trail="handleOpenTrail" @fly-to="handleFlyTo" />

      <UserAvatar />

      <!-- Add-trail FAB -->
      <div class="add-btn-wrapper" id="top-map-buttons">
        <div class="fab-menu" :class="{ hidden: !fabMenuOpen }" id="fab-menu" @click="onFabMenuClick">
          <button class="fab-item" data-type="trail">Trail Spot</button>
          <button class="fab-item" data-type="bikepark">Bikepark eintragen</button>
          <button class="fab-item" data-type="dirtpark">Dirtpark / Pumptrack</button>
        </div>
        <button class="add-trail-btn" :class="{ active: fabMenuOpen || !!addMode }" id="add-btn" @click="onAddBtnClick">{{ addMode ? 'Klick auf Karte, um Trail zu setzen' : '+' }}</button>
      </div>

      <button class="location-btn" @click="flyToUserLocation" aria-label="Meinen Standort anzeigen">
        <i class="fa-solid fa-location-crosshairs"></i>
      </button>

      <SoilRadarButton ref="soilButton" :highlight="soilIntro.highlight.value" @teaser="onSoilTeaser" />
      <SoilRadarIntro :show="soilIntro.show.value" @try="onSoilIntroTry" @dismiss="soilIntro.dismiss" />
      <SoilRadarPanel v-if="soilStore.enabled" />
      <SoilRadarLockedSheet v-if="soilSheetOpen" @close="closeSoilSheet" />
      <p v-if="soilUnavailable" class="soil-notice" role="status">Boden-Radar gerade nicht verfügbar</p>

      <Drawer />
      <NearbyModal :conflict="nearbyConflict" />
      <AddSpotModal
        :open="addSpotModal.open"
        :lat="addSpotModal.lat"
        :lng="addSpotModal.lng"
        :initial-type="addSpotModal.type"
        @close="addSpotModal.open = false"
      />
    </ClientOnly>

    <AuthModal />
    <ReportErrorModal />
  </div>
</template>

<script setup lang="ts">
import { track } from '~/analytics/track'
import { REST } from '~/communication/http'
import { canonicalUrl } from '~/utils/seo'
import { parseFlyQuery } from '~/map/flyHandlers'
definePageMeta({ layout: 'map' })

useSeoMeta({
  title: 'Karte',
  description: 'Interaktive Karte aller offiziellen Mountainbike-Trails, Bikeparks und Pumptracks in Deutschland.',
  ogUrl: canonicalUrl('/map'),
  ogSiteName: 'Trailradar.org',
  ogLocale: 'de_DE',
})
useHead({
  link: [
    { rel: 'canonical', href: canonicalUrl('/map') },
    // Saves the connection setup once the spots are requested.
    { rel: 'preconnect', href: new URL(REST).origin, crossorigin: 'anonymous' },
  ],
})

const authStore = useAuthStore()
const mapStore = useMapStore()
const trailsStore = useTrailsStore()
const soilStore = useSoilRadarStore()
const route = useRoute()

let getCenter: () => { lat: number; lon: number } | null = () => null
let openTrail = (_id: string) => {}
let flyToPlace = (_lat: number, _lon: number, _zoom?: number) => {}
const nearbyConflict = ref<{ trail: any; resolve: (proceed: boolean) => void } | null>(null)
const mapView = ref<{ startAddMode: (t: string) => void; cancelAddMode: () => void } | null>(null)
const fabMenuOpen = ref(false)
const addMode = ref<string | undefined>(undefined)

function onAddBtnClick() {
  fabMenuOpen.value = !fabMenuOpen.value
  if (addMode.value) mapView.value?.cancelAddMode()
}

function onFabMenuClick(e: MouseEvent) {
  const target = e.target as HTMLElement
  if (!target.classList.contains('fab-item')) return
  fabMenuOpen.value = false
  const type = target.dataset.type
  if (type) mapView.value?.startAddMode(type)
}
const addSpotModal = reactive({ open: false, lat: 0, lng: 0, type: 'trail' })

const trailIdFromQuery = route.query.trail as string | undefined
// "View on map" CTA (app/pages/trails/[slug].vue's bottom-cta, Decision 10
// of the spot-detail-real-pages spec): `?fly=lat,lng` flies/centers the
// camera on a spot without opening anything on top — replaces the old
// `?trail=slug` panel-reopen pattern for that one CTA. `?trail=` itself
// stays wired below for other existing entry points (search, landing-page
// links) — openTrail() flies the map to the spot's coordinates and zooms
// in, staying on /map; only clicking the spot's own marker navigates to
// its detail page (see useTrailMap.ts).
const flyToQuery = parseFlyQuery(route.query.fly, route.query.zoom)

function onMapReady(handlers: {
  openTrail: (id: string) => void
  flyToPlace: (lat: number, lon: number, zoom?: number) => void
  getCenter: () => { lat: number; lon: number } | null
}) {
  openTrail = handlers.openTrail
  flyToPlace = handlers.flyToPlace
  getCenter = handlers.getCenter

  // Warm the spot page chunk (link prefetch is off) so the first pin click isn't a cold download.
  const warm = () => {
    preloadRouteComponents('/trails/x').catch(() => {})
    // Route preloading leaves out the layout, which would then load after the page.
    import('~/layouts/default.vue').catch(() => {})
  }
  if (typeof requestIdleCallback === 'function') requestIdleCallback(warm, { timeout: 4000 })
  else setTimeout(warm, 1500)

  // A persisted "on" brings its data back only once entitled; otherwise it flips off without the teaser.
  soilStore.restore().finally(() => {
    // Deep link from the landing page / spot page: open the radar, unless restore already did.
    if (route.query.radar === '1' && !soilStore.enabled) soilButton.value?.activate()
    else soilIntro.start()
  })

  // Open trail from query param — only after map is ready so openTrail is the real function
  if (trailIdFromQuery) {
    if (trailsStore.all.length > 0) {
      openTrail(trailIdFromQuery)
    } else {
      let stop: () => void
      stop = watch(() => trailsStore.all.length, (n) => {
        if (n > 0) { openTrail(trailIdFromQuery); stop() }
      })
    }
  }

  if (flyToQuery) flyToPlace(flyToQuery.lat, flyToQuery.lng, flyToQuery.zoom)
}

// ── Boden-Radar ─────────────────────────────────────────────────────────────
const soilSheetOpen = ref(false)
const soilUnavailable = ref(false)
const soilButton = ref<{ activate: () => void } | null>(null)
const soilIntro = useSoilRadarIntro({
  busy: () => soilSheetOpen.value || mapStore.authModalOpen || addSpotModal.open || !!nearbyConflict.value,
  used: () => soilStore.enabled,
})

function onSoilIntroTry() {
  soilIntro.dismiss()
  soilButton.value?.activate()
}
let sheetTimer: ReturnType<typeof setTimeout> | null = null
let noticeTimer: ReturnType<typeof setTimeout> | null = null

function clearSheetTimer() {
  if (sheetTimer) clearTimeout(sheetTimer)
  sheetTimer = null
}

// Free users get the sample sweep first; the sheet follows once they have seen it.
function onSoilTeaser() {
  if (soilStore.mode === 'sample') { soilSheetOpen.value = true; return }
  soilStore.startSample(getCenter() ?? { lat: 51.163, lon: 10.447 })
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  clearSheetTimer()
  sheetTimer = setTimeout(() => { soilSheetOpen.value = true }, reduced ? 400 : 2000)
}

function closeSoilSheet() {
  clearSheetTimer()
  soilSheetOpen.value = false
  soilStore.stopSample()
}

// Only a user-initiated switch-on reports a failure; a restore switches off silently.
watch(() => soilStore.failure, (f) => {
  // 403: the entitlement is stale, so show the teaser (no sample, no data).
  if (f === 'locked') soilSheetOpen.value = true
  if (f !== 'unavailable') return
  soilUnavailable.value = true
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { soilUnavailable.value = false }, 4000)
})

// The auth modal would open beneath the sheet (z-index), so drop the sheet and sample first.
watch(() => mapStore.authModalOpen, (open) => {
  if (open && soilSheetOpen.value) closeSoilSheet()
})

onBeforeUnmount(() => { clearSheetTimer(); if (noticeTimer) clearTimeout(noticeTimer) })

function handleOpenTrail(id: string) { openTrail(id) }
function handleFlyTo(lat: number, lon: number, zoom?: number) { flyToPlace(lat, lon, zoom) }

function onSpotPicked(pick: { lat: number; lng: number; type: string }) {
  addSpotModal.lat = pick.lat
  addSpotModal.lng = pick.lng
  addSpotModal.type = pick.type
  addSpotModal.open = true
}

function onNearbyConflict(conflict: { trail: any; resolve: (proceed: boolean) => void }) {
  const origResolve = conflict.resolve
  nearbyConflict.value = {
    ...conflict,
    resolve: (v) => {
      nearbyConflict.value = null
      origResolve(v)
    },
  }
}

function flyToUserLocation() {
  track('locate_me', { located: !!mapStore.userLocation })
  if (mapStore.userLocation) {
    flyToPlace(mapStore.userLocation[0], mapStore.userLocation[1])
  }
}
</script>

<style scoped>
.map-page {
  position: fixed;
  inset: 0;
  overflow: hidden;
}

.mobile-topbar {
  display: none;
}

/* The full-width Boden-Radar panel would cover the FAB stack and map controls: lift them above it. */
@media (max-width: 520px) {
  .map-page.soil-open { --soil-lift: 140px; }
}

@media (max-width: 600px) {
  .mobile-topbar {
    position: absolute;
    top: 0; left: 0; right: 0;
    /* Dark to match the rest of the app's dark theme — a white strip here
       would sit directly under the status bar, forcing per-screen status
       bar icon colors instead of one consistent light-content style. */
    height: calc(62px + env(safe-area-inset-top));
    background: var(--color-page-bg-light, #16181a);
    box-shadow: 0 1px 6px rgba(0,0,0,0.3);
    z-index: 1050;
  }
}

.add-btn-wrapper {
  position: absolute;
  right: 10px;
  bottom: calc(5.5em + var(--soil-lift, 0px) + env(safe-area-inset-bottom));
  z-index: 1000;
}

.fab-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  z-index: 9999;
  background: rgba(255,255,255,0.9);
  backdrop-filter: blur(6px);
  padding: 8px;
  border-radius: 10px;
  box-shadow: 0 3px 8px rgba(0,0,0,0.25);
}
.fab-menu.hidden { display: none; }

.fab-item {
  background: #fff; border: 1px solid #2b6cb0;
  border-radius: 6px; padding: 0.3em 0.6em;
  font-size: 0.75em; text-align: start; cursor: pointer; white-space: nowrap;
}
.fab-item:hover { background: #eef6ff; }

.add-trail-btn {
  background: #2b6cb0; color: white; border: none;
  border-radius: 0.4em;
  min-width: 44px; min-height: 44px;
  padding: 0 0.9em;
  cursor: pointer; font-size: 0.85em; font-weight: 600;
  box-shadow: 0 3px 6px rgba(0,0,0,0.25);
  display: flex; align-items: center; justify-content: center;
}
.add-trail-btn:hover { background: #3182ce; }
.add-trail-btn.active { background: #38a169; }

.location-btn {
  position: absolute;
  right: 10px;
  bottom: calc(8em + var(--soil-lift, 0px) + env(safe-area-inset-bottom));
  z-index: 1000;
  background: #2b6cb0;
  color: white;
  border: none;
  border-radius: 0.4em;
  min-width: 44px; min-height: 44px;
  padding: 0;
  cursor: pointer;
  font-size: 1em;
  box-shadow: 0 3px 6px rgba(0,0,0,0.25);
  display: flex; align-items: center; justify-content: center;
}
.location-btn:hover { background: #3182ce; }

.soil-notice {
  position: absolute;
  left: 50%;
  top: calc(70px + env(safe-area-inset-top));
  transform: translateX(-50%);
  z-index: 1200;
  margin: 0;
  padding: 8px 14px;
  border-radius: 99px;
  background: rgba(26, 32, 53, 0.92);
  color: #fff;
  font: 600 13px system-ui, sans-serif;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
}
</style>
