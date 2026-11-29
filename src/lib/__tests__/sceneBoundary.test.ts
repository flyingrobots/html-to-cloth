import { beforeEach, describe, expect, it } from 'vitest'
import { createSceneBoundary } from '../sceneBoundary'

/** See docs/adr/0001-debug-ui-is-outside-the-simulation.md. */

beforeEach(() => {
  document.body.innerHTML = `
    <main>
      <button id="page" class="cloth-enabled">Peel</button>
      <textarea id="floor" class="rigid-static"></textarea>
    </main>
    <div id="panel" data-physics-ignore>
      <button id="in-panel" class="cloth-enabled">Pause</button>
    </div>
    <div id="overlay" class="app-overlay">
      <div><textarea id="in-overlay" class="rigid-static"></textarea></div>
    </div>
  `
})

const byId = (id: string) => document.getElementById(id) as HTMLElement

describe('default scene boundary', () => {
  const boundary = createSceneBoundary()

  it('keeps page content inside the scene', () => {
    expect(boundary.isOutside(byId('page'))).toBe(false)
    expect(boundary.isOutside(document.body)).toBe(false)
  })

  it('puts a marked element, and everything inside it, outside the scene', () => {
    expect(boundary.isOutside(byId('panel'))).toBe(true)
    expect(boundary.isOutside(byId('in-panel'))).toBe(true)
  })

  it('knows nothing about any UI library: only its own marker counts', () => {
    // A Mantine portal, as an example of something only the application can know about.
    const portal = document.createElement('div')
    portal.setAttribute('data-portal', 'true')
    document.body.appendChild(portal)

    expect(boundary.isOutside(portal)).toBe(false)
    expect(boundary.isOutside(byId('in-overlay'))).toBe(false)
  })

  it('treats things that are not elements as inside', () => {
    expect(boundary.isOutside(null)).toBe(false)
    expect(boundary.isOutside(window)).toBe(false)
    expect(boundary.isOutside(document)).toBe(false)
  })

  it('lists matching elements that are inside the scene', () => {
    expect(boundary.elements(document, '.cloth-enabled').map((el) => el.id)).toEqual(['page'])
    expect(boundary.elements(document, '.rigid-static').map((el) => el.id)).toEqual(['floor', 'in-overlay'])
  })
})

describe('scene boundary with selectors supplied by the application', () => {
  const boundary = createSceneBoundary({ ignore: ['.app-overlay'] })

  it('puts what the application names outside the scene, as well as marked elements', () => {
    expect(boundary.isOutside(byId('in-overlay'))).toBe(true)
    expect(boundary.isOutside(byId('in-panel'))).toBe(true)
    expect(boundary.isOutside(byId('page'))).toBe(false)
    expect(boundary.elements(document, '.rigid-static').map((el) => el.id)).toEqual(['floor'])
  })
})
