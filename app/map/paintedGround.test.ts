import { featureFilter, validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { addGroundImages, GROUND_GLYPHS, GROUND_LABELS, GROUND_LAYERS, GROUND_LIGHT, GROUND_SOURCES, groundColors } from './paintedGround'

const style = (layers: unknown[]) => ({ version: 8, glyphs: GROUND_GLYPHS, sources: GROUND_SOURCES, layers }) as any
const spread = (color: string) => {
  const [r, g, b] = color.match(/[\d.]+/g)!.map(Number)
  return Math.max(r!, g!, b!) - Math.min(r!, g!, b!)
}

describe('painted ground', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('is a style MapLibre accepts, in full colour and muted', () => {
    expect(validateStyleMin(style([...GROUND_LAYERS, ...GROUND_LABELS]))).toEqual([])
    const muted = structuredClone(GROUND_LAYERS) as any[]
    for (const { layer, property, value } of groundColors(true)) muted.find(l => l.id === layer).paint[property] = value
    expect(validateStyleMin(style(muted))).toEqual([])
  })

  it('names the shading layers the sun mode has to switch off', () => {
    expect(GROUND_LAYERS.filter(l => l.type === 'hillshade').map(l => l.id)).toEqual(GROUND_LIGHT)
  })

  it('mutes the forest towards grey, and gives back the original colours', () => {
    const forest = (mute: boolean) => groundColors(mute).find(c => c.layer === 'forest')!.value as string
    expect(forest(false)).toBe('#9DB59D')
    expect(spread(forest(true))).toBeLessThan(15)
  })

  it('keeps the see-through part of a colour when muting', () => {
    const shadow = groundColors(true).find(c => c.layer === 'relief-side' && c.property === 'hillshade-shadow-color')!
    expect(shadow.value).toMatch(/,0\.5\)$/)
  })

  it('mutes colours inside elevation steps and light lists too', () => {
    const value = (layer: string, property: string) => groundColors(true).find(c => c.layer === layer && c.property === property)!.value as any[]
    expect(value('tint', 'color-relief-color')[4]).toMatch(/^rgba\(/)
    expect(spread(value('tint', 'color-relief-color')[4])).toBeLessThan(20)
    expect(value('relief-form', 'hillshade-shadow-color')).toHaveLength(3)
    expect(value('relief-form', 'hillshade-shadow-color')[0]).not.toBe('rgba(84,92,140,0.22)')
  })

  it('paints every icon and texture the layers ask for', () => {
    const ctx = new Proxy({}, { get: (_, key) => (key === 'getImageData' ? () => ({}) : () => {}), set: () => true })
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) })
    vi.stubGlobal('Path2D', class {})
    const added: string[] = []
    addGroundImages({ addImage: (id: string) => { added.push(id) } } as any)
    const used = [...GROUND_LAYERS, ...GROUND_LABELS].flatMap((l: any) => [l.layout?.['icon-image'], l.paint?.['fill-pattern']]).filter(Boolean)
    expect(added.sort()).toEqual([...new Set(used)].sort())
  })

  it('puts summit signs on summits, not on saddles and ridges', () => {
    const { filter } = featureFilter((GROUND_LABELS.find(l => l.id === 'label-peak') as any).filter, 'layers[0].filter')
    const shows = (cls: string) => filter({ zoom: 14 } as any, { type: 1, properties: { class: cls, name: 'X', rank: 1, ele: 2000 } } as any)
    expect(['peak', 'volcano', 'saddle', 'ridge', 'arete', 'cliff'].filter(shows)).toEqual(['peak', 'volcano'])
  })
})
