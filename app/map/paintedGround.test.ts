import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { GROUND_GLYPHS, GROUND_LABELS, GROUND_LAYERS, GROUND_LIGHT, GROUND_SOURCES, groundColors } from './paintedGround'

const style = (layers: unknown[]) => ({ version: 8, glyphs: GROUND_GLYPHS, sources: GROUND_SOURCES, layers }) as any
const spread = (color: string) => {
  const [r, g, b] = color.match(/[\d.]+/g)!.map(Number)
  return Math.max(r!, g!, b!) - Math.min(r!, g!, b!)
}

describe('painted ground', () => {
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
})
