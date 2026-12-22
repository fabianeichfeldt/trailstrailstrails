// Open aerial photos (DOP, 20 cm) of the German state survey offices, for the 3D spot view.
// Add a state: outline in stateBorders.ts + a row here, after checking licence, CORS and EPSG:3857.
import { BW, BY, TH, type Ring } from './stateBorders'

export interface AerialImagery {
  id: string
  /** Raster tile URL template with MapLibre's {bbox-epsg-3857}; px = tile size in device pixels. */
  tileUrl(px: number): string
  /** Credit line the licence requires. Static HTML, never user data. */
  attribution: string
}

interface Provider extends AerialImagery { border: Ring }

const CC_BY = '<a href="https://creativecommons.org/licenses/by/4.0/deed.de" target="_blank" rel="noopener">CC BY 4.0</a>'
const DL_BY = '<a href="https://www.govdata.de/dl-de/by-2-0" target="_blank" rel="noopener">Datenlizenz Deutschland – Namensnennung – Version 2.0</a>'

const wms = (base: string, layer: string) => (px: number) =>
  `${base}?service=WMS&request=GetMap&version=1.1.1&layers=${layer}&styles=&srs=EPSG:3857&format=image/jpeg&width=${px}&height=${px}&bbox={bbox-epsg-3857}`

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
