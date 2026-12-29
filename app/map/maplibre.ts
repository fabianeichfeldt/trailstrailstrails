// The one door to maplibre-gl (~1.5 MB, loaded on demand) and what both 3D renderers share.
import { HEIGHT_TILES } from './heightTile'
import type { RasterDEMSourceSpecification, SkySpecification } from 'maplibre-gl'

export type { ExpressionSpecification, LayerSpecification, Map as MapLibreMap, SourceSpecification } from 'maplibre-gl'

export async function loadMapLibre() {
  const [ml, { default: workerUrl }] = await Promise.all([
    import('maplibre-gl'),
    import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
  ])
  ml.setWorkerUrl(workerUrl)
  return ml
}

/** Brighter than DIFF_COLOR: these sit on dark forest photos, not on a pale map. */
export const TERRAIN_COLOR: Record<string, string> = {
  green: '#35d04f', blue: '#2f9bff', red: '#ff4238', black: '#111111', 'double-black': '#111111',
}

export const EXAGGERATION = 1.3

export const DEM_SOURCE: RasterDEMSourceSpecification = {
  type: 'raster-dem', tiles: [HEIGHT_TILES], encoding: 'terrarium',
  tileSize: 512, maxzoom: 16,
  attribution: 'Gelände: <a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener">© Mapterhorn</a>',
}

export const SKY: SkySpecification = {
  'sky-color': '#5d9fd6', 'horizon-color': '#dbe9f0', 'fog-color': '#d3e0e4', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75,
}

export const LOCALE = {
  'Map.Title': 'Karte',
  'Popup.Close': 'Schließen',
  'NavigationControl.ZoomIn': 'Vergrößern',
  'NavigationControl.ZoomOut': 'Verkleinern',
  'NavigationControl.ResetBearing': 'Nach Norden ausrichten',
}
