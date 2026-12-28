// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { dropPendingTiles } from './pendingTiles'

it('cancels only the tiles that are still loading', () => {
  const map = document.createElement('div')
  map.innerHTML = `<img class="leaflet-tile leaflet-tile-loaded" src="https://tile.test/1.png">
    <img class="leaflet-tile" src="https://tile.test/2.png"><img class="photo" src="https://tile.test/3.png">`
  dropPendingTiles(map)
  const [loaded, pending, photo] = [...map.querySelectorAll('img')].map(i => i.getAttribute('src'))
  expect(loaded).toBe('https://tile.test/1.png')
  expect(pending).toMatch(/^data:image\/gif/)
  expect(photo).toBe('https://tile.test/3.png')
  expect(() => dropPendingTiles(null)).not.toThrow()
})
