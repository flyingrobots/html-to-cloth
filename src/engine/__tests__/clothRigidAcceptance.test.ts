import { describe, it, expect } from 'vitest'
import * as THREE from 'three'

import { CR1_BOX, createClothScenario } from '../scenarios/physicsScenarios'

/**
 * Acceptance: CR1 cloth lands on a box narrower than itself, never passes through it, drapes
 * over its sides, and comes to rest.
 *
 * Deliberate behaviour change: this scene used to assert that the cloth's bounding sphere stayed
 * above the floor, which only a sheet standing upright like a card can satisfy.
 */
describe('Cloth↔Rigid acceptance (CR1: cloth drapes over a box)', () => {
  const dt = 1 / 60
  const boxTop = CR1_BOX.center.y + CR1_BOX.half.y
  const boxLeft = CR1_BOX.center.x - CR1_BOX.half.x
  const boxRight = CR1_BOX.center.x + CR1_BOX.half.x

  const makeScene = () =>
    createClothScenario('cloth-cr1-over-box', {
      three: THREE,
      makeClothPatch: () => {
        throw new Error('CR1 builds its own cloth')
      },
    })

  it('never lets a particle inside the box', () => {
    const { cloth, step } = makeScene()

    let deepest = 0
    for (let i = 0; i < 360; i++) {
      step(dt)
      for (const p of cloth.getVertexPositions()) {
        const inside = Math.min(p.x - boxLeft, boxRight - p.x, boxTop - p.y, p.y - (CR1_BOX.center.y - CR1_BOX.half.y))
        if (inside > deepest) deepest = inside
      }
    }

    expect(deepest).toBe(0)
  })

  it('drapes: the sides hang below the top of the box while the middle rests on it', () => {
    const { cloth, step } = makeScene()

    for (let i = 0; i < 360; i++) step(dt)

    const positions = cloth.getVertexPositions()
    const overBox = positions.filter((p) => p.x > boxLeft && p.x < boxRight)
    const lowest = Math.min(...positions.map((p) => p.y))
    expect(overBox.length).toBeGreaterThan(0)
    expect(Math.min(...overBox.map((p) => p.y))).toBeGreaterThanOrEqual(boxTop)
    expect(lowest).toBeLessThan(boxTop - 0.1)
  })

  it('folds out of its plane instead of staying a flat card', () => {
    const { cloth, step } = makeScene()

    for (let i = 0; i < 360; i++) step(dt)

    const depths = cloth.getVertexPositions().map((p) => p.z)
    expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(0.05)
  })

  it('comes to rest', () => {
    const { cloth, step } = makeScene()
    for (let i = 0; i < 600; i++) step(dt)

    const heights: number[] = []
    for (let i = 0; i < 40; i++) {
      step(dt)
      heights.push(cloth.getBoundingSphere().center.y)
    }

    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(1e-3)
  })
})
