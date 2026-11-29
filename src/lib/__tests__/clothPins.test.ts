import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ClothPhysics } from '../clothPhysics'

const makeCloth = (segments = 4) => {
  const geometry = new THREE.PlaneGeometry(1, 1, segments, segments)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  const cloth = new ClothPhysics(mesh, { gravity: new THREE.Vector3(0, -9.81, 0) })
  return cloth
}

const lowestY = (cloth: ClothPhysics) => Math.min(...cloth.getVertexPositions().map((p) => p.y))
const centroidX = (cloth: ClothPhysics) => {
  const positions = cloth.getVertexPositions()
  return positions.reduce((sum, p) => sum + p.x, 0) / positions.length
}

describe('ClothPhysics pins that can be moved and released one at a time', () => {
  it('pins a single particle so it holds its place while the rest falls', () => {
    const cloth = makeCloth()
    const [left, right] = cloth.getTopCornerIndices()
    cloth.setPinned(left, true)
    cloth.setPinned(right, true)
    const before = cloth.getVertexPositions()

    for (let i = 0; i < 120; i++) cloth.update(1 / 60)

    const after = cloth.getVertexPositions()
    expect(cloth.getPinnedCount()).toBe(2)
    expect(after[left].distanceTo(before[left])).toBe(0)
    expect(after[right].distanceTo(before[right])).toBe(0)
    expect(lowestY(cloth)).toBeLessThan(-0.5)
  })

  it('lets the cloth fall away once its last pin is released', () => {
    const cloth = makeCloth()
    const [left, right] = cloth.getTopCornerIndices()
    cloth.setPinned(left, true)
    cloth.setPinned(right, true)
    for (let i = 0; i < 30; i++) cloth.update(1 / 60)

    cloth.setPinned(left, false)
    cloth.setPinned(right, false)
    for (let i = 0; i < 60; i++) cloth.update(1 / 60)

    expect(cloth.getPinnedCount()).toBe(0)
    const highestY = Math.max(...cloth.getVertexPositions().map((p) => p.y))
    expect(highestY).toBeLessThan(0)
  })

  it('carries the free fabric along when its pins are moved', () => {
    const cloth = makeCloth()
    const [left, right] = cloth.getTopCornerIndices()
    cloth.setPinned(left, true)
    cloth.setPinned(right, true)
    const start = cloth.getVertexPositions()

    for (let i = 0; i < 180; i++) {
      const shift = Math.min(3, (i / 60) * 3)
      cloth.movePin(left, start[left].x + shift, start[left].y)
      cloth.movePin(right, start[right].x + shift, start[right].y)
      cloth.update(1 / 60)
    }

    expect(centroidX(cloth)).toBeGreaterThan(2.5)
    expect(centroidX(cloth)).toBeLessThan(3.5)
  })

  it('ignores a move of a particle that is not pinned', () => {
    const cloth = makeCloth()
    const before = cloth.getVertexPositions()[0].clone()
    cloth.movePin(0, 5, 5)
    expect(cloth.getVertexPositions()[0].distanceTo(before)).toBe(0)
  })

  it('wakes a sleeping cloth when a pin is moved', () => {
    const cloth = makeCloth()
    cloth.pinTopEdge()
    cloth.setGravity(new THREE.Vector3(0, 0, 0))
    for (let i = 0; i < 200; i++) cloth.update(1 / 60)
    expect(cloth.isSleeping()).toBe(true)

    const [left] = cloth.getTopCornerIndices()
    const at = cloth.getVertexPositions()[left]
    cloth.movePin(left, at.x + 0.1, at.y)

    expect(cloth.isSleeping()).toBe(false)
  })

  it('displaces only the free particles', () => {
    const cloth = makeCloth()
    cloth.setGravity(new THREE.Vector3(0, 0, 0))
    const [left, right] = cloth.getTopCornerIndices()
    cloth.setPinned(left, true)
    cloth.setPinned(right, true)
    const before = cloth.getVertexPositions()

    cloth.displaceFree(0.25, -0.5)

    const after = cloth.getVertexPositions()
    expect(after[left].distanceTo(before[left])).toBe(0)
    const free = after.findIndex((_, index) => index !== left && index !== right)
    expect(after[free].x - before[free].x).toBeCloseTo(0.25, 10)
    expect(after[free].y - before[free].y).toBeCloseTo(-0.5, 10)
  })

  it('adds no speed when it displaces the fabric', () => {
    const cloth = makeCloth()
    cloth.setGravity(new THREE.Vector3(0, 0, 0))
    cloth.displaceFree(0.25, -0.5)
    const displaced = cloth.getVertexPositions()

    cloth.update(1 / 60)

    const after = cloth.getVertexPositions()
    expect(Math.max(...after.map((p, i) => p.distanceTo(displaced[i])))).toBeLessThan(1e-9)
  })

  it('ignores a displacement that is not a finite number', () => {
    const cloth = makeCloth()
    const before = cloth.getVertexPositions()
    cloth.displaceFree(Number.NaN, 1)
    const after = cloth.getVertexPositions()
    expect(after.every((p, i) => p.distanceTo(before[i]) === 0)).toBe(true)
  })
})
