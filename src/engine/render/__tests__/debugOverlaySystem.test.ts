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

  it('draws the pointer gizmo as a circle of the pointer\'s actual radius', () => {
    const scene = new THREE.Scene()
    const state = new DebugOverlayState()
    const sys = new DebugOverlaySystem({ view: { camera: new THREE.OrthographicCamera(), render: vi.fn(), scene } as any, state })
    state.visible = true
    state.pointerRadius = 0.05
    state.pointer.set(1, -2)

    sys.frameUpdate?.(1 / 60)

    const gizmo = scene.children.find((child) => child.name === 'pointer-gizmo') as THREE.LineLoop
    expect(gizmo).toBeInstanceOf(THREE.LineLoop)
    expect(gizmo.position.x).toBe(1)
    expect(gizmo.position.y).toBe(-2)
    // Oracle: a unit circle scaled by the radius, so every point lies 0.05 m from the pointer.
    expect(gizmo.scale.x).toBeCloseTo(0.05, 6)
    const positions = gizmo.geometry.getAttribute('position')
    expect(Math.hypot(positions.getX(0), positions.getY(0))).toBeCloseTo(1, 6)
  })

  it('follows a change in the pointer radius', () => {
    const scene = new THREE.Scene()
    const state = new DebugOverlayState()
    const sys = new DebugOverlaySystem({ view: { camera: new THREE.OrthographicCamera(), render: vi.fn(), scene } as any, state })
    state.visible = true
    sys.frameUpdate?.(1 / 60)
    state.pointerRadius = 0.2
    sys.frameUpdate?.(1 / 60)

    const gizmo = scene.children.find((child) => child.name === 'pointer-gizmo') as THREE.LineLoop
    expect(gizmo.scale.x).toBeCloseTo(0.2, 6)
  })
})
