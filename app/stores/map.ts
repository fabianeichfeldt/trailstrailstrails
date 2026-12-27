export const useMapStore = defineStore('map', () => {
  // Currently selected trail/park — drives the side panel
  const activeTrailId = ref<string | null>(null)
  const panelOpen = ref(false)

  // User's GPS position from the browser Geolocation API
  const userLocation = ref<[number, number] | null>(null)

  // UI overlay visibility
  const authModalOpen = ref(false)
  const drawerOpen = ref(false)

  // Report-an-error modal — triggered from the vanilla-JS map layer via
  // the injected Auth adapter's openReportModal(), same mechanism as authModalOpen
  const reportModalOpen = ref(false)
  const reportModalTrailId = ref<string | null>(null)
  const reportModalTrailName = ref<string | null>(null)

  // 3D mode of /map. In memory only: it survives a visit to a spot page, not a reload. `zoom` is Leaflet's.
  const terrainOpen = ref(false)
  const terrainCamera = ref<{ lat: number; lng: number; zoom: number; bearing?: number; pitch?: number } | null>(null)
  /** Aerial photos instead of the map picture. */
  const terrainPhotos = ref(false)
  /** Sun mode; `date` is YYYY-MM-DD, `minutes` since midnight, German time. Empty date = not opened yet. */
  const terrainSun = ref({ on: false, date: '', minutes: 0 })

  function openTrail(id: string) {
    activeTrailId.value = id
    panelOpen.value = true
  }

  function closePanel() {
    activeTrailId.value = null
    panelOpen.value = false
  }

  return {
    activeTrailId,
    panelOpen,
    userLocation,
    authModalOpen,
    drawerOpen,
    reportModalOpen,
    reportModalTrailId,
    reportModalTrailName,
    terrainOpen,
    terrainCamera,
    terrainPhotos,
    terrainSun,
    openTrail,
    closePanel,
  }
})
