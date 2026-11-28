import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ClothPhysics, type ClothOptions } from '../clothPhysics'

/**
 * Fabric behaviour specs: a cloth is a sheet that moves and folds out of its own plane, resists
 * bending, catches air, and does not stretch away from whatever holds it.
 *
 * Geometry convention: PlaneGeometry lies in the XY plane facing +Z; row 0 is the top edge.
 */

const STEP = 1 / 60

const makeCloth = (segments: number, options?: ClothOptions, size = 1) => {
  const geometry = new THREE.PlaneGeometry(size, size, segments, segments)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  return new ClothPhysics(mesh, options)
}

/** Lays the sheet flat (normal along +Y) so gravity pushes it face-on through the air. */
const makeHorizontalCloth = (segments: number, options?: ClothOptions) => {
  const geometry = new THREE.PlaneGeometry(1, 1, segments, segments)
  geometry.rotateX(-Math.PI / 2)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  return new ClothPhysics(mesh, options)
}

const maxAbsZ = (cloth: ClothPhysics) => Math.max(...cloth.getVertexPositions().map((p) => Math.abs(p.z)))
const meanY = (cloth: ClothPhysics) => {
  const positions = cloth.getVertexPositions()
  return positions.reduce((sum, p) => sum + p.y, 0) / positions.length
}

/** Largest relative stretch across horizontally/vertically adjacent vertices. */
const maxEdgeStretch = (cloth: ClothPhysics, segments: number, size = 1) => {
  const positions = cloth.getVertexPositions()
  const columns = segments + 1
  const rest = size / segments
  let worst = 0
  for (let row = 0; row <= segments; row++) {
    for (let column = 0; column <= segments; column++) {
      const index = row * columns + column
      if (column < segments) {
        worst = Math.max(worst, positions[index].distanceTo(positions[index + 1]) / rest - 1)
      }
      if (row < segments) {
        worst = Math.max(worst, positions[index].distanceTo(positions[index + columns]) / rest - 1)
      }
    }
  }
  return worst
}

const run = (cloth: ClothPhysics, steps: number, dt = STEP) => {
  for (let i = 0; i < steps; i++) cloth.update(dt)
}

describe('ClothPhysics fabric behaviour', () => {
  it('pinTopEdge holds the highest row while the rest hangs below it', () => {
    const cloth = makeCloth(4)
    const before = cloth.getVertexPositions()
    const topY = Math.max(...before.map((p) => p.y))
    cloth.pinTopEdge()

    run(cloth, 60)

    const after = cloth.getVertexPositions()
    const heldAtTop = after.filter((p, index) => before[index].y === topY && p.y === topY)
    expect(heldAtTop).toHaveLength(5)
    expect(Math.max(...after.map((p) => p.y))).toBe(topY)
  })

  it('pinBottomEdge holds the lowest row', () => {
    const cloth = makeCloth(4)
    const before = cloth.getVertexPositions()
    const bottomY = Math.min(...before.map((p) => p.y))
    cloth.pinBottomEdge()

    run(cloth, 30)

    const after = cloth.getVertexPositions()
    const held = after.filter((p, index) => before[index].y === bottomY && p.y === bottomY)
    expect(held).toHaveLength(5)
  })

  it('reports the two top corners, left then right', () => {
    const cloth = makeCloth(4)
    const positions = cloth.getVertexPositions()

    const [left, right] = cloth.getTopCornerIndices()

    expect(positions[left].toArray()).toEqual([-0.5, 0.5, 0])
    expect(positions[right].toArray()).toEqual([0.5, 0.5, 0])
  })

  it('releasePinsExcept keeps only the named particles pinned', () => {
    const cloth = makeCloth(4)
    cloth.pinTopEdge()
    const [left] = cloth.getTopCornerIndices()

    cloth.releasePinsExcept([left])

    expect(cloth.getPinnedVertexPositions().map((p) => p.toArray())).toEqual([[-0.5, 0.5, 0]])
  })

  it('stays flat when nothing pushes it out of its plane', () => {
    const cloth = makeCloth(6)
    cloth.pinTopEdge()

    run(cloth, 120)

    // Oracle: gravity acts in-plane, so symmetry forbids any out-of-plane motion.
    expect(maxAbsZ(cloth)).toBe(0)
  })

  it('a poke pushes the sheet out of its plane around the contact point', () => {
    const cloth = makeCloth(8)
    cloth.setGravity(new THREE.Vector3(0, 0, 0))

    cloth.poke(new THREE.Vector2(0, 0), 0.05, 0.3)

    const positions = cloth.getVertexPositions()
    const centre = positions.find((p) => Math.abs(p.x) < 1e-6 && Math.abs(p.y) < 1e-6)
    const corner = positions.find((p) => p.x < -0.49 && p.y < -0.49)
    expect(centre?.z).toBeCloseTo(0.05, 6)
    expect(corner?.z).toBe(0)
  })

  it('a pointer impulse with depth lifts the fabric toward the viewer', () => {
    const cloth = makeCloth(8)
    cloth.setGravity(new THREE.Vector3(0, 0, 0))

    cloth.applyImpulse(new THREE.Vector2(0, 0), new THREE.Vector2(0.01, 0), 0.3, 0.04)

    expect(maxAbsZ(cloth)).toBeCloseTo(0.04, 6)
  })

  it('wind billows a hanging cloth out of its plane without stretching it', () => {
    const segments = 8
    const cloth = makeCloth(segments, {
      constraintIterations: 8,
      drag: 4,
      wind: { velocity: new THREE.Vector3(0, 0, 3), turbulence: 0 },
    })
    cloth.pinTopEdge()

    run(cloth, 120)

    expect(maxAbsZ(cloth)).toBeGreaterThan(0.1)
    expect(maxEdgeStretch(cloth, segments)).toBeLessThan(0.1)
  })

  it('air drag slows a sheet falling face-on toward terminal velocity', () => {
    const gravity = new THREE.Vector3(0, -9.81, 0)
    const drag = 5
    const free = makeHorizontalCloth(4, { gravity })
    const dragged = makeHorizontalCloth(4, { gravity, drag })

    run(free, 120)
    run(dragged, 119)
    const before = meanY(dragged)
    run(dragged, 1)
    const fallSpeed = (before - meanY(dragged)) / STEP

    expect(meanY(dragged)).toBeGreaterThan(meanY(free) + 1)
    // Oracle: a rigid plate under linear normal drag settles at g / c. The sheet is not rigid (its
    // edges catch less air and droop), so allow a band around that value.
    expect(fallSpeed).toBeGreaterThan(0.5 * (9.81 / drag))
    expect(fallSpeed).toBeLessThan(1.5 * (9.81 / drag))
  })

  it('air drag barely slows a sheet falling edge-on', () => {
    const gravity = new THREE.Vector3(0, -9.81, 0)
    const free = makeCloth(4, { gravity })
    const dragged = makeCloth(4, { gravity, drag: 5 })

    run(free, 60)
    run(dragged, 60)

    expect(meanY(dragged)).toBeCloseTo(meanY(free), 6)
  })

  it('a stiffer bend resistance leaves smoother folds than a limp one', () => {
    const segments = 8
    const columns = segments + 1
    /** Mean distance of each vertex from the midpoint of its left and right neighbours. */
    const roughnessAfterRelaxing = (bendStiffness: number) => {
      const cloth = makeCloth(segments, { bendStiffness })
      cloth.setGravity(new THREE.Vector3(0, 0, 0))
      cloth.poke(new THREE.Vector2(0, 0), 0.3, 0.4)
      cloth.relaxConstraints(40)
      const positions = cloth.getVertexPositions()
      const midpoint = new THREE.Vector3()
      let total = 0
      let count = 0
      for (let row = 0; row <= segments; row++) {
        for (let column = 1; column < segments; column++) {
          const index = row * columns + column
          midpoint.addVectors(positions[index - 1], positions[index + 1]).multiplyScalar(0.5)
          total += positions[index].distanceTo(midpoint)
          count++
        }
      }
      return total / count
    }

    const limp = roughnessAfterRelaxing(0)
    const stiff = roughnessAfterRelaxing(0.5)

    expect(limp).toBeGreaterThan(0.005)
    expect(stiff).toBeLessThan(limp * 0.5)
  })

  it('a low shear stiffness lets a sheet hung from one corner drape narrower than a rigid one', () => {
    const segments = 8
    const hangingWidth = (shearStiffness: number) => {
      const cloth = makeCloth(segments, { shearStiffness, constraintIterations: 6, damping: 0.9 })
      const [left] = cloth.getTopCornerIndices()
      cloth.pinTopEdge()
      cloth.releasePinsExcept([left])
      run(cloth, 600)
      const xs = cloth.getVertexPositions().map((p) => p.x)
      return Math.max(...xs) - Math.min(...xs)
    }

    const rigid = hangingWidth(1)
    const woven = hangingWidth(0.02)

    // Oracle: a rigid square hung by a corner rests on its diagonal, about 1.41 wide.
    expect(rigid).toBeGreaterThan(1.3)
    expect(woven).toBeLessThan(rigid * 0.8)
  })

  it('does not stretch away from a pinned edge while hanging', () => {
    const segments = 6
    const columns = segments + 1
    const rest = 1 / segments
    const cloth = makeCloth(segments, { constraintIterations: 2 })
    cloth.pinTopEdge()

    run(cloth, 180)

    // Stretch of the edges joining the pinned row to the first free row, which carry all the weight.
    const positions = cloth.getVertexPositions()
    let worst = 0
    for (let column = 0; column < columns; column++) {
      worst = Math.max(worst, positions[column].distanceTo(positions[column + columns]) / rest - 1)
    }
    // Oracle (change detection): 3.5% when the free particle takes the whole correction against a
    // pin, 5.6% when it wrongly takes half. The bound sits between the two.
    expect(worst).toBeLessThan(0.045)
  })

  it('falls the same distance regardless of how many substeps integrate the step', () => {
    const fall = (substeps: number) => {
      const cloth = makeCloth(2, { damping: 0.9 })
      cloth.setSubsteps(substeps)
      const start = meanY(cloth)
      run(cloth, 60)
      return start - meanY(cloth)
    }

    const single = fall(1)
    const quad = fall(4)

    // Damping is a rate per unit time, so substepping must not multiply it.
    expect(quad / single).toBeGreaterThan(0.85)
    expect(quad / single).toBeLessThan(1.15)
  })

  it('cannot pass behind the page when a back plane is set', () => {
    const cloth = makeCloth(6, {
      backPlaneZ: 0,
      drag: 4,
      wind: { velocity: new THREE.Vector3(0, 0, -4), turbulence: 0 },
    })
    cloth.pinTopEdge()

    run(cloth, 90)

    const minZ = Math.min(...cloth.getVertexPositions().map((p) => p.z))
    expect(minZ).toBeGreaterThanOrEqual(0)
  })

  it('seeded turbulence displaces the sheet in depth reproducibly', () => {
    const seeded = () => {
      let state = 12345
      return () => {
        state = (state * 1664525 + 1013904223) % 4294967296
        return state / 4294967296
      }
    }
    const a = makeCloth(4, { random: seeded() })
    const b = makeCloth(4, { random: seeded() })

    a.addTurbulence(0.02, 0.02)
    b.addTurbulence(0.02, 0.02)

    expect(maxAbsZ(a)).toBeGreaterThan(0)
    expect(a.getVertexPositions()).toEqual(b.getVertexPositions())
  })

  it('reshape poses the free particles and leaves pins where they are', () => {
    const cloth = makeCloth(4)
    cloth.pinTopEdge()

    cloth.reshape((position) => position.setZ(0.25))

    const posed = cloth.getVertexPositions()
    expect(posed.filter((p) => p.z === 0.25)).toHaveLength(20)
    expect(posed.filter((p) => p.z === 0 && p.y === 0.5)).toHaveLength(5)
  })

  it('reshape leaves the sheet at rest in its new pose', () => {
    const cloth = makeCloth(4)
    cloth.setGravity(new THREE.Vector3(0, 0, 0))

    cloth.reshape((position) => position.setZ(0.25))
    run(cloth, 10)

    // Oracle: the whole sheet moved together, so nothing is stretched; with no gravity and no
    // velocity it must stay exactly where it was put.
    expect(cloth.getVertexPositions().every((p) => p.z === 0.25)).toBe(true)
  })
})
