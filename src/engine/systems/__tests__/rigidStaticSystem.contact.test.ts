import { describe, expect, it } from 'vitest'
import { EventBus } from '../../events/bus'
import { obbVsAabb } from '../../../lib/collision/satObbAabb'
import { RigidStaticSystem, type AABB, type RigidBody } from '../rigidStaticSystem'

/**
 * Contact specs: a rigid box is pushed out of whatever it overlaps, comes to rest on top of a
 * surface, and stays there. Units are metres and seconds; gravity pulls toward -Y.
 */

const DT = 1 / 120
const FLOOR: AABB = { min: { x: -1, y: -0.1 }, max: { x: 1, y: 0 } }

const makeSystem = (aabbs: AABB[], gravity = 9.81) =>
  new RigidStaticSystem({
    bus: new EventBus({ capacity: 1024, mailboxCapacity: 1024 }),
    getAabbs: () => aabbs,
    gravity,
    enableDynamicPairs: true,
  })

const box = (id: number, x: number, y: number, overrides: Partial<RigidBody> = {}): RigidBody => ({
  id,
  center: { x, y },
  half: { x: 0.1, y: 0.1 },
  angle: 0,
  velocity: { x: 0, y: 0 },
  mass: 1,
  restitution: 0.2,
  friction: 0.6,
  ...overrides,
})

/** Runs the system and returns the vertical travel of `body` over the final second. */
const runAndMeasureJitter = (system: RigidStaticSystem, body: RigidBody, seconds: number) => {
  const steps = Math.round(seconds / DT)
  const tail: number[] = []
  for (let i = 0; i < steps; i++) {
    system.fixedUpdate(DT)
    if (i >= steps - Math.round(1 / DT)) tail.push(body.center.y)
  }
  return Math.max(...tail) - Math.min(...tail)
}

describe('SAT OBB vs AABB penetration', () => {
  it('measures depth to the nearest face when the box is fully inside', () => {
    const result = obbVsAabb(
      { center: { x: 0, y: 0.9 }, half: { x: 0.05, y: 0.05 }, rotation: 0 },
      { min: { x: -1, y: 0 }, max: { x: 1, y: 1 } },
    )

    // Oracle: the top face is nearest; leaving through it takes 0.1 (gap) + 0.05 (half height).
    expect(result.collided).toBe(true)
    expect(result.depth).toBeCloseTo(0.15, 6)
    // The normal points from the OBB into the AABB, so the way out is the opposite direction.
    expect(result.normal.x).toBeCloseTo(0, 6)
    expect(result.normal.y).toBeCloseTo(-1, 6)
  })
})

describe('RigidStaticSystem contact', () => {
  it('a dropped box comes to rest on top of the floor', () => {
    const system = makeSystem([FLOOR])
    const body = box(1, 0, 0.6)
    system.addBody(body)

    const jitter = runAndMeasureJitter(system, body, 4)

    // Oracle: resting height is the floor top (0) plus the half height (0.1).
    expect(body.center.y).toBeCloseTo(0.1, 3)
    expect(jitter).toBeLessThan(1e-4)
    expect(body.velocity.y).toBe(0)
  })

  it('a box that starts inside a static box is pushed out through the nearest face', () => {
    const system = makeSystem([{ min: { x: -1, y: -0.4 }, max: { x: 1, y: 0 } }], 0)
    const body = box(1, 0.2, -0.05)
    system.addBody(body)

    system.fixedUpdate(DT)

    // Oracle: the top face (y = 0) is nearest, so the box ends sitting on it.
    expect(body.center.y).toBeCloseTo(0.1, 6)
    expect(body.center.x).toBeCloseTo(0.2, 6)
  })

  it('a box dropped into a static box escapes and rests on top', () => {
    const system = makeSystem([{ min: { x: -1, y: -0.4 }, max: { x: 1, y: 0 } }])
    const body = box(1, 0.2, -0.1)
    system.addBody(body)

    const jitter = runAndMeasureJitter(system, body, 3)

    expect(body.center.y).toBeCloseTo(0.1, 3)
    expect(jitter).toBeLessThan(1e-4)
  })

  it('two stacked boxes rest on the floor and on each other', () => {
    const system = makeSystem([FLOOR])
    const bottom = box(1, 0, 0.25, { restitution: 0.1, friction: 0.8 })
    const top = box(2, 0, 0.55, { restitution: 0.1, friction: 0.8 })
    system.addBody(bottom)
    system.addBody(top)

    const jitter = runAndMeasureJitter(system, top, 5)

    // Oracle: bottom rests at 0.1; the top sits one full box height (0.2) above it.
    expect(bottom.center.y).toBeCloseTo(0.1, 2)
    expect(top.center.y).toBeCloseTo(0.3, 2)
    expect(top.center.y - bottom.center.y).toBeGreaterThan(0.195)
    expect(jitter).toBeLessThan(1e-4)
  })

  it('does not pull back a box that is already moving away from the surface it touches', () => {
    const system = makeSystem([FLOOR], 0)
    const body = box(1, 0, 0.09, { velocity: { x: 0, y: 1 } })
    system.addBody(body)

    system.fixedUpdate(DT)

    expect(body.velocity.y).toBe(1)
  })

  it('a massless body is an obstacle that other bodies cannot pass through', () => {
    const system = makeSystem([], 0)
    const wall = box(1, 0, 0, { half: { x: 0.05, y: 1 }, mass: 0 })
    const mover = box(2, -0.5, 0, { velocity: { x: 1, y: 0 }, restitution: 0 })
    system.addBody(wall)
    system.addBody(mover)

    for (let i = 0; i < 240; i++) system.fixedUpdate(DT)

    // Oracle: the mover stops with its right face on the wall's left face (x = -0.05).
    expect(mover.center.x).toBeCloseTo(-0.15, 3)
    expect(wall.center.x).toBe(0)
  })

  it('a body with zero gravity scale keeps its height', () => {
    const system = makeSystem([])
    const body = box(1, 0, 0.5, { gravityScale: 0, velocity: { x: 1, y: 0 } })
    system.addBody(body)

    for (let i = 0; i < 60; i++) system.fixedUpdate(DT)

    expect(body.center.y).toBe(0.5)
    expect(body.center.x).toBeCloseTo(0.5, 6)
  })

  it('a sleeping box follows its floor when the floor moves up under it', () => {
    const floor: AABB = { min: { x: -1, y: -0.1 }, max: { x: 1, y: 0 } }
    const system = makeSystem([floor])
    const body = box(1, 0, 0.3)
    system.addBody(body)
    runAndMeasureJitter(system, body, 3)
    expect(body.center.y).toBeCloseTo(0.1, 3)

    // The page scrolls: a DOM-backed floor rises by 3 cm into the resting box.
    floor.min.y += 0.03
    floor.max.y += 0.03
    runAndMeasureJitter(system, body, 2)

    // Oracle: the box sits on the new floor top (0.03) plus its half height (0.1).
    expect(body.center.y).toBeCloseTo(0.13, 3)
  })

  it('a sleeping box falls when the floor under it is removed', () => {
    const statics: AABB[] = [{ min: { x: -1, y: -0.1 }, max: { x: 1, y: 0 } }]
    const system = makeSystem(statics)
    const body = box(1, 0, 0.3)
    system.addBody(body)
    runAndMeasureJitter(system, body, 3)

    statics.length = 0
    for (let i = 0; i < 60; i++) system.fixedUpdate(DT)

    expect(body.center.y).toBeLessThan(-0.5)
  })

  it('a sleeping box falls when the box it rests on is removed', () => {
    const system = makeSystem([FLOOR])
    const bottom = box(1, 0, 0.1)
    const top = box(2, 0, 0.3)
    system.addBody(bottom)
    system.addBody(top)
    runAndMeasureJitter(system, top, 3)
    expect(top.center.y).toBeCloseTo(0.3, 2)

    system.removeBody(1)
    runAndMeasureJitter(system, top, 3)

    expect(top.center.y).toBeCloseTo(0.1, 3)
  })
})
