import type { AnalyticsData, AnalyticsEvent } from './events'
import { createEngagement } from './engagement'

export type UmamiTrackProps = Record<string, unknown>

declare global {
  interface Window {
    umami?: {
      track: (
        event: string | ((props: UmamiTrackProps) => UmamiTrackProps),
        data?: AnalyticsData,
      ) => void
    }
  }
}

function send(event: AnalyticsEvent, data?: AnalyticsData) {
  if (typeof window === 'undefined') return
  window.umami?.track(event, data)
}

const recordEngagement = createEngagement(() => send('engaged'))

/** Silent no-op when Umami is absent (dev, tests, blocked, SSR). */
export function track(event: AnalyticsEvent, data?: AnalyticsData) {
  send(event, data)
  recordEngagement(event)
}

/** Sends a non-engagement event carrying fields in the URL query (pathname only, dropping any visitor query). */
export function sendEventWithQuery(event: AnalyticsEvent, query: string) {
  if (typeof window === 'undefined') return
  const pathname = window.location.pathname
  const url = query ? `${pathname}?${query}` : pathname
  window.umami?.track(props => ({ ...props, name: event, url }))
}
