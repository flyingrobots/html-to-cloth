import { describe, expect, it } from 'vitest'
import * as THREE from 'three'

import { ClothPhysics } from '../../lib/clothPhysics'
import { createClothScenario, type ClothScenarioContext } from '../scenarios/physicsScenarios'

/**
 * Acceptance specs for the two cloth-only scenes. Both hang a 1 m sheet by its top edge
 * (x ±0.5, y 0.1…1.1, top row pinned at y = 1.1) under gravity.
 */

const DT = 1 / 60

const context: ClothScenarioContext = {
  three: THREE,
  makeClothPatch: () => {
    throw new Error('the hanging-sheet scenes build their own cloth')
  },
}

const maxAbsZ = (cloth: ClothPhysics) => Math.max(...cloth.getVertexPositions().map((p) => Math.abs(p.z)))
const lowestY = (cloth: ClothPhysics) => Math.min(...cloth.getVertexPositions().map((p) => p.y))

/** Steps until the cloth sleeps; returns the simulated seconds taken, or null if it never did. */
const runUntilAsleep = (cloth: ClothPhysics, step: (dt: number) => void, maxSeconds: number) => {
  for (let i = 0; i < maxSeconds / DT; i++) {
    step(DT)
    if (cloth.isSleeping()) return (i + 1) * DT
  }
  return null
}

describe('cloth-c1-settling', () => {
  it('starts lifted toward the viewer without being stretched, hanging from its pinned top edge', () => {
    const { cloth } = createClothScenario('cloth-c1-settling', context)

    expect(maxAbsZ(cloth)).toBeGreaterThan(0.5)
    // Lifted like a flap about its top edge, so its bottom edge starts well above where it hangs.
    // Oracle: the least-lifted corner is swung 0.96 - 0.25 rad, so it sits at 1.1 - cos(0.71) ≈ 0.34
    // rather than at the hanging height of 0.1.
    expect(lowestY(cloth)).toBeCloseTo(0.34, 2)
    // Oracle: a sheet swung up as a flap keeps every vertical edge at its rest length (1/12 m).
    // Starting stretched would make the fabric snap and crumple on the first step.
    const positions = cloth.getVertexPositions()
    let worst = 0
    for (let i = 0; i < positions.length - 13; i++) {
      worst = Math.max(worst, Math.abs(positions[i].distanceTo(positions[i + 13]) * 12 - 1))
    }
    expect(worst).toBeLessThan(0.02)
    expect(cloth.getPinnedVertexPositions()).toHaveLength(13)
    for (const pin of cloth.getPinnedVertexPositions()) {
      expect(pin.y).toBeCloseTo(1.1, 6)
      expect(pin.z).toBe(0)
    }
  })

  it('swings back, settles hanging straight down and falls asleep', () => {
    const { cloth, step } = createClothScenario('cloth-c1-settling', context)

    const seconds = runUntilAsleep(cloth, step, 15)

    expect(seconds).not.toBeNull()
    // Oracle: a sheet hung by its top edge rests in the vertical plane of its pins (z = 0) with its
    // bottom edge one sheet length (1 m) below them, give or take a little stretch.
    expect(maxAbsZ(cloth)).toBeLessThan(0.02)
    expect(lowestY(cloth)).toBeGreaterThan(0.05)
    expect(lowestY(cloth)).toBeLessThan(0.12)
  })

  it('does not move at all once asleep', () => {
    const { cloth, step } = createClothScenario('cloth-c1-settling', context)
    runUntilAsleep(cloth, step, 15)
    const resting = cloth.getVertexPositions()

    for (let i = 0; i < 60; i++) step(DT)

    expect(cloth.getVertexPositions()).toEqual(resting)
  })
})

describe('cloth-c2-sleep-wake', () => {
  it('falls asleep hanging at rest', () => {
    const { cloth, step } = createClothScenario('cloth-c2-sleep-wake', context)

    expect(runUntilAsleep(cloth, step, 5)).not.toBeNull()
  })

  it('a pointer over the sleeping sheet wakes it and dents it at that point', () => {
    const { cloth, step, onPointer } = createClothScenario('cloth-c2-sleep-wake', context)
    runUntilAsleep(cloth, step, 5)
    const flat = maxAbsZ(cloth)

    onPointer?.(new THREE.Vector2(0, 0.5))

    expect(cloth.isSleeping()).toBe(false)
    expect(maxAbsZ(cloth)).toBeGreaterThan(flat + 0.05)
  })

  it('ignores a pointer outside its bounds', () => {
    const { cloth, step, onPointer } = createClothScenario('cloth-c2-sleep-wake', context)
    runUntilAsleep(cloth, step, 5)

    onPointer?.(new THREE.Vector2(3, 3))

    expect(cloth.isSleeping()).toBe(true)
  })

  it('left alone, a gust wakes it 1.5 s after it fell asleep, and it settles again', () => {
    const { cloth, step } = createClothScenario('cloth-c2-sleep-wake', context)
    runUntilAsleep(cloth, step, 5)

    let wokeAfter: number | null = null
    for (let i = 0; i < 3 / DT && wokeAfter === null; i++) {
      step(DT)
      if (!cloth.isSleeping()) wokeAfter = (i + 1) * DT
    }

    expect(wokeAfter).toBeCloseTo(1.5, 1)
    expect(maxAbsZ(cloth)).toBeGreaterThan(0.05)
    expect(runUntilAsleep(cloth, step, 10)).not.toBeNull()
  })
})
