import * as THREE from 'three'

export type ClothShadingOptions = {
  /** Direction toward the light, in the cloth's model space. Need not be normalised. */
  lightDirection?: THREE.Vector3
  /** How strongly orientation changes brightness. */
  contrast?: number
  /** Brightness multiplier for the reverse side of the fabric. */
  backFace?: number
  minimum?: number
  maximum?: number
}

/** Key light from the upper left, in front of the page. */
const DEFAULT_LIGHT = new THREE.Vector3(-0.35, 0.55, 0.76)

/**
 * Writes a per-vertex brightness into the geometry's `color` attribute from its normals, so folds
 * read as light and shadow under an unlit material with `vertexColors` enabled.
 *
 * A surface facing the viewer (+Z) gets exactly 1, so a flat sheet shows its texture unchanged.
 * Expects the geometry's normals to be current.
 */
export function shadeClothGeometry(geometry: THREE.BufferGeometry, options: ClothShadingOptions = {}) {
  const normals = geometry.getAttribute('normal')
  if (!normals) return

  const light = (options.lightDirection ?? DEFAULT_LIGHT).clone().normalize()
  const contrast = options.contrast ?? 1.4
  const backFace = options.backFace ?? 0.8
  const minimum = options.minimum ?? 0.35
  const maximum = options.maximum ?? 1.35

  let colours = geometry.getAttribute('color')
  if (!colours || colours.count !== normals.count) {
    colours = new THREE.BufferAttribute(new Float32Array(normals.count * 3), 3)
    geometry.setAttribute('color', colours)
  }

  for (let i = 0; i < normals.count; i++) {
    const nx = normals.getX(i)
    const ny = normals.getY(i)
    const nz = normals.getZ(i)
    const facing = nz >= 0 ? 1 : -1
    // Light the side that faces the viewer; brightness is relative to a surface flat on the page.
    const lit = facing * (nx * light.x + ny * light.y + nz * light.z)
    let shade = 1 + contrast * (lit - light.z)
    if (facing < 0) shade *= backFace
    shade = Math.min(maximum, Math.max(minimum, shade))
    colours.setXYZ(i, shade, shade, shade)
  }
  colours.needsUpdate = true
}

/** Restores every vertex to its captured brightness. */
export function clearClothShading(geometry: THREE.BufferGeometry) {
  const colours = geometry.getAttribute('color')
  if (!colours) return
  for (let i = 0; i < colours.count; i++) colours.setXYZ(i, 1, 1, 1)
  colours.needsUpdate = true
}
