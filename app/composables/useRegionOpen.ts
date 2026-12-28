import { onMounted } from 'vue'
import { claimSpotView, isInitialRoute } from '~/analytics/spotView'
import { track } from '~/analytics/track'

/** Reports a region page reached by an in-app link; a cold open is a landing, not an action. */
export function useRegionOpen(regionKey: string | null) {
  onMounted(() => {
    if (regionKey && !isInitialRoute() && claimSpotView(`region:${regionKey}`)) track('region_open')
  })
}
