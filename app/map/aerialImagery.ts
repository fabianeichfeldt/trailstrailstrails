// Open aerial photos (DOP, 20 cm) of the German state survey offices, for the 3D views.
// Add a state: outline in stateBorders.ts + a row here, after checking licence, CORS and EPSG:3857.
import type { ViewBounds } from './markerPresentation'
import { BW, BY, TH, type Ring } from './stateBorders'
import { boundsOf, expandBounds } from './terrainView'

type Format = 'image/jpeg' | 'image/png'

export interface AerialImagery {
  id: string
  /** Raster tile URL template with MapLibre's {bbox-epsg-3857}; px = tile size in device pixels. */
  tileUrl(px: number, format?: Format): string
  /** Credit line the licence requires. Static HTML, never user data. */
  attribution: string
}

interface Provider extends AerialImagery { border: Ring }

const CC_BY = '<a href="https://creativecommons.org/licenses/by/4.0/deed.de" target="_blank" rel="noopener">CC BY 4.0</a>'
const DL_BY = '<a href="https://www.govdata.de/dl-de/by-2-0" target="_blank" rel="noopener">Datenlizenz Deutschland – Namensnennung – Version 2.0</a>'

const wms = (base: string, layer: string) => (px: number, format: Format = 'image/jpeg') =>
  `${base}?service=WMS&request=GetMap&version=1.1.1&layers=${layer}&styles=&srs=EPSG:3857&format=${format}${format === 'image/png' ? '&transparent=true' : ''}&width=${px}&height=${px}&bbox={bbox-epsg-3857}`

const PROVIDERS: readonly Provider[] = [
  {
    id: 'bw',
    border: BW,
    tileUrl: wms('https://owsproxy.lgl-bw.de/owsproxy/ows/WMS_LGL-BW_ATKIS_DOP_20_C', 'IMAGES_DOP_20_RGB'),
    // The licence wants the year the data was retrieved.
    attribution: `Luftbild: LGL-BW (${new Date().getFullYear()}) ${DL_BY}, <a href="https://www.lgl-bw.de" target="_blank" rel="noopener">www.lgl-bw.de</a>`,
  },
  {
    id: 'by',
    border: BY,
    tileUrl: wms('https://geoservices.bayern.de/od/wms/dop/v1/dop20', 'by_dop20c'),
    attribution: `Luftbild: Bayerische Vermessungsverwaltung – <a href="https://www.geodaten.bayern.de" target="_blank" rel="noopener">www.geodaten.bayern.de</a>, ${CC_BY}`,
  },
  {
    id: 'th',
    border: TH,
    tileUrl: wms('https://www.geoproxy.geoportal-th.de/geoproxy/services/DOP20', 'th_dop'),
    attribution: `Luftbild: © GDI-Th, ${CC_BY}`,
  },
]

function inRing(lat: number, lng: number, ring: Ring): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!
    const [xj, yj] = ring[j]!
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** The imagery covering every given [lat, lng, …] point, or null: photos end at the state border. */
export function aerialImageryFor(points: readonly (readonly number[])[]): AerialImagery | null {
  if (!points.length) return null
  return PROVIDERS.find(p => points.every(([lat, lng]) => inRing(lat!, lng!, p.border))) ?? null
}

// ── Overview map: every state at once, cut out along its border ──

export interface AerialRegion extends AerialImagery { bounds: ViewBounds }

export const AERIAL_REGIONS: readonly AerialRegion[] = PROVIDERS.map(({ border, ...p }) => ({
  ...p, bounds: boundsOf(border.map(([lon, lat]) => ({ lat, lon }))),
}))

/** Ids of the states whose photos can appear in this view. */
export function aerialRegionsIn(view: ViewBounds): Set<string> {
  return new Set(AERIAL_REGIONS
    .filter(({ bounds: b }) => b.south <= view.north && b.north >= view.south && b.west <= view.east && b.east >= view.west)
    .map(r => r.id))
}

/** Whether photos cover the middle or a corner of this view. The bounds alone reach far beyond the border. */
export function hasAerialIn({ south, north, west, east }: ViewBounds): boolean {
  return [[(south + north) / 2, (west + east) / 2], [south, west], [south, east], [north, west], [north, east]]
    .some(point => aerialImageryFor([point]))
}

function crossesBox([ax, ay]: Ring[number], [bx, by]: Ring[number], b: ViewBounds): boolean {
  let from = 0
  let to = 1
  for (const [p, d, lo, hi] of [[ax, bx - ax, b.west, b.east], [ay, by - ay, b.south, b.north]] as const) {
    if (d === 0) {
      if (p < lo || p > hi) return false
      continue
    }
    const t1 = (lo - p) / d
    const t2 = (hi - p) / d
    from = Math.max(from, Math.min(t1, t2))
    to = Math.min(to, Math.max(t1, t2))
  }
  return from <= to
}

/** The outlines are simplified to about 1 km, and offices deliver whole survey squares. */
const BORDER_SLACK_KM = 3
const HALF_WORLD_M = 20037508.342789244

/**
 * What to load for one tile: nothing outside the state, a photo inside it, and near the border a PNG
 * whose area without photos is transparent or white (`cutWhite`). Null = nothing to show.
 */
export function aerialTile(id: string, z: number, x: number, y: number, px: number): { url: string; cutWhite: boolean } | null {
  const p = PROVIDERS.find(q => q.id === id)
  if (!p) return null
  const n = 2 ** z
  const lat = (row: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * row / n))) * 180 / Math.PI
  const tile = { south: lat(y + 1), north: lat(y), west: x / n * 360 - 180, east: (x + 1) / n * 360 - 180 }
  const box = expandBounds(tile, BORDER_SLACK_KM)
  const cutWhite = p.border.some((a, i) => crossesBox(a, p.border[(i + 1) % p.border.length]!, box))
  if (!cutWhite && !inRing((tile.south + tile.north) / 2, (tile.west + tile.east) / 2, p.border)) return null
  const size = 2 * HALF_WORLD_M / n
  const west = x * size - HALF_WORLD_M
  const north = HALF_WORLD_M - y * size
  // PNGs weigh ten times a JPEG, so border tiles stay at 512.
  const url = cutWhite ? p.tileUrl(Math.min(px, 512), 'image/png') : p.tileUrl(px)
  return { url: url.replace('{bbox-epsg-3857}', [west, north - size, west + size, north].join(',')), cutWhite }
}

/** Pure white in a border tile means "no photo here"; the pale seam blended with it goes too. RGBA bytes, changed in place. */
export function clearWhite(rgba: Uint8ClampedArray, width: number): void {
  const lightest = (i: number) => Math.min(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)
  const row = width * 4
  const seam: number[] = []
  for (let i = 0; i < rgba.length; i += 4) {
    if (lightest(i) !== 255) {
      const x = i % row
      const besideWhite = (x > 0 && lightest(i - 4) === 255) || (x < row - 4 && lightest(i + 4) === 255)
        || (i >= row && lightest(i - row) === 255) || (i + row < rgba.length && lightest(i + row) === 255)
      if (besideWhite && lightest(i) > 150) seam.push(i)
    }
  }
  for (let i = 0; i < rgba.length; i += 4) if (lightest(i) === 255) rgba[i + 3] = 0
  for (const i of seam) rgba[i + 3] = 0
}
