import { initPerf } from '~/analytics/perf'

export default defineNuxtPlugin(() => {
  // /embed/* runs inside an iframe; the host page owns the loading measurement.
  if (window.location.pathname.startsWith('/embed/')) return
  initPerf()
})
