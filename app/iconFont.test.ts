import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { usedIcons } from '../scripts/icon-names.mjs'

const ROOT = join(__dirname, '..')
const css = readFileSync(join(ROOT, 'app/assets/css/icons.css'), 'utf8')

describe('icon font subset', () => {
  test('holds every icon the app uses (missing one? run `npm run icons`)', () => {
    const icons = usedIcons(join(ROOT, 'app'))
    expect(icons.length).toBeGreaterThan(50)
    expect(icons.filter(name => !css.includes(`.${name} {`))).toEqual([])
  })

  test('stays small: the full fonts cost every first visit 230 kB', () => {
    const fonts = [...css.matchAll(/url\("\.\.\/fonts\/([^"]+)"\)/g)].map(m => join(ROOT, 'app/assets/fonts', m[1]!))
    expect(fonts).toHaveLength(3)
    expect(fonts.every(existsSync)).toBe(true)
    expect(fonts.reduce((sum, f) => sum + statSync(f).size, 0)).toBeLessThan(30_000)
  })
})
