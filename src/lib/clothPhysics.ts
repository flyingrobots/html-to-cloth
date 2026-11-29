import * as THREE from 'three'

import { GravityController } from './gravityController'
import type { SimWarmStartConfig } from './simWorld'

/** Air moving past the cloth. Only felt when {@link ClothOptions.drag} is above zero. */
export type ClothWind = {
  /** Steady air velocity in the cloth's model space (metres per second). */
  velocity: THREE.Vector3
  /** Peak speed of the gusts layered on top of the steady velocity (metres per second). */
  turbulence: number
}

export type ClothOptions = {
  damping?: number
  constraintIterations?: number
  gravity?: THREE.Vector3
  gravityController?: GravityController
  /**
   * How strongly the weave resists shearing (squares becoming diamonds), from 0 to 1. Woven fabric
   * shears easily, which is what lets it drape into folds; 1 keeps the sheet rigid in its plane.
   */
  shearStiffness?: number
  /** How strongly the sheet resists folding, from 0 (limp) to 1 (card-like). */
  bendStiffness?: number
  /** Air drag rate (per second) on motion through the air along the surface normal. */
  drag?: number
  wind?: ClothWind
  /** A wall behind the cloth: particles cannot move to a smaller Z than this. */
  backPlaneZ?: number
  /** Source of uniform random numbers in [0, 1) for turbulence. Defaults to `Math.random`. */
  random?: () => number
  /** Called after particle positions and normals are written to the mesh geometry. */
  onGeometrySync?: (geometry: THREE.BufferGeometry) => void
}

export type ClothObstacle =
  | {
      kind: 'aabb'
      min: { x: number; y: number }
      max: { x: number; y: number }
      velocity?: { x: number; y: number }
    }
  | {
      kind: 'obb'
      center: { x: number; y: number }
      half: { x: number; y: number }
      angle: number
      velocity?: { x: number; y: number }
    }
  | {
      kind: 'sphere'
      center: { x: number; y: number }
      radius: number
      velocity?: { x: number; y: number }
    }

type Particle = {
  position: THREE.Vector3
  previous: THREE.Vector3
  mass: number
  pinned: boolean
}

type Constraint = {
  p1: number
  p2: number
  restLength: number
  stiffness: number
}

const DEFAULT_BEND_STIFFNESS = 0.3

/**
 * Verlet-based cloth simulation tuned for the DOM capture demo. Handles constraint relaxation,
 * damping, pinning, impulses, and exposes helpers for warm-starting via {@link GravityController}.
 */
export class ClothPhysics {
  public mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>

  private particles: Particle[] = []
  private constraints: Constraint[] = []
  private tmpVector = new THREE.Vector3()
  private accelVector = new THREE.Vector3()
  private tmpVector2 = new THREE.Vector2()
  private damping = 0.98
  private constraintIterations = 3
  private widthSegments: number
  private heightSegments: number
  private sleeping = false
  private sleepFrameCounter = 0
  private sleepVelocityThresholdSq = 1e-6
  private sleepFrameThreshold = 60
  private storedSubsteps = 1
  private gravityController: GravityController
  private gravityBuffer = new THREE.Vector3()
  private particleRadius = 0.02
  private bendStiffness = DEFAULT_BEND_STIFFNESS
  private shearStiffness = 1
  private drag = 0
  private wind: ClothWind | null = null
  private windScratch = new THREE.Vector3()
  private backPlaneZ: number | null = null
  private random: () => number = Math.random
  private onGeometrySync: ((geometry: THREE.BufferGeometry) => void) | null = null
  /** Index triples (end, middle, end) of collinear neighbours that resist bending. */
  private bendTriples: number[] = []
  /** Vertex index triples for every triangle of the sheet. */
  private triangles: number[] = []
  /** Share of each triangle's air force that one of its corners receives. */
  private triangleWeights: number[] = []
  private airAcceleration = new Float32Array(0)
  private gustWaveNumber = 1
  private elapsed = 0
  /** Particle positions at the end of the previous update, for the sleep test. */
  private sleepReference = new Float32Array(0)

  constructor(mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>, options?: ClothOptions) {
    this.mesh = mesh

    const geom = mesh.geometry
    this.widthSegments = (geom.parameters.widthSegments ?? 1) + 1
    this.heightSegments = (geom.parameters.heightSegments ?? 1) + 1

    this.gravityController = options?.gravityController ?? new GravityController(options?.gravity)

    if (options?.damping) this.damping = options.damping
    if (options?.constraintIterations) this.constraintIterations = options.constraintIterations
    if (options?.bendStiffness !== undefined) this.bendStiffness = clamp01(options.bendStiffness)
    if (options?.shearStiffness !== undefined) this.shearStiffness = clamp01(options.shearStiffness)
    if (options?.drag !== undefined) this.drag = Math.max(0, options.drag)
    if (options?.wind) this.wind = { velocity: options.wind.velocity.clone(), turbulence: options.wind.turbulence }
    if (options?.backPlaneZ !== undefined) this.backPlaneZ = options.backPlaneZ
    if (options?.random) this.random = options.random
    if (options?.onGeometrySync) this.onGeometrySync = options.onGeometrySync

    this.initializeParticles()
    this.initializeConstraints()
    this.initializeTriangles()
  }

  /** Sets the air drag rate (per second). Zero switches aerodynamics off. */
  setDrag(drag: number) {
    if (!Number.isFinite(drag)) return
    this.drag = Math.max(0, drag)
  }

  /** Replaces the wind acting on the cloth; `null` leaves still air. */
  setWind(wind: ClothWind | null) {
    this.wind = wind ? { velocity: wind.velocity.clone(), turbulence: wind.turbulence } : null
  }

  setGravity(value: THREE.Vector3) {
    this.gravityController.setBase(value)
  }

  setConstraintIterations(iterations: number) {
    if (!Number.isFinite(iterations)) return
    this.constraintIterations = Math.max(1, Math.round(iterations))
  }

  setSubsteps(substeps: number) {
    if (!Number.isFinite(substeps)) return
    this.storedSubsteps = Math.max(1, Math.round(substeps))
  }

  /** Configures the velocity/frames thresholds used to transition into the sleeping state. */
  setSleepThresholds(velocity: number, frames: number) {
    if (Number.isFinite(velocity) && velocity > 0) {
      this.sleepVelocityThresholdSq = velocity * velocity
    }
    if (Number.isFinite(frames) && frames > 0) {
      this.sleepFrameThreshold = Math.round(frames)
    }
  }

  releaseAllPins() {
    for (const particle of this.particles) {
      particle.pinned = false
    }
  }

  /** Releases every pin except the listed particle indices. */
  releasePinsExcept(keep: readonly number[]) {
    const kept = new Set(keep)
    this.particles.forEach((particle, index) => {
      if (!kept.has(index)) particle.pinned = false
    })
  }

  /** Pins or frees one particle. A freed particle starts from rest. */
  setPinned(index: number, pinned: boolean) {
    const particle = this.particles[index]
    if (!particle) return
    particle.pinned = pinned
    particle.previous.copy(particle.position)
    this.wake()
  }

  /**
   * Moves a pinned particle to a model-space position. The free fabric follows through its
   * constraints, which is how a cloth is carried: move what it hangs from. Ignored for a particle
   * that is not pinned.
   */
  movePin(index: number, x: number, y: number, z = 0) {
    const particle = this.particles[index]
    if (!particle || !particle.pinned) return
    if (particle.position.x === x && particle.position.y === y && particle.position.z === z) return
    particle.position.set(x, y, z)
    particle.previous.set(x, y, z)
    this.wake()
  }

  /**
   * Moves every free particle by an offset and keeps its velocity. This is a jolt to whatever the
   * cloth hangs from, seen from the support's frame: the pins stay put and the fabric lags behind.
   */
  displaceFree(dx: number, dy: number, dz = 0) {
    if (dx === 0 && dy === 0 && dz === 0) return
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return
    for (const particle of this.particles) {
      if (particle.pinned) continue
      particle.position.x += dx
      particle.position.y += dy
      particle.position.z += dz
      particle.previous.x += dx
      particle.previous.y += dy
      particle.previous.z += dz
    }
    this.wake()
  }

  /** How many particles are pinned. */
  getPinnedCount() {
    let count = 0
    for (const particle of this.particles) if (particle.pinned) count++
    return count
  }

  /** Indices of the two top corners, left then right. */
  getTopCornerIndices(): [number, number] {
    const row = this.topRow()
    return [this.index(0, row), this.index(this.widthSegments - 1, row)]
  }

  /** Grid row with the greatest Y. PlaneGeometry lays rows out from the top down. */
  private topRow() {
    const first = this.particles[this.index(0, 0)].position.y
    const last = this.particles[this.index(0, this.heightSegments - 1)].position.y
    return first >= last ? 0 : this.heightSegments - 1
  }

  private bottomRow() {
    return this.topRow() === 0 ? this.heightSegments - 1 : 0
  }

  getVertexPositions() {
    return this.particles.map((particle) => particle.position.clone())
  }

  isSleeping() {
    return this.sleeping
  }

  wake() {
    this.sleeping = false
    this.sleepFrameCounter = 0
  }

  wakeIfPointInside(point: THREE.Vector2) {
    if (!this.sleeping) return
    const sphere = this.getBoundingSphere()
    const dx = point.x - sphere.center.x
    const dy = point.y - sphere.center.y
    if (dx * dx + dy * dy <= sphere.radius * sphere.radius) {
      this.wake()
    }
  }

  getBoundingSphere(): { center: THREE.Vector2; radius: number } {
    if (!this.mesh.geometry.boundingSphere) {
      this.mesh.geometry.computeBoundingSphere()
    }
    const sphere = this.mesh.geometry.boundingSphere!
    return {
      center: new THREE.Vector2(sphere.center.x, sphere.center.y),
      radius: sphere.radius,
    }
  }

  /** Returns the approximate collision radius used for particle↔rigid tests. */
  getParticleRadius() {
    return this.particleRadius
  }

  /** Overrides particle collision radius used for obstacle tests. */
  setParticleRadius(radius: number) {
    if (!Number.isFinite(radius) || radius <= 0) return
    this.particleRadius = radius
  }

  /** Adjusts per-step velocity damping applied during integration. */
  setDamping(value: number) {
    if (!Number.isFinite(value)) return
    this.damping = Math.min(0.999, Math.max(0, value))
  }

  /** Clamps all particles to stay above a world-space floor (Y axis up). */
  clampToFloor(minY: number, padding = 1e-3) {
    const limit = minY + padding
    for (const p of this.particles) {
      if (p.position.y < limit) {
        p.position.y = limit
        if (p.previous.y < limit) p.previous.y = limit
      }
    }
    this.syncGeometry()
  }

  /** Translates all particles vertically (useful for post-collision corrections). */
  translateY(dy: number) {
    if (!Number.isFinite(dy) || dy === 0) return
    for (const p of this.particles) {
      p.position.y += dy
      p.previous.y += dy
    }
    this.syncGeometry()
  }

  applyPointForce(
    center: THREE.Vector2,
    velocity: THREE.Vector2,
    radius = 0.25,
    strength = 1
  ) {
    if (velocity.lengthSq() === 0) return

    this.wake()

    const radiusSq = radius * radius
    const scaledVelocity = this.tmpVector2.copy(velocity).multiplyScalar(strength)

    for (const particle of this.particles) {
      if (particle.pinned) continue

      const dx = particle.position.x - center.x
      const dy = particle.position.y - center.y
      const distanceSq = dx * dx + dy * dy
      if (distanceSq > radiusSq) continue

      const falloff = 1 - distanceSq / radiusSq
      particle.position.x += scaledVelocity.x * falloff
      particle.position.y += scaledVelocity.y * falloff
    }
  }

  /**
   * Pushes the sheet out of its plane around `point`, as a fingertip would. `depth` is the
   * displacement at the centre; it falls off to nothing at `radius`.
   */
  poke(point: THREE.Vector2, depth: number, radius = 0.25) {
    if (depth === 0 || radius <= 0) return
    this.wake()

    const radiusSq = radius * radius
    for (const particle of this.particles) {
      if (particle.pinned) continue
      const dx = particle.position.x - point.x
      const dy = particle.position.y - point.y
      const distanceSq = dx * dx + dy * dy
      if (distanceSq > radiusSq) continue
      // Move the previous position too: a dent is a displacement, not a velocity kick, so the
      // result does not depend on the step size.
      const lift = depth * (1 - distanceSq / radiusSq)
      particle.position.z += lift
      particle.previous.z += lift
    }
    this.syncGeometry()
  }

  /**
   * Poses the sheet: `pose` receives each free particle's position and may move it. Particles end
   * at rest in the new pose (no velocity), and pinned particles are left alone.
   */
  reshape(pose: (position: THREE.Vector3) => void) {
    this.wake()
    for (const particle of this.particles) {
      if (particle.pinned) continue
      pose(particle.position)
      particle.previous.copy(particle.position)
    }
    this.syncGeometry()
  }

  /**
   * Shoves the fabric along `force` around `point`. A non-zero `depth` also lifts it out of its
   * plane, so a pointer dragged across the cloth raises a ripple instead of only sliding it.
   */
  applyImpulse(point: THREE.Vector2, force: THREE.Vector2, radius = 0.25, depth = 0) {
    if (force.lengthSq() === 0 && depth === 0) return
    this.wake()

    const fx = force.x
    const fy = force.y
    const radiusSq = radius * radius

    for (const particle of this.particles) {
      if (particle.pinned) continue

      const dx = particle.position.x - point.x
      const dy = particle.position.y - point.y
      const distanceSq = dx * dx + dy * dy
      if (distanceSq > radiusSq) continue

      const falloff = 1 - distanceSq / radiusSq
      const impulseX = fx * falloff
      const impulseY = fy * falloff

      particle.position.x += impulseX
      particle.position.y += impulseY
      particle.previous.x -= impulseX
      particle.previous.y -= impulseY
      particle.position.z += depth * falloff
    }
  }

  /**
   * Resolves penetrations between cloth particles and rigid obstacles (AABB/OBB/sphere).
   * Meant to be called after integration each step when cloth↔rigid coupling is enabled.
   */
  collideWithObstacles(obstacles: ClothObstacle[], damping = 0.6) {
    if (!obstacles.length) return
    const r = this.particleRadius
    let any = false

    for (const particle of this.particles) {
      if (particle.pinned) continue

      for (const obs of obstacles) {
        if (obs.kind === 'sphere') {
          const dx = particle.position.x - obs.center.x
          const dy = particle.position.y - obs.center.y
          const distSq = dx * dx + dy * dy
          const limit = r + obs.radius
          if (distSq < limit * limit) {
            const dist = Math.sqrt(Math.max(distSq, 1e-12))
            const inv = dist > 0 ? 1 / dist : 0
            const nx = dist > 0 ? dx * inv : 0
            const ny = dist > 0 ? dy * inv : 1
            const penetration = limit - dist
            particle.position.x += nx * penetration
            particle.position.y += ny * penetration
            particle.previous.lerp(particle.position, damping)
            any = true
          }
          continue
        }

        // Treat OBBs as AABBs in their local frame; fallback to bounding sphere when angle present.
        if (obs.kind === 'obb' && Math.abs(obs.angle) > 1e-3) {
          const radius = Math.max(obs.half.x, obs.half.y)
          const dx = particle.position.x - obs.center.x
          const dy = particle.position.y - obs.center.y
          const limit = r + radius
          const distSq = dx * dx + dy * dy
          if (distSq < limit * limit) {
            const dist = Math.sqrt(Math.max(distSq, 1e-12))
            const nx = dist > 0 ? dx / dist : 0
            const ny = dist > 0 ? dy / dist : 1
            const penetration = limit - dist
            particle.position.x += nx * penetration
            particle.position.y += ny * penetration
            particle.previous.lerp(particle.position, damping)
            any = true
          }
          continue
        }

        const minX = obs.kind === 'aabb' ? obs.min.x : obs.center.x - obs.half.x
        const maxX = obs.kind === 'aabb' ? obs.max.x : obs.center.x + obs.half.x
        const minY = obs.kind === 'aabb' ? obs.min.y : obs.center.y - obs.half.y
        const maxY = obs.kind === 'aabb' ? obs.max.y : obs.center.y + obs.half.y

        const closestX = Math.max(minX, Math.min(maxX, particle.position.x))
        const closestY = Math.max(minY, Math.min(maxY, particle.position.y))
        const dx = particle.position.x - closestX
        const dy = particle.position.y - closestY
        const distSq = dx * dx + dy * dy

        if (distSq === 0) {
          // Centre is inside the box: leave through the nearest face.
          const toLeft = particle.position.x - minX
          const toRight = maxX - particle.position.x
          const toBottom = particle.position.y - minY
          const toTop = maxY - particle.position.y
          const nearest = Math.min(toLeft, toRight, toBottom, toTop)
          if (nearest === toTop) particle.position.y = maxY + r
          else if (nearest === toBottom) particle.position.y = minY - r
          else if (nearest === toLeft) particle.position.x = minX - r
          else particle.position.x = maxX + r
          particle.previous.lerp(particle.position, damping)
          any = true
        } else if (distSq < r * r) {
          const dist = Math.sqrt(distSq)
          const nx = dx / dist
          const ny = dy / dist
          const penetration = r - dist
          particle.position.x += nx * penetration
          particle.position.y += ny * penetration
          particle.previous.lerp(particle.position, damping)
          any = true
        }
      }
    }

    if (any) this.syncGeometry()
  }

  constrainWithinAABB(min: THREE.Vector2, max: THREE.Vector2, damping = 0.6) {
    let anyCollided = false

    for (const particle of this.particles) {
      if (particle.pinned) continue

      let collided = false

      if (particle.position.x < min.x) {
        particle.position.x = min.x
        collided = true
      } else if (particle.position.x > max.x) {
        particle.position.x = max.x
        collided = true
      }

      if (particle.position.y < min.y) {
        particle.position.y = min.y
        collided = true
      } else if (particle.position.y > max.y) {
        particle.position.y = max.y
        collided = true
      }

      if (collided) {
        particle.previous.lerp(particle.position, damping)
        anyCollided = true
      }
    }

    if (anyCollided) {
      this.wake()
      this.syncGeometry()
    }
  }

  pinTopEdge() {
    const row = this.topRow()
    for (let x = 0; x < this.widthSegments; x++) {
      this.particles[this.index(x, row)].pinned = true
    }
  }

  pinBottomEdge() {
    const row = this.bottomRow()
    for (let x = 0; x < this.widthSegments; x++) {
      this.particles[this.index(x, row)].pinned = true
    }
  }

  pinCorners() {
    const topRow = this.heightSegments - 1
    const rightCol = this.widthSegments - 1

    const topLeft = this.index(0, topRow)
    const topRight = this.index(rightCol, topRow)
    const bottomLeft = this.index(0, 0)
    const bottomRight = this.index(rightCol, 0)

    this.particles[topLeft].pinned = true
    this.particles[topRight].pinned = true
    this.particles[bottomLeft].pinned = true
    this.particles[bottomRight].pinned = true
  }

  /** Randomly displaces free particles: `amount` within the plane, `depth` out of it. */
  addTurbulence(amount = 0.05, depth = 0) {
    for (const particle of this.particles) {
      if (particle.pinned) continue
      particle.position.x += (this.random() - 0.5) * amount
      particle.position.y += (this.random() - 0.5) * amount
      if (depth !== 0) particle.position.z += (this.random() - 0.5) * depth
    }
    this.wake()
    this.syncGeometry()
  }

  update(deltaSeconds: number) {
    if (deltaSeconds <= 0) return
    if (this.sleeping) return

    const steps = Math.max(1, this.storedSubsteps)
    const stepSize = deltaSeconds / steps
    const gravity = this.gravityController.getCurrent(this.gravityBuffer)

    // Damping is a rate tuned at 60 Hz; scale it so substeps do not compound it.
    const damping = Math.pow(this.damping, stepSize * 60)
    const stepSq = stepSize * stepSize
    const air = this.airAcceleration

    for (let step = 0; step < steps; step++) {
      const acceleration = this.accelVector.copy(gravity).multiplyScalar(stepSq)
      const hasAir = this.drag > 0
      if (hasAir) this.accumulateAirAcceleration(stepSize)
      this.elapsed += stepSize

      for (let i = 0; i < this.particles.length; i++) {
        const particle = this.particles[i]
        if (particle.pinned) continue

        const current = particle.position
        const previous = particle.previous

        const velocityX = (current.x - previous.x) * damping
        const velocityY = (current.y - previous.y) * damping
        const velocityZ = (current.z - previous.z) * damping

        let nextX = current.x + velocityX + acceleration.x
        let nextY = current.y + velocityY + acceleration.y
        let nextZ = current.z + velocityZ + acceleration.z
        if (hasAir) {
          nextX += air[i * 3] * stepSq
          nextY += air[i * 3 + 1] * stepSq
          nextZ += air[i * 3 + 2] * stepSq
        }

        particle.previous.set(current.x, current.y, current.z)
        current.set(nextX, nextY, nextZ)
      }

      for (let i = 0; i < this.constraintIterations; i++) {
        this.satisfyAllConstraints()
        this.applyBackPlane()
      }
    }

    this.syncGeometry()
    this.updateSleepState()
  }

  /**
   * Counts the cloth as still when no particle has moved since the end of the previous update.
   * Comparing whole steps (rather than the motion inside one) means a cloth resting on an
   * obstacle, which gravity pulls down and the collision pushes back every step, can fall asleep.
   */
  private updateSleepState() {
    const reference = this.sleepReference
    let maxDeltaSq = 0
    for (let i = 0; i < this.particles.length; i++) {
      const position = this.particles[i].position
      const dx = position.x - reference[i * 3]
      const dy = position.y - reference[i * 3 + 1]
      const dz = position.z - reference[i * 3 + 2]
      const deltaSq = dx * dx + dy * dy + dz * dz
      if (deltaSq > maxDeltaSq) maxDeltaSq = deltaSq
      reference[i * 3] = position.x
      reference[i * 3 + 1] = position.y
      reference[i * 3 + 2] = position.z
    }

    if (maxDeltaSq < this.sleepVelocityThresholdSq) {
      this.sleepFrameCounter++
      if (this.sleepFrameCounter >= this.sleepFrameThreshold) {
        this.sleeping = true
      }
    } else {
      this.sleepFrameCounter = 0
    }
  }

  relaxConstraints(iterations = this.constraintIterations) {
    const count = Math.max(0, Math.round(iterations))
    if (count === 0) return

    for (let i = 0; i < count; i++) {
      this.satisfyAllConstraints()
    }

    this.syncGeometry()
  }

  warmStart(config: SimWarmStartConfig) {
    const iterations = Math.max(0, Math.round(config.constraintIterations * config.passes))
    if (iterations === 0) return
    this.wake()
    const zeroGravity = this.tmpVector.set(0, 0, 0)
    this.gravityController.runWithOverride(zeroGravity, () => {
      this.relaxConstraints(iterations)
    })
  }

  getGravity() {
    return this.gravityController.getBase(new THREE.Vector3())
  }

  isOffscreen(boundaryY: number) {
    return this.particles.every((particle) => particle.position.y < boundaryY)
  }

  private initializeParticles() {
    const positions = this.mesh.geometry.attributes.position

    for (let i = 0; i < positions.count; i++) {
      const vector = new THREE.Vector3().fromBufferAttribute(positions, i)
      this.particles.push({
        position: vector.clone(),
        previous: vector.clone(),
        mass: 1,
        pinned: false,
      })
    }
  }

  private initializeConstraints() {
    let minRest = Infinity
    for (let y = 0; y < this.heightSegments; y++) {
      for (let x = 0; x < this.widthSegments; x++) {
        const index = this.index(x, y)

        if (x < this.widthSegments - 1) {
          minRest = Math.min(minRest, this.addConstraint(index, this.index(x + 1, y)))
        }

        if (y < this.heightSegments - 1) {
          minRest = Math.min(minRest, this.addConstraint(index, this.index(x, y + 1)))
        }

        if (x < this.widthSegments - 1 && y < this.heightSegments - 1) {
          const shear = this.shearStiffness
          minRest = Math.min(minRest, this.addConstraint(index, this.index(x + 1, y + 1), shear))
          minRest = Math.min(minRest, this.addConstraint(this.index(x + 1, y), this.index(x, y + 1), shear))
        }
      }
    }

    // Bend resistance: every run of three particles along a row or column wants to be straight.
    for (let y = 0; y < this.heightSegments; y++) {
      for (let x = 0; x < this.widthSegments; x++) {
        const index = this.index(x, y)
        if (x < this.widthSegments - 2) this.bendTriples.push(index, this.index(x + 1, y), this.index(x + 2, y))
        if (y < this.heightSegments - 2) this.bendTriples.push(index, this.index(x, y + 1), this.index(x, y + 2))
      }
    }

    if (Number.isFinite(minRest) && minRest < Infinity) {
      // Use a fraction of the rest length as a per-particle collision radius.
      this.particleRadius = Math.max(1e-4, minRest * 0.6)
    }
  }

  private addConstraint(p1: number, p2: number, stiffness = 1) {
    const particle1 = this.particles[p1]
    const particle2 = this.particles[p2]

    const restLength = particle1.position.distanceTo(particle2.position)
    this.constraints.push({
      p1,
      p2,
      restLength,
      stiffness,
    })
    return restLength
  }

  private initializeTriangles() {
    let totalArea = 0
    const areas: number[] = []
    const edgeA = new THREE.Vector3()
    const edgeB = new THREE.Vector3()
    const addTriangle = (a: number, b: number, c: number) => {
      edgeA.copy(this.particles[b].position).sub(this.particles[a].position)
      edgeB.copy(this.particles[c].position).sub(this.particles[a].position)
      const area = edgeA.cross(edgeB).length() * 0.5
      this.triangles.push(a, b, c)
      areas.push(area)
      totalArea += area
    }
    for (let y = 0; y < this.heightSegments - 1; y++) {
      for (let x = 0; x < this.widthSegments - 1; x++) {
        const a = this.index(x, y)
        const b = this.index(x + 1, y)
        const c = this.index(x, y + 1)
        const d = this.index(x + 1, y + 1)
        addTriangle(a, c, b)
        addTriangle(b, c, d)
      }
    }

    // Each corner takes a third of its triangle's force, relative to the area one particle owns,
    // so an interior particle surrounded by six triangles feels the full drag rate.
    const areaPerParticle = totalArea / Math.max(1, this.particles.length)
    this.triangleWeights = areas.map((area) => (areaPerParticle > 0 ? area / (3 * areaPerParticle) : 0))
    this.airAcceleration = new Float32Array(this.particles.length * 3)
    this.sleepReference = new Float32Array(this.particles.length * 3)
    this.particles.forEach((particle, i) => particle.position.toArray(this.sleepReference, i * 3))

    const box = new THREE.Box3()
    for (const particle of this.particles) box.expandByPoint(particle.position)
    const extent = box.getSize(new THREE.Vector3()).length()
    // Roughly one and a half gust wavelengths across the sheet, whatever its size.
    this.gustWaveNumber = extent > 0 ? (Math.PI * 3) / extent : 1
  }

  /**
   * Air resistance and wind. Each triangle is pushed along its normal in proportion to how fast
   * the air moves through it, which is what lets a sheet billow, flutter and fall slowly face-on.
   */
  private accumulateAirAcceleration(stepSize: number) {
    const air = this.airAcceleration
    air.fill(0)
    // Explicit integration is only stable while one step removes at most all normal velocity.
    const rate = Math.min(this.drag, 1 / stepSize)
    const inverseStep = 1 / stepSize
    const wind = this.windScratch

    for (let t = 0; t < this.triangleWeights.length; t++) {
      const ia = this.triangles[t * 3]
      const ib = this.triangles[t * 3 + 1]
      const ic = this.triangles[t * 3 + 2]
      const a = this.particles[ia]
      const b = this.particles[ib]
      const c = this.particles[ic]

      const abx = b.position.x - a.position.x
      const aby = b.position.y - a.position.y
      const abz = b.position.z - a.position.z
      const acx = c.position.x - a.position.x
      const acy = c.position.y - a.position.y
      const acz = c.position.z - a.position.z
      let nx = aby * acz - abz * acy
      let ny = abz * acx - abx * acz
      let nz = abx * acy - aby * acx
      const length = Math.sqrt(nx * nx + ny * ny + nz * nz)
      if (length === 0) continue
      nx /= length
      ny /= length
      nz /= length

      const cx = (a.position.x + b.position.x + c.position.x) / 3
      const cy = (a.position.y + b.position.y + c.position.y) / 3
      const cz = (a.position.z + b.position.z + c.position.z) / 3
      this.sampleWind(cx, cy, cz, wind)

      const vx = (a.position.x - a.previous.x + b.position.x - b.previous.x + c.position.x - c.previous.x) * inverseStep / 3 - wind.x
      const vy = (a.position.y - a.previous.y + b.position.y - b.previous.y + c.position.y - c.previous.y) * inverseStep / 3 - wind.y
      const vz = (a.position.z - a.previous.z + b.position.z - b.previous.z + c.position.z - c.previous.z) * inverseStep / 3 - wind.z

      const through = vx * nx + vy * ny + vz * nz
      const scale = -rate * through * this.triangleWeights[t]
      const fx = nx * scale
      const fy = ny * scale
      const fz = nz * scale
      air[ia * 3] += fx
      air[ia * 3 + 1] += fy
      air[ia * 3 + 2] += fz
      air[ib * 3] += fx
      air[ib * 3 + 1] += fy
      air[ib * 3 + 2] += fz
      air[ic * 3] += fx
      air[ic * 3 + 1] += fy
      air[ic * 3 + 2] += fz
    }
  }

  /** Wind velocity at a point: the steady flow plus smooth, travelling gusts. */
  private sampleWind(x: number, y: number, z: number, target: THREE.Vector3) {
    if (!this.wind) return target.set(0, 0, 0)
    target.copy(this.wind.velocity)
    const gust = this.wind.turbulence
    if (gust === 0) return target
    const k = this.gustWaveNumber
    const t = this.elapsed
    const across = Math.sin(x * k + t * 2.1)
    const along = Math.sin(y * k * 1.3 - t * 2.9 + 1.3)
    const diagonal = Math.sin((x + y + z) * k * 0.7 + t * 1.3)
    target.x += gust * 0.35 * along * diagonal
    target.y += gust * 0.25 * across * diagonal
    target.z += gust * (0.6 * across * along + 0.4 * diagonal)
    return target
  }

  private applyBackPlane() {
    if (this.backPlaneZ === null) return
    const limit = this.backPlaneZ
    for (const particle of this.particles) {
      if (particle.position.z < limit) {
        particle.position.z = limit
        if (particle.previous.z < limit) particle.previous.z = limit
      }
    }
  }

  private satisfyAllConstraints() {
    for (const constraint of this.constraints) {
      this.satisfyConstraint(constraint)
    }
    if (this.bendStiffness > 0) this.straightenBends()
  }

  /**
   * Moves each middle particle toward the midpoint of its two neighbours (and the neighbours the
   * other way), which resists curvature without resisting in-plane motion of a straight run.
   */
  private straightenBends() {
    const k = this.bendStiffness
    const triples = this.bendTriples
    for (let i = 0; i < triples.length; i += 3) {
      const a = this.particles[triples[i]]
      const m = this.particles[triples[i + 1]]
      const b = this.particles[triples[i + 2]]
      if (a.pinned && m.pinned && b.pinned) continue
      // Offset of the middle from the chord midpoint; zero when the run is straight.
      const dx = m.position.x - (a.position.x + b.position.x) * 0.5
      const dy = m.position.y - (a.position.y + b.position.y) * 0.5
      const dz = m.position.z - (a.position.z + b.position.z) * 0.5
      // Weights 1 : 2 : 1 conserve momentum; the divisor keeps the correction exact when pinned.
      const denominator = ((a.pinned ? 0 : 0.5) + (m.pinned ? 0 : 2) + (b.pinned ? 0 : 0.5))
      const scale = k / denominator
      if (!a.pinned) {
        a.position.x += dx * scale
        a.position.y += dy * scale
        a.position.z += dz * scale
      }
      if (!b.pinned) {
        b.position.x += dx * scale
        b.position.y += dy * scale
        b.position.z += dz * scale
      }
      if (!m.pinned) {
        m.position.x -= 2 * dx * scale
        m.position.y -= 2 * dy * scale
        m.position.z -= 2 * dz * scale
      }
    }
  }

  private satisfyConstraint(constraint: Constraint) {
    const particle1 = this.particles[constraint.p1]
    const particle2 = this.particles[constraint.p2]

    const diff = this.tmpVector
      .copy(particle2.position)
      .sub(particle1.position)

    const currentLength = diff.length()
    if (currentLength === 0) return

    if (particle1.pinned && particle2.pinned) return

    // A pinned particle cannot move, so its free partner takes the whole correction.
    const share = particle1.pinned || particle2.pinned ? 1 : 0.5
    const difference = (currentLength - constraint.restLength) / currentLength
    const offset = diff.multiplyScalar(share * constraint.stiffness * difference)

    if (!particle1.pinned) {
      particle1.position.add(offset)
    }

    if (!particle2.pinned) {
      particle2.position.sub(offset)
    }
  }

  private syncGeometry() {
    const positions = this.mesh.geometry.attributes.position

    for (let i = 0; i < this.particles.length; i++) {
      const particle = this.particles[i]
      positions.setXYZ(i, particle.position.x, particle.position.y, particle.position.z)
    }

    positions.needsUpdate = true
    this.mesh.geometry.computeVertexNormals()
    this.mesh.geometry.computeBoundingSphere()
    this.onGeometrySync?.(this.mesh.geometry)
  }

  private index(x: number, y: number) {
    return y * this.widthSegments + x
  }

  /** Returns an array of pinned vertex positions (local/model space). */
  getPinnedVertexPositions() {
    const out: THREE.Vector3[] = []
    for (const p of this.particles) {
      if (p.pinned) out.push(p.position.clone())
    }
    return out
  }
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}
