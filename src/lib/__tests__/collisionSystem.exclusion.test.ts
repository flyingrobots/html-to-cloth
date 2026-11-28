import { beforeEach, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ClothPhysics } from '../clothPhysics'
import { CollisionSystem } from '../collisionSystem'
import { WorldBody } from '../WorldBody'

/**
 * Static DOM bodies are obstacles: cloth is pushed out of them, never squeezed into them.
 * World scale: 256 px per metre, origin at the viewport centre, +Y up (see units.ts).
 */

const makeRect = (left: number, top: number, width: number, height: number): DOMRect => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
  toJSON() {
    return {}
  },
}) as DOMRect

const addStaticElement = (system: CollisionSystem, rect: DOMRect) => {
  const element = document.createElement('div')
  document.body.appendChild(element)
  element.getBoundingClientRect = () => rect
  system.addStaticBody(element)
}

/** A 0.5 m square cloth whose mesh sits at `worldCentre`; particles live in mesh-local space. */
const makeClothAt = (worldCentre: THREE.Vector3) => {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5, 4, 4), new THREE.MeshBasicMaterial())
  const worldBody = new WorldBody({ mesh, position: worldCentre })
  const cloth = new ClothPhysics(mesh)
  cloth.setGravity(new THREE.Vector3(0, 0, 0))
  return { cloth, worldBody }
}

const worldPositions = (cloth: ClothPhysics, worldBody: WorldBody) =>
  cloth.getVertexPositions().map((p) => worldBody.localToWorldPoint(p))

describe('CollisionSystem static obstacles', () => {
  let system: CollisionSystem

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 })
    document.body.innerHTML = ''
    system = new CollisionSystem()
    system.setViewportDimensions(1024, 768)
  })

  it('leaves a cloth untouched when it does not overlap any static body', () => {
    // Static body occupies world x∈[-2,-1.5], y∈[1,1.5]; the cloth sits around the origin.
    addStaticElement(system, makeRect(0, 0, 128, 128))
    const { cloth, worldBody } = makeClothAt(new THREE.Vector3(0, 0, 0))
    const before = cloth.getVertexPositions()

    system.apply(cloth, worldBody)

    expect(cloth.getVertexPositions()).toEqual(before)
  })

  it('pushes overlapping cloth particles out of a static body in world space', () => {
    // Static body occupies world x∈[-1,1], y∈[-1,-0.5]; its top face is y = -0.5.
    addStaticElement(system, makeRect(256, 512, 512, 128))
    // Cloth centred at y = -0.4 spans y∈[-0.65,-0.15], so its lower rows start inside the body.
    const { cloth, worldBody } = makeClothAt(new THREE.Vector3(0, -0.4, 0))

    system.apply(cloth, worldBody)

    const lowest = Math.min(...worldPositions(cloth, worldBody).map((p) => p.y))
    expect(lowest).toBeGreaterThanOrEqual(-0.5)
  })

  it('keeps the cloth spread out instead of squeezing it into the static body', () => {
    // Narrow static post: world x∈[-0.05,0.05], y∈[-1.5,-0.5].
    addStaticElement(system, makeRect(499.2, 512, 25.6, 256))
    const { cloth, worldBody } = makeClothAt(new THREE.Vector3(0, 0.5, 0))

    system.apply(cloth, worldBody)

    const xs = worldPositions(cloth, worldBody).map((p) => p.x)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.5, 6)
  })

  it('treats a world-space box added by a scene like any other static body, until cleared', () => {
    const system = new CollisionSystem()
    const box = { min: { x: -1, y: -0.1 }, max: { x: 1, y: 0 } }

    system.addStaticBox(box)

    expect(system.getStaticAABBs().map((b) => [b.min.toArray(), b.max.toArray()])).toEqual([
      [[-1, -0.1], [1, 0]],
    ])
    // Scene boxes are fixed in the world, so a viewport change must not move them.
    system.setViewportDimensions(640, 480)
    expect(system.getStaticAABBs()[0].max.toArray()).toEqual([1, 0])

    system.clearStaticBoxes()
    expect(system.getStaticAABBs()).toEqual([])
  })
})
