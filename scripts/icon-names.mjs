import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const STYLE_CLASSES = new Set(['fa-solid', 'fa-regular', 'fa-brands'])

/** Every FontAwesome icon class the app's templates and scripts mention. */
export function usedIcons(dir) {
  const found = new Set()
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.(vue|ts)$/.test(entry.name) || /\.test\./.test(entry.name)) continue
    const src = readFileSync(join(entry.parentPath, entry.name), 'utf8')
    for (const [name] of src.matchAll(/(?<![\w-])fa-[a-z0-9-]+/g)) if (!STYLE_CLASSES.has(name)) found.add(name)
  }
  return [...found].sort()
}
