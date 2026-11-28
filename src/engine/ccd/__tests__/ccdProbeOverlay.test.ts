import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CcdProbeOverlaySystem } from '../CcdProbeOverlaySystem'
import type { AABB, OBB } from '../sweep'

/** The CCD demo wall belongs to the probe demo: it is drawn only while a probe exists. */

const WALL: AABB = { kind: 'aabb', min: { x: 2, y: -2 }, max: { x: 2.02, y: 2 } }
const PROBE: OBB = { kind: 'obb', center: { x: 0, y: 0 }, half: { x: 0.1, y: 0.1 }, angle: 0 }

const drawnLines = (probe: OBB | null) => {
  const scene = new THREE.Scene()
  const view = { scene, camera: new THREE.OrthographicCamera() }
  const overlay = new CcdProbeOverlaySystem({
    view: view as never,
    getProbe: () => probe,
    getObstacles: () => [WALL],
  })
  overlay.onAttach()
  overlay.frameUpdate()
  return scene.children[0].children.length
}

describe('CcdProbeOverlaySystem', () => {
  it('draws nothing while the probe demo is off', () => {
    expect(drawnLines(null)).toBe(0)
  })

  it('draws the wall and the probe while the demo is on', () => {
    expect(drawnLines(PROBE)).toBe(2)
  })
})
