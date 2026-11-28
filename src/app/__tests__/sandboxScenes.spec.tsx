import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'

import * as physicsScenarios from '../../engine/scenarios/physicsScenarios'
import { loadSandboxScene } from '../sandboxScenes'
import { SimWorld } from '../../lib/simWorld'
import { SimulationSystem } from '../../engine/systems/simulationSystem'
import { PhysicsSystem } from '../../engine/systems/physicsSystem'
import { DebugOverlayState } from '../../engine/render/DebugOverlayState'

describe('Sandbox scene loader', () => {
  it('delegates cloth-c1-settling to the Scenario DSL with a valid context', () => {
    const spy = vi.spyOn(physicsScenarios, 'createClothScenario')

    loadSandboxScene('cloth-c1-settling', { controller: null, actions: null })

    expect(spy).toHaveBeenCalledTimes(1)
    const [id, ctx] = spy.mock.calls[0]
    expect(id).toBe('cloth-c1-settling')
    expect(typeof ctx).toBe('object')
    expect(typeof (ctx as any).makeClothPatch).toBe('function')
  })

  it('loads cloth-c1-settling into SimulationSystem and simulates to sleep', () => {
    const simWorld = new SimWorld()
    const simSystem = new SimulationSystem({ simWorld })
    const overlay = new DebugOverlayState()

    const controller = {
      getSimulationSystem: () => simSystem,
      getOverlayState: () => overlay,
      addSceneObject: (_obj: THREE.Object3D) => {},
      removeSceneObject: (_obj: THREE.Object3D) => {},
      clearSandboxObjects: () => {},
    }

    loadSandboxScene('cloth-c1-settling', { controller, actions: null })

    expect(simSystem.getSnapshot().bodies).toHaveLength(1)
    expect(simSystem.getSnapshot().bodies[0]?.sleeping).toBe(false)

    for (let i = 0; i < 15 * 60; i++) {
      simSystem.fixedUpdate(1 / 60)
    }

    const snap = simSystem.getSnapshot()
    expect(snap.bodies[0]?.sleeping).toBe(true)
    expect(overlay.simSnapshot?.bodies?.length).toBe(1)
  })

  it('draws scenario cloth as a solid shaded sheet centred on its sleep circle', () => {
    const simSystem = new SimulationSystem({ simWorld: new SimWorld() })
    const added: THREE.Mesh[] = []
    const controller = {
      getSimulationSystem: () => simSystem,
      addSceneObject: (obj: THREE.Object3D) => void added.push(obj as THREE.Mesh),
      removeSceneObject: (_obj: THREE.Object3D) => {},
      clearSandboxObjects: () => {},
    }

    loadSandboxScene('cloth-c2-sleep-wake', { controller, actions: null })

    const mesh = added[0]
    const material = mesh.material as THREE.MeshBasicMaterial
    expect(material.wireframe).toBe(false)
    expect(material.vertexColors).toBe(true)
    expect(mesh.geometry.getAttribute('color')).toBeDefined()
    // The mesh must not be offset from its particles, or the sleep circle is drawn elsewhere.
    expect(mesh.position.toArray()).toEqual([0, 0, 0])
    const circle = simSystem.getSnapshot().bodies[0]
    // Oracle: the sheet hangs flat over y 0.1…1.1, so its circle is centred at 0.6.
    expect(circle.center.y).toBeCloseTo(0.6, 1)
  })

  it('cloth-c2-sleep-wake sleeps, then wakes when the pointer moves over it', () => {
    const simWorld = new SimWorld()
    const simSystem = new SimulationSystem({ simWorld })

    const controller = {
      getSimulationSystem: () => simSystem,
      addSceneObject: (_obj: THREE.Object3D) => {},
      removeSceneObject: (_obj: THREE.Object3D) => {},
      clearSandboxObjects: () => {},
    }

    loadSandboxScene('cloth-c2-sleep-wake', { controller, actions: null })

    let steps = 0
    while (!simSystem.getSnapshot().bodies[0]?.sleeping && steps < 600) {
      simSystem.fixedUpdate(1 / 60)
      steps++
    }
    const asleepSnap = simSystem.getSnapshot()
    expect(asleepSnap.bodies[0]?.sleeping).toBe(true)

    const center = asleepSnap.bodies[0]?.center ?? { x: 0, y: 0 }
    simSystem.notifyPointer(new THREE.Vector2(center.x, center.y))
    simSystem.fixedUpdate(1 / 60)

    expect(simSystem.getSnapshot().bodies[0]?.sleeping).toBe(false)
  })

  it('cloth-c2-sleep-wake wakes by itself after resting, while the simulation keeps stepping', () => {
    const simSystem = new SimulationSystem({ simWorld: new SimWorld() })
    const controller = {
      getSimulationSystem: () => simSystem,
      addSceneObject: (_obj: THREE.Object3D) => {},
      removeSceneObject: (_obj: THREE.Object3D) => {},
      clearSandboxObjects: () => {},
    }
    loadSandboxScene('cloth-c2-sleep-wake', { controller, actions: null })
    let steps = 0
    while (!simSystem.getSnapshot().bodies[0]?.sleeping && steps < 600) {
      simSystem.fixedUpdate(1 / 60)
      steps++
    }

    // Oracle: the scene's gust arrives 1.5 s after the sheet fell asleep; allow 2 s.
    let woke = false
    for (let i = 0; i < 120 && !woke; i++) {
      simSystem.fixedUpdate(1 / 60)
      woke = simSystem.getSnapshot().bodies[0]?.sleeping === false
    }
    expect(woke).toBe(true)
  })

  const makeRigidController = () => {
    const statics: Array<{ min: { x: number; y: number }; max: { x: number; y: number } }> = []
    const physics = new PhysicsSystem({
      bus: { publish: () => {} } as any,
      getAabbs: () => statics,
      enableDynamicPairs: true,
    })
    const overlay = new DebugOverlayState()
    const controller = {
      getPhysicsSystem: () => physics,
      getOverlayState: () => overlay,
      addSandboxStaticBox: (box: (typeof statics)[number]) => void statics.push(box),
      clearSandboxObjects: () => void (statics.length = 0),
    }
    return { controller, physics, overlay, statics }
  }

  it('rigid-stack-rest: both boxes come to rest stacked on the scene floor', () => {
    const { controller, physics, overlay } = makeRigidController()

    loadSandboxScene('rigid-stack-rest', { controller, actions: null })

    expect(physics.debugGetRigidBodies().length).toBe(2)
    expect(overlay.rigidBodies.length).toBe(2)
    for (let i = 0; i < 5 * 120; i++) physics.fixedUpdate(1 / 120)
    // Oracle: floor top is y = 0 and the boxes are 0.2 tall.
    const [bottom, top] = physics.debugGetRigidBodies()
    expect(bottom.center.y).toBeCloseTo(0.1, 2)
    expect(top.center.y).toBeCloseTo(0.3, 2)
  })

  it('rigid-drop-onto-static: the box lands on the scene floor instead of falling forever', () => {
    const { controller, physics, overlay } = makeRigidController()

    loadSandboxScene('rigid-drop-onto-static', { controller, actions: null })

    expect(overlay.rigidBodies.length).toBe(1)
    for (let i = 0; i < 4 * 120; i++) physics.fixedUpdate(1 / 120)
    expect(physics.debugGetRigidBodies()[0].center.y).toBeCloseTo(0.08, 3)
  })

  it('removes a scene\'s floor and bodies when another scene is loaded', () => {
    const { controller, physics, statics } = makeRigidController()
    loadSandboxScene('rigid-stack-rest', { controller, actions: null })

    loadSandboxScene('rigid-drop-onto-static', { controller, actions: null })

    expect(statics).toHaveLength(1)
    expect(physics.debugGetRigidBodies().map((b) => b.id)).toEqual([201])
  })

  it('clears boxes dropped by hand when a scene is selected, so scenes start from an empty world', () => {
    const { controller, physics } = makeRigidController()
    // A "Drop Box" body: added straight to the physics system, unknown to the scene loader.
    physics.addRigidBody({
      id: 9001,
      center: { x: 0, y: 0.4 },
      half: { x: 0.1, y: 0.1 },
      angle: 0,
      velocity: { x: 0, y: 0 },
      mass: 1,
      restitution: 0.2,
      friction: 0.6,
    })

    loadSandboxScene('rigid-drop-onto-static', { controller, actions: null })

    expect(physics.debugGetRigidBodies().map((b) => b.id)).toEqual([201])
  })
})
