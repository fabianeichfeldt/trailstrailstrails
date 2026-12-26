// The sun mode on the 3D map: shadow image over the terrain and trails coloured by light.
// Takes the map instance untyped, so terrainMap.ts stays the only owner of the map library.
import { litRuns, type LatLng } from './sunShade'
import type { SunFrame } from './sunEngine'
import { buildFlightPath, pointAt, smoothTrack, type TrackPoint } from './trailFlight'

export const SUN_COLOR = '#ffc933'
export const SHADE_COLOR = '#a9c6f0'

export interface SunScene {
  frame: SunFrame
  tracks: { id: string; kind: 'trail' | 'tour'; samples: LatLng[]; share: number | null }[]
}

/** Points every 20 m or so, evenly spaced, so the share is a share of the length. */
export function sunSamples(points: readonly TrackPoint[]): LatLng[] {
  const path = buildFlightPath(smoothTrack(points))
  const n = Math.max(20, Math.min(500, Math.ceil(path.length / 20)))
  return Array.from({ length: n }, (_, i) => {
    const [lat, lng] = pointAt(path, ((i + 0.5) / n) * path.length)
    return [lat, lng]
  })
}

export interface SunLayerOptions {
  /** The shadow goes under this layer, the coloured trails under `hit`. */
  below: string
  /** Hides the usual lines of these trails; empty = show all again. */
  replaceLines(ids: string[]): void
  lineWidth?(px: number): unknown
}

const SUN_LAYERS = ['sun-far', 'sun-light', 'sun-casing', 'sun-lit', 'sun-shade']
const SUN_SOURCES = ['sun-far', 'sun-light', 'sun-tracks']
// Draped layers are cached as textures: a paint fading in would be frozen half way (black, at first).
const AT_ONCE = { duration: 0 }
const WORLD: [number, number][] = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]]

export function createSunLayer(map: any, { below, replaceLines, lineWidth = px => px }: SunLayerOptions) {
  let replaced = ''
  let scene: SunScene | null = null
  let selected: string | null = null

  function lines() {
    const features = scene!.tracks.flatMap((t) => {
      const flags = scene!.frame.flags[t.id]
      // Tours stay the thin dashed lines they are, unless one is picked.
      if (!flags || (t.kind === 'tour' && t.id !== selected)) return []
      return litRuns(flags).map(run => ({
        type: 'Feature', properties: { id: t.id, lit: run.lit },
        geometry: { type: 'LineString', coordinates: t.samples.slice(run.from, run.to + 1).map(([lat, lng]) => [lng, lat]) },
      }))
    })
    return { type: 'FeatureCollection', features }
  }

  function replace(ids: string[]) {
    const key = ids.join('\n')
    if (key !== replaced) replaceLines(ids)
    replaced = key
  }

  function outside() {
    const [a, b, c, d] = scene!.frame.corners
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [WORLD, [a, b, c, d, a]] } }
  }

  function tone() {
    const [r, g, b, a] = scene!.frame.tone
    return { 'fill-color': `rgb(${[r, g, b].map(Math.round).join()})`, 'fill-opacity': a }
  }

  function focus() {
    const opacity = selected ? ['case', ['==', ['get', 'id'], selected], 1, 0.55] : 1
    for (const layer of ['sun-casing', 'sun-lit', 'sun-shade']) map.setPaintProperty(layer, 'line-opacity', opacity)
  }

  function add() {
    map.addSource('sun-far', { type: 'geojson', data: outside() })
    map.addSource('sun-light', { type: 'image', coordinates: scene!.frame.corners })
    map.addSource('sun-tracks', { type: 'geojson', data: lines() })
    map.addLayer({ id: 'sun-far', type: 'fill', source: 'sun-far', paint: { ...tone(), 'fill-antialias': false, 'fill-color-transition': AT_ONCE, 'fill-opacity-transition': AT_ONCE } }, below)
    map.addLayer({ id: 'sun-light', type: 'raster', source: 'sun-light', paint: { 'raster-fade-duration': 0 } }, below)
    const round = { 'line-cap': 'round', 'line-join': 'round' }
    const fade = { 'line-opacity-transition': AT_ONCE }
    map.addLayer({ id: 'sun-casing', type: 'line', source: 'sun-tracks', layout: round, paint: { 'line-color': '#0d1512', 'line-width': lineWidth(8.5), ...fade } }, 'hit')
    map.addLayer({ id: 'sun-lit', type: 'line', source: 'sun-tracks', layout: round, filter: ['==', ['get', 'lit'], true], paint: { 'line-color': SUN_COLOR, 'line-width': lineWidth(5), ...fade } }, 'hit')
    // Dashed as well as blue: sun and shade must not differ by colour alone.
    map.addLayer({ id: 'sun-shade', type: 'line', source: 'sun-tracks', filter: ['==', ['get', 'lit'], false], paint: { 'line-color': SHADE_COLOR, 'line-width': lineWidth(4), 'line-dasharray': [1.6, 0.8], ...fade } }, 'hit')
  }

  return {
    show(next: SunScene) {
      scene = next
      if (!map.getSource('sun-light')) add()
      else {
        // Paint first: the new data is what redraws the cached textures.
        for (const [key, value] of Object.entries(tone())) map.setPaintProperty('sun-far', key, value)
        map.getSource('sun-far').setData(outside())
        map.getSource('sun-tracks').setData(lines())
      }
      const { rgba, width, height, corners } = next.frame
      const source = map.getSource('sun-light')
      source.updateImage({ image: new ImageData(rgba, width, height), coordinates: corners })
      // A trail outside the computed area has no light to show and keeps its own colour.
      replace(next.tracks.filter(t => t.kind === 'trail' && next.frame.flags[t.id]).map(t => t.id))
      focus()
    },
    select(id: string | null) {
      selected = id
      if (!scene) return
      map.getSource('sun-tracks').setData(lines())
      focus()
    },
    hide() {
      if (!scene) return
      scene = null
      for (const layer of SUN_LAYERS) map.removeLayer(layer)
      for (const source of SUN_SOURCES) map.removeSource(source)
      replace([])
    },
  }
}
