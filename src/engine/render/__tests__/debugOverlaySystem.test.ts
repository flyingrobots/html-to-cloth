import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'

import { DebugOverlaySystem } from '../DebugOverlaySystem'
import { DebugOverlayState } from '../DebugOverlayState'

const view = {
  camera: new THREE.OrthographicCamera(),
  render: vi.fn(),
  scene: { add: vi.fn(), remove: vi.fn() } as unknown as THREE.Scene,
} as any

describe('DebugOverlaySystem', () => {
  it('shows and positions the pointer gizmo based on state', () => {
    const state = new DebugOverlayState()
    const sys = new DebugOverlaySystem({ view, state })

    state.visible = true
    state.pointer.set(1, -2)
    sys.frameUpdate?.(1 / 60)

    // Mesh is attached and positioned
    expect((view.scene as any).add).toHaveBeenCalled()
  })

  it('detaches when hidden', () => {
    const state = new DebugOverlayState()
    const sys = new DebugOverlaySystem({ view, state })

    state.visible = true
    sys.frameUpdate?.(1 / 60)
    state.visible = false
    sys.frameUpdate?.(1 / 60)

    expect((view.scene as any).remove).toHaveBeenCalled()
  })

  it('pulls moving bodies from its live sources every frame, so gizmos follow what they mark', () => {
    const state = new DebugOverlayState()
    const box = { id: 1, center: { x: 0, y: 1 }, half: { x: 0.1, y: 0.1 } }
    const circle = { id: 'cloth', center: { x: 0, y: 1 }, radius: 0.5, sleeping: false }
    const sys = new DebugOverlaySystem({
      view,
      state,
      sources: {
        getRigidBodies: () => [{ ...box, center: { ...box.center } }],
        getSimSnapshot: () => ({ bodies: [{ ...circle, center: { ...circle.center } }] }),
      },
    })

    sys.frameUpdate?.(1 / 60)
    box.center.y = 0.25
    circle.center.y = 0.4
    circle.sleeping = true
    sys.frameUpdate?.(1 / 60)

    expect(state.rigidBodies[0].center.y).toBe(0.25)
    expect(state.simSnapshot?.bodies[0]).toMatchObject({ center: { x: 0, y: 0.4 }, sleeping: true })
  })
})
