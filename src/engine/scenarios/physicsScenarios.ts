import type * as THREE_NS from 'three'
import { EventBus } from '../events/bus'
import { RigidStaticSystem, type RigidBody } from '../systems/rigidStaticSystem'
import type { AABB } from '../systems/rigidStaticSystem'
import { ClothPhysics } from '../../lib/clothPhysics'

// ---- Public types ----

export type ClothScenarioId =
  | 'cloth-c1-settling'
  | 'cloth-c2-sleep-wake'
  | 'cloth-cr1-over-box'
  | 'cloth-cr2-rigid-hit'
export type RigidScenarioId = 'rigid-stack-rest' | 'rigid-drop-onto-static' | 'rigid-thin-wall-ccd'

export const clothScenarioIds: ClothScenarioId[] = [
  'cloth-c1-settling',
  'cloth-c2-sleep-wake',
  'cloth-cr1-over-box',
  'cloth-cr2-rigid-hit',
]

export const rigidScenarioIds: RigidScenarioId[] = [
  'rigid-stack-rest',
  'rigid-drop-onto-static',
  'rigid-thin-wall-ccd',
]

export type ScenarioPreset = {
  cameraZoom?: number
  overlay?: {
    drawAABBs?: boolean
    drawDomRects?: boolean
    drawSleep?: boolean
    drawPins?: boolean
    drawWake?: boolean
  }
}

/**
 * Per-scene debug defaults. Scenes leave the camera at zoom 1: world outlines are drawn through the
 * camera while DOM elements are not, so any other zoom slides the outlines off their elements.
 */
export const scenarioPresets: Partial<Record<ClothScenarioId | RigidScenarioId, ScenarioPreset>> = {
  'cloth-c1-settling': { overlay: { drawAABBs: true, drawSleep: true } },
  'cloth-c2-sleep-wake': { overlay: { drawAABBs: true, drawSleep: true, drawWake: true } },
  'cloth-cr1-over-box': { overlay: { drawAABBs: true, drawDomRects: true, drawSleep: true } },
  'cloth-cr2-rigid-hit': { overlay: { drawAABBs: true, drawDomRects: true, drawSleep: true, drawPins: true, drawWake: true } },
  'rigid-stack-rest': { overlay: { drawAABBs: true, drawDomRects: true } },
  'rigid-drop-onto-static': { overlay: { drawAABBs: true, drawDomRects: true } },
  'rigid-thin-wall-ccd': { overlay: { drawAABBs: true, drawDomRects: true } },
}

export type ClothScenarioContext = {
  three: typeof THREE_NS
  makeClothPatch: (widthVertices?: number, heightVertices?: number) => ClothPhysics
}

export type ClothScenarioResult = {
  cloth: ClothPhysics
  /** Step function used by both tests and Sandbox to advance the scenario. */
  step: (dt: number) => void
  /** Reacts to a pointer at a world-space point (scenes that respond to touch). */
  onPointer?: (point: THREE_NS.Vector2) => void
  projectile?: { center: THREE_NS.Vector2; velocity: THREE_NS.Vector2; radius: number }
}

export type RigidScenarioResult =
  | {
      system: RigidStaticSystem
      /** Convenience handle for the top body in the stack. */
      topBody: RigidBody
    }
  | {
      system: RigidStaticSystem
      /** Single dynamic body that will drop onto a static floor. */
      body: RigidBody
    }

/** Everything a rigid scene places in the world. Tests and the Sandbox build from the same data. */
export type RigidScenarioLayout = {
  /** Static boxes (floors, walls) in world metres. */
  statics: AABB[]
  bodies: RigidBody[]
  /** Continuous collision settings, for scenes with bodies fast enough to tunnel. */
  ccd?: { enabled: boolean; speedThreshold: number; epsilon: number }
}

const SCENE_FLOOR: AABB = { min: { x: -1, y: -0.1 }, max: { x: 1, y: 0 } }

const rigidLayouts: Record<RigidScenarioId, RigidScenarioLayout> = {
  'rigid-stack-rest': {
    statics: [SCENE_FLOOR],
    bodies: [
      { id: 101, center: { x: 0, y: 0.25 }, half: { x: 0.1, y: 0.1 }, angle: 0, velocity: { x: 0, y: 0 }, mass: 1, restitution: 0.1, friction: 0.8 },
      { id: 102, center: { x: 0, y: 0.55 }, half: { x: 0.1, y: 0.1 }, angle: 0, velocity: { x: 0, y: 0 }, mass: 1, restitution: 0.1, friction: 0.8 },
    ],
  },
  'rigid-drop-onto-static': {
    statics: [SCENE_FLOOR],
    bodies: [
      { id: 201, center: { x: 0, y: 0.6 }, half: { x: 0.12, y: 0.08 }, angle: 0, velocity: { x: 0, y: 0 }, mass: 1, restitution: 0.2, friction: 0.6 },
    ],
  },
  // A box fired at a wall thinner than the distance it covers in one step. It must stop at the
  // wall, bounce back a little and drop to the floor rather than tunnel through.
  'rigid-thin-wall-ccd': {
    statics: [
      { min: { x: -1.6, y: -0.3 }, max: { x: 0.6, y: -0.2 } },
      { min: { x: 0, y: -0.2 }, max: { x: 0.02, y: 1.2 } },
    ],
    bodies: [
      { id: 302, center: { x: -1.2, y: 0.6 }, half: { x: 0.1, y: 0.1 }, angle: 0, velocity: { x: 8, y: 0 }, mass: 1, restitution: 0.3, friction: 0.6, ccd: true },
    ],
    ccd: { enabled: true, speedThreshold: 0.5, epsilon: 1e-4 },
  },
}

/** Returns a fresh copy of a rigid scene's layout, safe to hand to a physics system. */
export function getRigidScenarioLayout(id: RigidScenarioId): RigidScenarioLayout {
  const layout = rigidLayouts[id]
  return {
    statics: layout.statics.map((box) => ({ min: { ...box.min }, max: { ...box.max } })),
    bodies: layout.bodies.map((body) => ({
      ...body,
      center: { ...body.center },
      half: { ...body.half },
      velocity: { ...body.velocity },
    })),
    ccd: layout.ccd ? { ...layout.ccd } : undefined,
  }
}

// ---- Cloth scenarios ----

/**
 * Woven-fabric feel for the cloth↔rigid scenes: easy to shear and fold, slowed by still air.
 * Without it the sheet stays rigid in its own plane and stands on the floor like a card.
 */
const SCENARIO_FABRIC = {
  shearStiffness: 0.08,
  bendStiffness: 0.04,
  drag: 2,
} as const

/** Deterministic uniform generator so scenario runs are reproducible. */
function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/**
 * CR1 obstacle: a box narrower than the cloth, so the middle of the sheet lands on it while both
 * sides slide past and hang. World units are metres.
 */
export const CR1_BOX = {
  center: { x: 0, y: 0 },
  half: { x: 0.22, y: 0.1 },
} as const

/** Depth of the initial wrinkle that lets a flat sheet buckle out of its plane. */
const SCENARIO_WRINKLE_DEPTH = 0.01

/** Height of the pinned top edge of a hanging sheet. */
const HANGING_TOP_Y = 1.1
/** How far the settling scene's sheet starts swung toward the viewer, in radians (about 55°). */
const SETTLING_LIFT_ANGLE = 0.96
/** Extra lift per metre across the sheet, in radians, so it does not swing as a flat board. */
const SETTLING_LIFT_TWIST = 0.5
/** Depth of the dent a gust or pointer leaves in the sleep/wake sheet, in metres. */
const GUST_DEPTH = 0.12
/** How long the sleep/wake sheet rests before a gust wakes it again. */
const GUST_AFTER_SLEEPING_SECONDS = 1.5

/** A 1 m sheet hung by its top edge, spanning x ±0.5 and y 0.1…1.1. */
function makeHangingSheet(three: typeof THREE_NS, seed: number) {
  const geometry = new three.PlaneGeometry(1, 1, 12, 12)
  geometry.translate(0, 0.6, 0)
  const mesh = new three.Mesh(geometry, new three.MeshBasicMaterial())
  const cloth = new ClothPhysics(mesh, { ...SCENARIO_FABRIC, random: seededRandom(seed) })
  cloth.pinTopEdge()
  cloth.wake()
  cloth.setGravity(new three.Vector3(0, -9.81, 0))
  cloth.setConstraintIterations(6)
  cloth.setSleepThresholds(HANGING_SLEEP.velocityThreshold, HANGING_SLEEP.frameThreshold)
  cloth.setSubsteps(2)
  cloth.setDamping(0.985)
  return cloth
}

/** Sleep thresholds for a hanging sheet: still enough that the eye sees no motion. */
export const HANGING_SLEEP = { velocityThreshold: 0.0005, frameThreshold: 60 } as const

export function createClothScenario(
  id: ClothScenarioId,
  ctx: ClothScenarioContext,
): ClothScenarioResult {
  switch (id) {
    case 'cloth-c1-settling': {
      const cloth = makeHangingSheet(ctx.three, 3)
      // Start lifted toward the viewer like a flap swung about its pinned edge, one side a little
      // higher than the other, as if a gust had just caught it. Rotating each column keeps the
      // fabric unstretched, so on release it swings back instead of snapping.
      cloth.reshape((position) => {
        const below = HANGING_TOP_Y - position.y
        const angle = SETTLING_LIFT_ANGLE + SETTLING_LIFT_TWIST * position.x
        position.y = HANGING_TOP_Y - below * Math.cos(angle)
        position.z = below * Math.sin(angle)
      })

      const step = (dt: number) => {
        cloth.update(dt)
      }

      return { cloth, step }
    }

    case 'cloth-c2-sleep-wake': {
      const cloth = makeHangingSheet(ctx.three, 4)
      const random = seededRandom(5)
      let sleptFor = 0

      const gustAt = (point: THREE_NS.Vector2) => {
        cloth.poke(point, GUST_DEPTH, 0.35)
        sleptFor = 0
      }

      const step = (dt: number) => {
        cloth.update(dt)
        if (!cloth.isSleeping()) {
          sleptFor = 0
          return
        }
        // Left alone, a gust wakes the sheet after a rest, so the cycle is visible hands-free.
        sleptFor += dt
        if (sleptFor >= GUST_AFTER_SLEEPING_SECONDS) {
          gustAt(new ctx.three.Vector2(-0.3 + 0.6 * random(), 0.25 + 0.4 * random()))
        }
      }

      // A pointer over the sleeping sheet dents it there, which wakes it.
      const onPointer = (point: THREE_NS.Vector2) => {
        if (!cloth.isSleeping()) return
        const sphere = cloth.getBoundingSphere()
        if (point.distanceTo(sphere.center) <= sphere.radius) gustAt(point)
      }

      return { cloth, step, onPointer }
    }

    case 'cloth-cr1-over-box': {
      const geom = new ctx.three.PlaneGeometry(1, 1, 12, 12)
      geom.scale(0.8, 0.8, 1)
      geom.translate(0, 0.95, 0)
      const mat = new ctx.three.MeshBasicMaterial()
      const mesh = new ctx.three.Mesh(geom, mat)
      // Limp enough that the parts overhanging the box fold down its sides.
      const cloth = new ClothPhysics(mesh, { ...SCENARIO_FABRIC, bendStiffness: 0.005, random: seededRandom(1) })
      cloth.addTurbulence(0, SCENARIO_WRINKLE_DEPTH)
      cloth.wake?.()
      cloth.setGravity(new ctx.three.Vector3(0, -7.0, 0))
      cloth.setConstraintIterations(8)
      cloth.setSleepThresholds(0.0005, 120)
      cloth.setSubsteps(2)
      cloth.setParticleRadius(0.02)
      cloth.setDamping(0.985)

      const box = CR1_BOX
      const obstacle = {
        kind: 'aabb' as const,
        min: { x: box.center.x - box.half.x, y: box.center.y - box.half.y },
        max: { x: box.center.x + box.half.x, y: box.center.y + box.half.y },
      }

      const step = (dt: number) => {
        cloth.update(dt)
        cloth.collideWithObstacles([obstacle], 0.35)
      }

      return { cloth, step }
    }

    case 'cloth-cr2-rigid-hit': {
      const geom = new ctx.three.PlaneGeometry(1, 1, 12, 12)
      geom.translate(0, 0.6, 0)
      const mat = new ctx.three.MeshBasicMaterial()
      const mesh = new ctx.three.Mesh(geom, mat)
      const cloth = new ClothPhysics(mesh, { ...SCENARIO_FABRIC, random: seededRandom(2) })
      cloth.addTurbulence(0, SCENARIO_WRINKLE_DEPTH)
      cloth.pinTopEdge()
      cloth.wake?.()
      cloth.setGravity(new ctx.three.Vector3(0, -9.81, 0))
      cloth.setConstraintIterations(6)
      cloth.setSleepThresholds(0.0035, 200)
      cloth.setSubsteps(2)
      cloth.setParticleRadius(0.018)
      cloth.setDamping(0.985)

      // Aimed at the lower half of the sheet (which spans x ±0.5, y 0.1…1.1).
      const projectile = {
        center: new ctx.three.Vector2(-0.9, 0.45),
        velocity: new ctx.three.Vector2(2.6, 0),
        radius: 0.1,
      }

      const step = (dt: number) => {
        projectile.center.addScaledVector(projectile.velocity, dt)
        cloth.update(dt)
        cloth.collideWithObstacles([
          {
            kind: 'sphere',
            center: { x: projectile.center.x, y: projectile.center.y },
            radius: projectile.radius,
          },
        ], 0.3)
      }

      return { cloth, step, projectile }
    }

    default: {
      const _exhaustive: never = id
      throw new Error(`Unknown cloth scenario id: ${_exhaustive}`)
    }
  }
}

// ---- Rigid scenarios ----

export function createRigidScenario(id: RigidScenarioId): RigidScenarioResult {
  const layout = getRigidScenarioLayout(id)
  const system = new RigidStaticSystem({
    bus: new EventBus({ capacity: 1024, mailboxCapacity: 1024 }),
    getAabbs: () => layout.statics,
    gravity: 9.81,
    enableDynamicPairs: layout.bodies.length > 1,
    sleepVelocityThreshold: 0.01,
    sleepFramesThreshold: 30,
  })
  if (layout.ccd) system.configureCcd(layout.ccd)
  for (const body of layout.bodies) system.addBody(body)

  if (id === 'rigid-stack-rest') {
    return { system, topBody: layout.bodies[layout.bodies.length - 1] }
  }
  return { system, body: layout.bodies[0] }
}
