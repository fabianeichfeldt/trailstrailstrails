// The painted ground of the 3D /map: OpenFreeMap vector tiles, tint and shading, in our own colours.
import { DEM_SOURCE, type ExpressionSpecification, type LayerSpecification, type MapLibreMap, type SourceSpecification } from './maplibre'

export const GROUND_URL = 'https://tiles.openfreemap.org/planet'
export const GROUND_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf'
/** Light of its own, which would contradict the sun mode. */
export const GROUND_LIGHT = ['relief-form', 'relief-side']

export const GROUND_SOURCES: Record<string, SourceSpecification> = {
  // Terrain takes its heights one zoom level coarser, which would blur shading from the same source.
  // 14 is fine enough for shading and saves phones the many tiles beyond.
  dem: { ...DEM_SOURCE, maxzoom: 14 },
  'dem-terrain': DEM_SOURCE,
  ground: { type: 'vector', url: GROUND_URL },
}

const INK = '#1F2A44'
const HALO = 'rgba(250,248,242,0.92)'
const ROUND = { 'line-cap': 'round' as const, 'line-join': 'round' as const }
const ROADS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']
const NAME = ['coalesce', ['get', 'name:de'], ['get', 'name:latin'], ['get', 'name']] as unknown as ExpressionSpecification
const PEAK_NAME = ['case', ['has', 'ele'],
  ['format', NAME, {}, '\n', {}, ['concat', ['to-string', ['get', 'ele']], ' m'], { 'font-scale': 0.85, 'text-font': ['literal', ['Noto Sans Regular']] }],
  NAME] as unknown as ExpressionSpecification

const zoomed = (...stops: number[]) => ['interpolate', ['linear'], ['zoom'], ...stops] as unknown as ExpressionSpecification
const isClass = (...values: string[]) => ['match', ['get', 'class'], values, true, false] as unknown as ExpressionSpecification
const vector = (id: string, sourceLayer: string, rest: object) =>
  ({ id, source: 'ground', 'source-layer': sourceLayer, ...rest }) as LayerSpecification

function road(id: string, color: string, extra: number): LayerSpecification {
  const width = (major: number, mid: number, minor: number) =>
    ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], major + extra, ['secondary', 'tertiary'], mid + extra, minor + extra]
  return vector(id, 'transportation', {
    type: 'line', minzoom: 8, layout: ROUND,
    filter: ['all', isClass(...ROADS), ['step', ['zoom'], isClass(...ROADS.slice(0, 3)), 10, isClass(...ROADS.slice(0, 5)), 12, true]],
    paint: {
      'line-color': color,
      'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], 8, width(0.1, 0, 0), 10, width(1.1, 0.8, 0.4), 12, width(2.2, 1.6, 0.9), 16, width(9, 7, 5)],
    },
  })
}

function place(name: string, minzoom: number, size: ExpressionSpecification, filter: unknown = isClass(name)): LayerSpecification {
  return vector(`label-${name}`, 'place', {
    type: 'symbol', minzoom, filter,
    layout: { 'text-field': NAME, 'text-font': ['Noto Sans Bold'], 'text-size': size, 'text-max-width': 7, 'symbol-sort-key': ['get', 'rank'], 'text-padding': 14 },
    paint: { 'text-color': INK, 'text-halo-color': HALO, 'text-halo-width': 1.6, 'text-halo-blur': 0.4 },
  })
}

/** Everything below the photos and tracks. */
export const GROUND_LAYERS: LayerSpecification[] = [
  { id: 'ground', type: 'background', paint: { 'background-color': '#D9E3CB' } },
  // Greener in the valleys, paler toward the summits.
  {
    id: 'tint', type: 'color-relief', source: 'dem',
    paint: {
      'color-relief-color': ['interpolate', ['linear'], ['elevation'],
        0, '#CFDDBF', 450, '#D6E2C6', 800, '#DDE6D0', 1200, '#E6E6CB', 1700, '#EBE3CB', 2200, '#EDE8DC', 2700, '#F3F1EA', 3600, '#FCFBF8'],
    },
  },
  vector('residential', 'landuse', {
    type: 'fill', filter: isClass('residential', 'suburb', 'neighbourhood', 'industrial', 'commercial'),
    paint: { 'fill-color': '#E6D9C8', 'fill-opacity': zoomed(7, 0.45, 12, 0.8) },
  }),
  vector('meadow', 'landcover', { type: 'fill', filter: isClass('grass', 'farmland'), paint: { 'fill-color': '#CFE0B4', 'fill-opacity': 0.3, 'fill-antialias': false } }),
  // Greyer than a forest should be, so that green trails stand out on it.
  vector('forest', 'landcover', { type: 'fill', filter: isClass('wood'), paint: { 'fill-color': '#9DB59D', 'fill-opacity': zoomed(6, 0.3, 8, 0.55, 10, 0.75, 12, 0.8), 'fill-antialias': false } }),
  vector('forest-grain', 'landcover', { type: 'fill', minzoom: 12, filter: isClass('wood'), paint: { 'fill-pattern': 'trees', 'fill-opacity': zoomed(12, 0, 13.5, 0.7) } }),
  vector('rock', 'landcover', { type: 'fill', filter: isClass('rock', 'sand'), paint: { 'fill-color': '#E2E2DD', 'fill-opacity': 0.85 } }),
  vector('rock-grain', 'landcover', { type: 'fill', minzoom: 11, filter: isClass('rock'), paint: { 'fill-pattern': 'scree', 'fill-opacity': zoomed(11, 0, 13, 0.7) } }),
  vector('ice', 'landcover', { type: 'fill', filter: isClass('ice'), paint: { 'fill-color': '#EEF4F8', 'fill-opacity': 0.95 } }),
  vector('wetland', 'landcover', { type: 'fill', filter: isClass('wetland'), paint: { 'fill-color': '#B9D3C4', 'fill-opacity': 0.6 } }),
  // Warm light from three sides against blue shadows gives the form, one low light the drama.
  {
    id: 'relief-form', type: 'hillshade', source: 'dem',
    paint: {
      'hillshade-method': 'multidirectional',
      'hillshade-illumination-direction': [115, 160, 205],
      'hillshade-illumination-altitude': [42, 48, 42],
      'hillshade-illumination-anchor': 'map',
      'hillshade-highlight-color': ['rgba(255,250,225,0.18)', 'rgba(255,248,220,0.28)', 'rgba(255,250,225,0.14)'],
      'hillshade-shadow-color': ['rgba(84,92,140,0.22)', 'rgba(70,82,132,0.34)', 'rgba(84,92,140,0.2)'],
      'hillshade-exaggeration': zoomed(5, 1, 8, 0.85, 11, 0.55, 14, 0.4),
    },
  },
  {
    id: 'relief-side', type: 'hillshade', source: 'dem',
    paint: {
      'hillshade-illumination-direction': 160,
      'hillshade-illumination-anchor': 'map',
      'hillshade-highlight-color': 'rgba(255,224,150,0.4)',
      'hillshade-shadow-color': 'rgba(58,66,124,0.5)',
      'hillshade-accent-color': 'rgba(70,80,120,0.12)',
      'hillshade-exaggeration': 0.5,
    },
  },
  vector('water', 'water', { type: 'fill', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': '#7FB2CF' } }),
  vector('shore', 'water', { type: 'line', minzoom: 9, filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'line-color': '#5E93B4', 'line-width': 0.8 } }),
  vector('river', 'waterway', {
    type: 'line', minzoom: 8, layout: ROUND,
    filter: ['all', ['!=', ['get', 'brunnel'], 'tunnel'], ['step', ['zoom'], isClass('river'), 13, true]],
    paint: {
      'line-color': '#6FA5C6',
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, ['match', ['get', 'class'], 'river', 0.6, 0.2], 12, ['match', ['get', 'class'], 'river', 1.6, 0.6], 16, ['match', ['get', 'class'], 'river', 5, 2]],
    },
  }),
  vector('border', 'boundary', {
    type: 'line', layout: ROUND, filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
    paint: { 'line-color': '#8E6C80', 'line-width': zoomed(4, 0.8, 12, 2), 'line-dasharray': [4, 2], 'line-opacity': 0.75 },
  }),
  road('road-casing', '#ADA596', 1.2),
  road('road', '#FFFFFF', 0),
  // The way up is usually a forest road: solid, where a footpath is dashed.
  vector('track', 'transportation', {
    type: 'line', minzoom: 11.5, layout: ROUND, filter: isClass('track'),
    paint: { 'line-color': '#8A7862', 'line-width': zoomed(11.5, 0.7, 14, 1.6, 17, 3.2), 'line-opacity': zoomed(11.5, 0.5, 13, 0.9) },
  }),
  vector('path', 'transportation', {
    type: 'line', minzoom: 11.5, filter: isClass('path'),
    paint: { 'line-color': '#6B5F54', 'line-width': zoomed(11.5, 0.6, 14, 1.2, 17, 2.4), 'line-dasharray': [3, 2], 'line-opacity': zoomed(11.5, 0.5, 13, 0.9) },
  }),
  vector('lift', 'transportation', { type: 'line', minzoom: 11, filter: isClass('aerialway'), paint: { 'line-color': '#4A4A55', 'line-width': 1, 'line-opacity': 0.7 } }),
  vector('building', 'building', { type: 'fill', minzoom: 13.5, paint: { 'fill-color': '#CDBBA7', 'fill-outline-color': '#A8937E' } }),
]

/** On top of everything drawn on the ground, photos included. */
export const GROUND_LABELS: LayerSpecification[] = [
  vector('label-lake', 'water_name', {
    type: 'symbol', minzoom: 8.5, filter: isClass('lake'),
    layout: { 'text-field': NAME, 'text-font': ['Noto Sans Italic'], 'text-size': zoomed(9, 11, 14, 15), 'text-max-width': 6, 'text-letter-spacing': 0.04 },
    paint: { 'text-color': '#1F4E73', 'text-halo-color': HALO, 'text-halo-width': 1.4 },
  }),
  vector('label-hut', 'poi', {
    type: 'symbol', minzoom: 11.5, filter: ['match', ['get', 'subclass'], ['alpine_hut', 'wilderness_hut'], true, false],
    layout: {
      'icon-image': 'hut', 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': 11,
      'text-anchor': 'top', 'text-offset': [0, 0.7], 'text-optional': true, 'text-max-width': 8,
    },
    paint: { 'text-color': INK, 'text-halo-color': HALO, 'text-halo-width': 1.4 },
  }),
  vector('label-peak', 'mountain_peak', {
    type: 'symbol', minzoom: 7,
    // Only the giants from afar. The low mountain ranges, where most spots are, get theirs from 11 on.
    filter: ['all', ['has', 'name'], isClass('peak', 'volcano'), ['step', ['zoom'],
      ['all', ['==', ['get', 'rank'], 1], ['>=', ['coalesce', ['get', 'ele'], 0], 3000]],
      9, ['all', ['==', ['get', 'rank'], 1], ['>=', ['coalesce', ['get', 'ele'], 0], 1500]],
      11, ['<=', ['coalesce', ['get', 'rank'], 9], 1],
      12, ['<=', ['coalesce', ['get', 'rank'], 9], 2],
      14, true]],
    layout: {
      'icon-image': 'peak', 'text-field': PEAK_NAME, 'text-font': ['Noto Sans Bold'], 'text-size': zoomed(8, 10.5, 14, 12.5),
      'text-anchor': 'top', 'text-offset': [0, 0.45], 'text-max-width': 9, 'text-padding': zoomed(7, 30, 12, 26, 14, 8),
      'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'ele'], 0]],
    },
    paint: { 'text-color': INK, 'text-halo-color': HALO, 'text-halo-width': 1.5 },
  }),
  place('village', 11.5, zoomed(11, 11, 15, 14)),
  place('town', 8.5, zoomed(9, 11.5, 14, 17)),
  place('city', 4, zoomed(5, 11, 8, 14, 13, 19), ['all', isClass('city'), ['step', ['zoom'], ['<=', ['coalesce', ['get', 'rank'], 9], 4], 7, ['<=', ['coalesce', ['get', 'rank'], 9], 7], 8, true]]),
]

// ── The „Graustufen“ switch ──

const MUTED = 0.5

function muteColor(color: string): string {
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color)
  const [r, g, b, a] = hex ? [...hex.slice(1).map(h => parseInt(h, 16)), 1] : color.match(/[\d.]+/g)!.map(Number)
  const grey = 0.3 * r! + 0.59 * g! + 0.11 * b!
  return `rgba(${[r!, g!, b!].map(v => Math.round(v + (grey - v) * MUTED)).join()},${a})`
}

function muted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(muted)
  return typeof value === 'string' && /^(#[\da-f]{6}$|rgba\()/i.test(value) ? muteColor(value) : value
}

/** The colours of the ground, in full or closer to grey; labels keep theirs. */
export function groundColors(mute: boolean): { layer: string; property: string; value: unknown }[] {
  return GROUND_LAYERS.flatMap(l => Object.entries(l.paint ?? {})
    .filter(([property]) => property.endsWith('-color'))
    .map(([property, value]) => ({ layer: l.id, property, value: mute ? muted(value) : value })))
}

// ── Icons and textures, painted here so nothing has to be fetched ──

const SPECKS: [number, number][] = [[8, 10], [30, 4], [50, 16], [18, 28], [40, 34], [58, 42], [6, 48], [28, 52], [48, 56]]

export function addGroundImages(map: Pick<MapLibreMap, 'addImage'>) {
  function add(id: string, size: number, draw: (ctx: CanvasRenderingContext2D) => void) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d')!
    draw(ctx)
    map.addImage(id, ctx.getImageData(0, 0, size, size), { pixelRatio: 2 })
  }
  const icon = (path: string, fill: string) => (ctx: CanvasRenderingContext2D) => {
    const shape = new Path2D(path)
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3.5
    ctx.strokeStyle = HALO
    ctx.stroke(shape)
    ctx.fillStyle = fill
    ctx.fill(shape)
  }
  add('peak', 20, icon('M10 3 L18 16 L2 16 Z', INK))
  add('hut', 24, icon('M12 3 L21 11 L19 11 L19 20 L5 20 L5 11 L3 11 Z', '#9A3B2E'))
  add('trees', 64, (ctx) => {
    const dot = (x: number, y: number, radius: number, color: string) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, 7)
      ctx.fill()
    }
    for (const [x, y] of SPECKS) {
      dot(x, y + 2, 3.2, 'rgba(58,98,72,0.42)')
      dot(x - 1, y + 1, 1.3, 'rgba(214,232,200,0.45)')
    }
  })
  add('scree', 64, (ctx) => {
    ctx.strokeStyle = 'rgba(100,104,118,0.45)'
    ctx.lineWidth = 1.2
    for (const [x, y] of SPECKS) {
      ctx.beginPath()
      ctx.moveTo(x - 2, y + 3)
      ctx.lineTo(x + 1, y)
      ctx.lineTo(x + 4, y + 2)
      ctx.stroke()
    }
  })
}
