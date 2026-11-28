import { describe, expect, it } from 'vitest'
import { appSceneBoundary } from '../sceneBoundary'

/**
 * The application, not the physics library, decides that Mantine portals are debug UI.
 * See docs/adr/0001-debug-ui-is-outside-the-simulation.md.
 */
describe('application scene boundary', () => {
  it('puts everything Mantine renders in a portal outside the scene', () => {
    document.body.innerHTML = '<div data-portal="true"><button id="in-portal">Close</button></div><button id="page">Peel</button>'

    expect(appSceneBoundary.isOutside(document.getElementById('in-portal'))).toBe(true)
    expect(appSceneBoundary.isOutside(document.getElementById('page'))).toBe(false)
  })
})
