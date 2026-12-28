/** Only the 2D map engine is worth a prefetch hint: /map always needs it, but finds it late. */
export const isPrefetched = (manifestId: string) =>
  /(^|\/)map\/leafletBundle\.ts$|\/leaflet\/dist\/leaflet-src\.js$/.test(manifestId)
