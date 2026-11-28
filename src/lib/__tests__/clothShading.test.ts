import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { shadeClothGeometry } from '../clothShading'

/**
 * Shading turns surface orientation into brightness so folds are visible under the unlit,
 * orthographic DOM camera. A sheet lying flat on the page must keep its captured colours exactly.
 */

const colourValues = (geometry: THREE.BufferGeometry) => Array.from(geometry.getAttribute('color').array)

const makeTiltedSheet = (angle: number) => {
  const geometry = new THREE.PlaneGeometry(1, 1, 2, 2)
  geometry.rotateX(angle)
  geometry.computeVertexNormals()
  return geometry
}

describe('shadeClothGeometry', () => {
  it('leaves a sheet facing the viewer at exactly its captured brightness', () => {
    const geometry = new THREE.PlaneGeometry(1, 1, 3, 3)

    shadeClothGeometry(geometry)

    expect(new Set(colourValues(geometry))).toEqual(new Set([1]))
  })

  it('darkens a surface tilted away from the light', () => {
    // Positive rotation about X tips the normal toward -Y, away from the upper-left key light.
    const geometry = makeTiltedSheet(Math.PI / 3)

    shadeClothGeometry(geometry)

    expect(Math.max(...colourValues(geometry))).toBeLessThan(0.9)
  })

  it('brightens a surface tilted toward the light', () => {
    const geometry = makeTiltedSheet(-Math.PI / 6)

    shadeClothGeometry(geometry)

    expect(Math.min(...colourValues(geometry))).toBeGreaterThan(1)
  })

  it('shades the reverse side of the fabric darker than the front', () => {
    const front = makeTiltedSheet(Math.PI / 6)
    const back = makeTiltedSheet(Math.PI / 6 + Math.PI)

    shadeClothGeometry(front)
    shadeClothGeometry(back)

    expect(colourValues(back)[0]).toBeLessThan(colourValues(front)[0])
  })

  it('returns to the captured brightness once the sheet is flat again', () => {
    const geometry = makeTiltedSheet(Math.PI / 3)
    shadeClothGeometry(geometry)

    geometry.rotateX(-Math.PI / 3)
    geometry.computeVertexNormals()
    shadeClothGeometry(geometry)

    for (const value of colourValues(geometry)) expect(value).toBeCloseTo(1, 5)
  })
})
