import { describe, expect, it } from 'vitest'
import { visibleLabels, type LabelBox } from './terrainLabels'

const box = (id: string, x: number, priority: number): LabelBox => ({ id, x, y: 0, width: 100, height: 24, priority })

describe('visibleLabels', () => {
  it('shows every label that has room', () => {
    expect(visibleLabels([box('a', 0, 1), box('b', 120, 2)])).toEqual(new Set(['a', 'b']))
  })
  it('keeps the more important one of two that overlap', () => {
    expect(visibleLabels([box('a', 0, 1), box('b', 50, 2)])).toEqual(new Set(['b']))
  })
  it('lets a hidden label free its space for others', () => {
    expect(visibleLabels([box('a', 0, 3), box('b', 90, 2), box('c', 180, 1)])).toEqual(new Set(['a', 'c']))
  })
})
