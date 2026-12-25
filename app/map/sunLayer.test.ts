// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest'
import { createSunLayer, sunSamples, type SunScene } from './sunLayer'

beforeAll(() => {
  globalThis.ImageData ??= class { constructor(public data: unknown, public width: number, public height: number) {} } as any
})

function fakeMap() {
  const sources: Record<string, any> = {}, layers: Record<string, any> = {}, visibility: Record<string, string> = {}
  return {
    sources, layers, visibility,
    addSource: (id: string, spec: any) => { sources[id] = { ...spec, setData(d: unknown) { this.data = d }, updateImage(o: unknown) { this.image = o }, setCoordinates() {} } },
    getSource: (id: string) => sources[id],
    removeSource: (id: string) => { delete sources[id] },
    addLayer: (layer: any) => { layers[layer.id] = layer },
    removeLayer: (id: string) => { delete layers[id] },
    setPaintProperty: (id: string, key: string, value: unknown) => { layers[id].paint[key] = value },
    setLayoutProperty: (id: string, _: string, value: string) => { visibility[id] = value },
    once: (_: string, fn: () => void) => fn(),
  }
}

const samples: [number, number][] = [[48, 7.9], [48.001, 7.9], [48.002, 7.9]]
const scene: SunScene = {
  frame: {
    rgba: new Uint8ClampedArray(16), width: 2, height: 2, corners: [[7, 49], [8, 49], [8, 48], [7, 48]],
    tone: [10, 20, 56, 0.5], flags: { a: Uint8Array.from([1, 0, 0]), t: Uint8Array.from([1, 1, 1]) }, ms: 1,
  },
  tracks: [{ id: 'a', kind: 'trail', samples, share: 35 }, { id: 't', kind: 'tour', samples, share: 100 }],
}

describe('sun layer', () => {
  it('draws the shadow and coloured trails, and restores the plain look on hide', () => {
    const map = fakeMap()
    const sun = createSunLayer(map)
    sun.show(scene)
    expect(map.sources['sun-light'].image).toBeDefined()
    expect(map.sources['sun-tracks'].data.features.map((f: any) => f.properties)).toEqual([{ id: 'a', lit: true }, { id: 'a', lit: false }])
    expect(map.layers['sun-shade'].paint['line-dasharray']).toBeDefined()
    expect(map.visibility).toEqual({ glow: 'none', casing: 'none', core: 'none' })

    sun.select('t')
    expect(map.sources['sun-tracks'].data.features.map((f: any) => f.properties.id)).toContain('t')

    sun.hide()
    expect(map.sources).toEqual({})
    expect(map.layers).toEqual({})
    expect(map.visibility).toEqual({ glow: 'visible', casing: 'visible', core: 'visible' })
  })

  it('samples a track evenly over its length', () => {
    const s = sunSamples([[48, 7.9, 0], [48.009, 7.9, 0]])
    expect(s).toHaveLength(51)
    expect(s[0]![0]).toBeCloseTo(48.000088, 5)
  })
})
