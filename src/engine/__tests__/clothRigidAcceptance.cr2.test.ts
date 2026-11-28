import { describe, it, expect } from 'vitest'
import * as THREE from 'three'

import { ClothPhysics } from '../../lib/clothPhysics'
import { createClothScenario } from '../scenarios/physicsScenarios'

/**
 * CR2 acceptance: a rigid ball ploughs into a cloth hanging from its top edge. The cloth is
 * shoved aside without the ball passing through any particle, then hangs still again.
 *
 * Deliberate behaviour change: the old spec bounded the overlap of the ball with the cloth's
 * bounding sphere, which only holds when the ball misses the cloth entirely.
 */
describe('Cloth↔Rigid acceptance (CR2: projectile into hanging cloth)', () => {
  const dt = 1 / 60

  const makeScene = () => {
    const scene = createClothScenario('cloth-cr2-rigid-hit', {
      three: THREE,
      makeClothPatch: () => {
        throw new Error('CR2 builds its own cloth')
      },
    })
    if (!scene.projectile) throw new Error('CR2 must provide a projectile')
    return { cloth: scene.cloth, step: scene.step, projectile: scene.projectile }
  }

  const rightmost = (cloth: ClothPhysics) => Math.max(...cloth.getVertexPositions().map((p) => p.x))

  it('the ball pushes the cloth aside', () => {
    const { cloth, step } = makeScene()
    const restingEdge = rightmost(cloth)

    let furthest = restingEdge
    for (let i = 0; i < 90; i++) {
      step(dt)
      furthest = Math.max(furthest, rightmost(cloth))
    }

    expect(furthest).toBeGreaterThan(restingEdge + 0.05)
  })

  it('the ball never overlaps a cloth particle', () => {
    const { cloth, step, projectile } = makeScene()
    const reach = projectile.radius + cloth.getParticleRadius()

    let deepest = 0
    for (let i = 0; i < 120; i++) {
      step(dt)
      for (const p of cloth.getVertexPositions()) {
        const distance = Math.hypot(p.x - projectile.center.x, p.y - projectile.center.y)
        deepest = Math.max(deepest, reach - distance)
      }
    }

    expect(deepest).toBeLessThan(1e-6)
  })

  it('wakes on impact and sleeps again once the ball has gone', () => {
    const { cloth, step } = makeScene()

    let awakeDuringImpact = false
    for (let i = 0; i < 60; i++) {
      step(dt)
      if (!cloth.isSleeping()) awakeDuringImpact = true
    }
    for (let i = 0; i < 900; i++) step(dt)

    expect(awakeDuringImpact).toBe(true)
    expect(cloth.isSleeping()).toBe(true)
  })
})
