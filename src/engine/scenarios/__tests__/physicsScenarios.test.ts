import { describe, expect, it } from 'vitest'

import {
  clothScenarioIds,
  createRigidScenario,
  getRigidScenarioLayout,
  rigidScenarioIds,
  scenarioPresets,
  type RigidScenarioId,
} from '../physicsScenarios'

/**
 * Rigid scene specs. World units are metres; gravity pulls toward -Y. The cloth scenes are covered
 * by `physicsAcceptanceScenes.test.ts` and the `clothRigidAcceptance` specs.
 */

const DT = 1 / 120

/** Runs a rigid scene and returns each body's final state plus its travel over the last second. */
const settle = (id: RigidScenarioId, seconds: number) => {
  const { system } = createRigidScenario(id)
  const steps = Math.round(seconds / DT)
  const tailStart = steps - Math.round(1 / DT)
  let tail: Array<{ min: number; max: number }> = []
  let farthestRight = -Infinity
  for (let i = 0; i < steps; i++) {
    system.fixedUpdate(DT)
    const bodies = system.debugGetBodies()
    for (const body of bodies) farthestRight = Math.max(farthestRight, body.center.x + body.half.x)
    if (i === tailStart) tail = bodies.map((b) => ({ min: b.center.y, max: b.center.y }))
    if (i > tailStart) {
      bodies.forEach((b, index) => {
        tail[index].min = Math.min(tail[index].min, b.center.y)
        tail[index].max = Math.max(tail[index].max, b.center.y)
      })
    }
  }
  return {
    bodies: system.debugGetBodies(),
    jitter: Math.max(...tail.map((t) => t.max - t.min)),
    farthestRight,
  }
}

describe('Physics Scenarios DSL', () => {
  it('exposes the expected cloth and rigid scenario ids', () => {
    expect(clothScenarioIds).toContain('cloth-c1-settling')
    expect(clothScenarioIds).toContain('cloth-c2-sleep-wake')
    expect(rigidScenarioIds).toContain('rigid-stack-rest')
    expect(rigidScenarioIds).toContain('rigid-drop-onto-static')
  })

  it('leaves the camera unzoomed in every preset so world outlines stay on their DOM elements', () => {
    for (const preset of Object.values(scenarioPresets)) {
      expect(preset?.cameraZoom ?? 1).toBe(1)
    }
  })

  it('gives every rigid scene something to land on', () => {
    for (const id of rigidScenarioIds) {
      expect(getRigidScenarioLayout(id).statics.length).toBeGreaterThan(0)
    }
  })

  it('hands out independent copies of a layout', () => {
    const first = getRigidScenarioLayout('rigid-drop-onto-static')
    first.bodies[0].center.y = -99
    first.statics[0].max.y = -99

    const second = getRigidScenarioLayout('rigid-drop-onto-static')

    expect(second.bodies[0].center.y).toBe(0.6)
    expect(second.statics[0].max.y).toBe(0)
  })

  it('rigid-drop-onto-static: the box lands on the floor and stays there', () => {
    const { bodies, jitter } = settle('rigid-drop-onto-static', 4)

    // Oracle: floor top is y = 0 and the box is 0.16 tall, so its centre rests at 0.08.
    expect(bodies[0].center.y).toBeCloseTo(0.08, 3)
    expect(bodies[0].center.x).toBe(0)
    expect(jitter).toBeLessThan(1e-4)
  })

  it('rigid-stack-rest: two boxes end up stacked on the floor and stay there', () => {
    const { bodies, jitter } = settle('rigid-stack-rest', 5)

    // Oracle: both boxes are 0.2 tall, so their centres rest at 0.1 and 0.3.
    expect(bodies[0].center.y).toBeCloseTo(0.1, 2)
    expect(bodies[1].center.y).toBeCloseTo(0.3, 2)
    expect(jitter).toBeLessThan(1e-4)
  })

  it('rigid-thin-wall-ccd: the fast box never passes the wall, bounces back and rests on the floor', () => {
    const { bodies, jitter, farthestRight } = settle('rigid-thin-wall-ccd', 5)

    // Oracle: the wall's near face is x = 0; the floor top is y = -0.2 and the box is 0.2 tall.
    expect(farthestRight).toBeLessThanOrEqual(1e-3)
    expect(bodies[0].center.x).toBeLessThan(-0.3)
    expect(bodies[0].center.y).toBeCloseTo(-0.1, 3)
    expect(jitter).toBeLessThan(1e-4)
  })
})
