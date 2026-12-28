// Leaflet's own placeholder for a cancelled tile.
const EMPTY = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='

/** Cancels tiles still loading, so on a slow line they no longer hold up the page the user is leaving for. */
export function dropPendingTiles(map: HTMLElement | null) {
  for (const img of map?.querySelectorAll<HTMLImageElement>('img.leaflet-tile:not(.leaflet-tile-loaded)') ?? []) img.src = EMPTY
}
