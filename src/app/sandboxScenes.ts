import * as THREE from 'three'
import { ClothPhysics } from '../lib/clothPhysics'
import { shadeClothGeometry } from '../lib/clothShading'
import {
  CR1_BOX,
  HANGING_SLEEP,
  createClothScenario,
  getRigidScenarioLayout,
  type ClothScenarioContext,
  type ClothScenarioId,
  type ClothScenarioResult,
  type RigidScenarioId,
} from '../engine/scenarios/physicsScenarios'
import type { SimBody, SimSleepConfig } from '../lib/simWorld'
import type { ClothSceneController } from '../lib/clothSceneController'
import type { EngineActions } from '../engine/debug/engineActions'

export type SandboxSceneId =
  | 'cloth-c1-settling'
  | 'cloth-c2-sleep-wake'
  | 'cloth-cr1-over-box'
  | 'cloth-cr2-rigid-hit'
  | 'rigid-stack-rest'
  | 'rigid-drop-onto-static'
  | 'rigid-thin-wall-ccd'

export type SandboxSceneDeps = {
  controller: ClothSceneController | null
  actions: EngineActions | null
}

/** Linen tone for scenario cloth; folds are shaded on top of it per vertex. */
const CLOTH_COLOR = 0xe6dcc8

class ScenarioClothBody implements SimBody {
  readonly id: string
  private cloth: ClothPhysics
  private scenario: ClothScenarioResult

  constructor(id: string, scenario: ClothScenarioResult) {
    this.id = id
    this.cloth = scenario.cloth
    this.scenario = scenario
  }

  update(dt: number) {
    this.scenario.step(dt)
    shadeClothGeometry(this.cloth.mesh.geometry)
  }

  /** Keeps the scenario's own clock running while the cloth sleeps (gust timers, projectiles). */
  sleepTick(dt: number) {
    this.scenario.step(dt)
    if (!this.cloth.isSleeping()) shadeClothGeometry(this.cloth.mesh.geometry)
  }

  isSleeping() {
    return this.cloth.isSleeping()
  }

  wake() {
    this.cloth.wake()
  }

  wakeIfPointInside(point: THREE.Vector2) {
    if (this.scenario.onPointer) {
      this.scenario.onPointer(point)
      return
    }
    this.cloth.wakeIfPointInside?.(point)
  }

  getBoundingSphere() {
    return this.cloth.getBoundingSphere()
  }

  warmStart() {
    // Scenario cloth starts in the pose its scene defines; a warm start would relax that away.
  }

  configureSleep(config: SimSleepConfig) {
    this.cloth.setSleepThresholds(config.velocityThreshold, config.frameThreshold)
  }

  setConstraintIterations(iterations: number) {
    this.cloth.setConstraintIterations(iterations)
  }

  setGlobalGravity(gravity: THREE.Vector3) {
    this.cloth.setGravity(gravity)
  }
}

const CLOTH_CONTEXT: ClothScenarioContext = {
  three: THREE,
  makeClothPatch: (widthVertices = 5, heightVertices = 5) => {
    const geometry = new THREE.PlaneGeometry(1, 1, widthVertices - 1, heightVertices - 1)
    return new ClothPhysics(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()))
  },
}

/** Sleep thresholds per cloth scene (velocity in metres per step, then steps below it). */
const CLOTH_SLEEP: Record<ClothScenarioId, SimSleepConfig> = {
  'cloth-c1-settling': HANGING_SLEEP,
  'cloth-c2-sleep-wake': HANGING_SLEEP,
  'cloth-cr1-over-box': { velocityThreshold: 0.0005, frameThreshold: 120 },
  'cloth-cr2-rigid-hit': { velocityThreshold: 0.002, frameThreshold: 140 },
}

let teardownCurrentScene: (() => void) | null = null
let activeRigidIds: number[] = []

function resetActiveScene(deps: SandboxSceneDeps) {
  if (teardownCurrentScene) {
    teardownCurrentScene()
    teardownCurrentScene = null
  }
  const sim = deps.controller?.getSimulationSystem?.()
  sim?.clear?.()
  // Every scene starts from an empty world: this also removes boxes dropped by hand, which would
  // otherwise pile up across scenes and spawn inside one another.
  deps.controller?.getPhysicsSystem?.()?.clearRigidBodies?.()
  activeRigidIds = []
  deps.controller?.clearSandboxObjects?.()
  // Reset overlays to avoid stale gizmos between scenes.
  const overlay = deps.controller?.getOverlayState?.()
  if (overlay) {
    overlay.rigidBodies = []
    overlay.pinMarkers = []
    overlay.aabbs = []
    overlay.wakeMarkers = []
    overlay.simSnapshot = undefined
  }
}

/** Builds a cloth scene from the Scenario DSL and runs it in the live simulation. */
function loadClothScene(id: ClothScenarioId, deps: SandboxSceneDeps) {
  const scenario = createClothScenario(id, CLOTH_CONTEXT)
  const { cloth, projectile } = scenario
  const controller = deps.controller

  // Drawn as a solid, double-sided sheet with shaded folds so it reads as fabric.
  const material = cloth.mesh.material as THREE.MeshBasicMaterial
  material.color.set(CLOTH_COLOR)
  material.side = THREE.DoubleSide
  material.vertexColors = true
  shadeClothGeometry(cloth.mesh.geometry)
  controller?.addSceneObject?.(cloth.mesh)

  if (id === 'cloth-cr1-over-box') {
    // The scenario collides with this box itself; registering it draws it and lets rigid bodies
    // land on it too.
    controller?.addSandboxStaticBox?.({
      min: { x: CR1_BOX.center.x - CR1_BOX.half.x, y: CR1_BOX.center.y - CR1_BOX.half.y },
      max: { x: CR1_BOX.center.x + CR1_BOX.half.x, y: CR1_BOX.center.y + CR1_BOX.half.y },
    })
  }

  const cleanups: Array<() => void> = [
    () => {
      controller?.removeSceneObject?.(cloth.mesh)
      cloth.mesh.geometry.dispose()
      material.dispose()
    },
  ]

  const sim = controller?.getSimulationSystem?.()
  if (sim) {
    const bodyId = `sandbox-${id}`
    sim.addBody(new ScenarioClothBody(bodyId, scenario), { sleep: CLOTH_SLEEP[id] })
    // Prime the snapshot so overlays render without waiting for the next tick.
    sim.fixedUpdate?.(0)
    const overlay = controller?.getOverlayState?.()
    if (overlay) overlay.simSnapshot = sim.getSnapshot()
    cleanups.push(() => sim.removeBody(bodyId))
  }

  if (projectile && controller?.addSceneObject && controller?.removeSceneObject) {
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(projectile.radius, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xff5533, wireframe: true }),
    )
    sphere.position.set(projectile.center.x, projectile.center.y, 0)
    controller.addSceneObject(sphere)
    let rafId = requestAnimationFrame(function follow() {
      sphere.position.set(projectile.center.x, projectile.center.y, 0)
      rafId = requestAnimationFrame(follow)
    })
    cleanups.push(() => {
      cancelAnimationFrame(rafId)
      controller.removeSceneObject(sphere)
      sphere.geometry.dispose()
      ;(sphere.material as THREE.Material).dispose()
    })
  }

  teardownCurrentScene = () => {
    for (const cleanup of cleanups) cleanup()
  }
  controller?.refreshOverlayDebug?.()
}

/** Places a rigid scene's floors, walls and bodies into the live physics system. */
function loadRigidScene(id: RigidScenarioId, deps: SandboxSceneDeps) {
  const controller = deps.controller
  const physics = controller?.getPhysicsSystem?.()
  if (!physics) return

  const layout = getRigidScenarioLayout(id)
  for (const box of layout.statics) controller?.addSandboxStaticBox?.(box)
  if (layout.ccd) physics.configureCcd?.(layout.ccd)
  for (const body of layout.bodies) physics.addRigidBody(body)
  activeRigidIds = layout.bodies.map((body) => body.id)

  physics.fixedUpdate?.(0)
  const overlay = controller?.getOverlayState?.()
  if (overlay) overlay.rigidBodies = physics.debugGetRigidBodies()
  teardownCurrentScene = () => {
    for (const bodyId of activeRigidIds) physics.removeRigidBody(bodyId)
    activeRigidIds = []
  }
  controller?.refreshOverlayDebug?.()
}

const CLOTH_SCENES: readonly string[] = [
  'cloth-c1-settling',
  'cloth-c2-sleep-wake',
  'cloth-cr1-over-box',
  'cloth-cr2-rigid-hit',
]

/**
 * Scene loader used by the Sandbox route. Every scene is built from the Scenario DSL, so what the
 * Sandbox shows is what the engine acceptance specs test.
 */
export function loadSandboxScene(id: SandboxSceneId, deps: SandboxSceneDeps) {
  resetActiveScene(deps)
  deps.controller?.refreshOverlayDebug?.()

  if (CLOTH_SCENES.includes(id)) {
    loadClothScene(id as ClothScenarioId, deps)
  } else {
    loadRigidScene(id as RigidScenarioId, deps)
  }
}
