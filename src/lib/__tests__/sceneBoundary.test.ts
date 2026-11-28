import { beforeEach, describe, expect, it } from 'vitest'
import { isDebugUi, sceneElements } from '../debugUi'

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
    <div id="portal" data-portal="true">
      <div><textarea id="in-portal" class="rigid-static"></textarea></div>
    </div>
  `
})

const byId = (id: string) => document.getElementById(id) as HTMLElement

describe('isDebugUi', () => {
  it('is false for page content', () => {
    expect(isDebugUi(byId('page'))).toBe(false)
    expect(isDebugUi(document.body)).toBe(false)
  })

  it('is true for a marked element and everything inside it', () => {
    expect(isDebugUi(byId('panel'))).toBe(true)
    expect(isDebugUi(byId('in-panel'))).toBe(true)
  })

  it('is true for anything rendered in a portal', () => {
    expect(isDebugUi(byId('in-portal'))).toBe(true)
  })

  it('is false for things that are not elements', () => {
    expect(isDebugUi(null)).toBe(false)
    expect(isDebugUi(window)).toBe(false)
    expect(isDebugUi(document)).toBe(false)
  })
})

describe('sceneElements', () => {
  it('finds marked page elements and skips the ones inside debug UI', () => {
    expect(sceneElements(document, '.cloth-enabled').map((el) => el.id)).toEqual(['page'])
    expect(sceneElements(document, '.rigid-static').map((el) => el.id)).toEqual(['floor'])
  })
})
