import type { EngineSystem } from '../types'
import type { EventBus } from '../events/bus'
import { publishCollisionV2, publishImpulse, publishWake, publishSleep, publishPick } from '../events/typed'
import { advanceWithCCD } from '../ccd/engineStepper'
import { pickBodyAtPoint } from '../physics/picking'
import type { OBB as CcdObb, AABB as CcdAabb } from '../ccd/sweep'
type CcdShape = CcdObb | CcdAabb
type CcdObstacle = { id?: number; shape: CcdShape; velocity: { x: number; y: number } }
type CcdSweepResult =
  | (ReturnType<typeof advanceWithCCD> & {
      obstacleVelocity: { x: number; y: number }
      /** Id of the body that was hit; undefined for a static box. */
      obstacleId?: number
    })
  | null
import { obbVsAabb, type OBB as SatObb } from '../../lib/collision/satObbAabb'

export type AABB = { min: { x: number; y: number }; max: { x: number; y: number } }

export type RigidBody = {
  id: number
  center: { x: number; y: number }
  half: { x: number; y: number }
  angle: number
  velocity: { x: number; y: number }
  mass?: number
  angularVelocity?: number
  restitution: number
  friction: number
  /** Optional override: force CCD on (true) or off (false) regardless of speed threshold. */
  ccd?: boolean
  /** Multiplier on world gravity for this body (default 1; 0 makes it float). */
  gravityScale?: number
}

/** Passes over all contacts per step; each pass halves the error left in a resting stack. */
const CONTACT_ITERATIONS = 8
/** Impacts slower than this (m/s) do not bounce, so resting contacts settle instead of buzzing. */
const RESTING_SPEED = 0.5
/** A sleeping body is treated as immovable unless something hits it faster than this (m/s). */
const WAKE_SPEED = 0.1

export class RigidStaticSystem implements EngineSystem {
  id?: string
  priority?: number
  allowWhilePaused = false

  private readonly getAabbs: () => AABB[]
  private readonly bus: EventBus
  private readonly bodies: RigidBody[] = []
  private gravity = 9.81
  private readonly enableDynamicPairs: boolean
  private readonly sleepVelocityThresholdSq: number
  private readonly sleepFramesThreshold: number
  private readonly sleepState = new WeakMap<RigidBody, { framesBelow: number; sleeping: boolean }>()
  /** Static box coordinates seen on the previous step, flattened. */
  private lastStatics: number[] = []
  private ccdEnabled = false
  private ccdSpeedThreshold = Infinity
  private ccdEpsilon = 1e-4

  constructor(opts: {
    getAabbs: () => AABB[]
    bus: EventBus
    gravity?: number
    enableDynamicPairs?: boolean
    sleepVelocityThreshold?: number
    sleepFramesThreshold?: number
  }) {
    this.getAabbs = opts.getAabbs
    this.bus = opts.bus
    if (typeof opts.gravity === 'number') this.gravity = opts.gravity
    this.enableDynamicPairs = Boolean(opts.enableDynamicPairs)
    const v = typeof opts.sleepVelocityThreshold === 'number' ? Math.max(0, opts.sleepVelocityThreshold) : 0.01
    this.sleepVelocityThresholdSq = v * v
    this.sleepFramesThreshold = Math.max(1, Math.round(opts.sleepFramesThreshold ?? 60))
    this.id = 'rigid-static'
    this.priority = 96
  }

  addBody(b: RigidBody) { this.bodies.push(b) }
  removeBody(id: number) {
    const i = this.bodies.findIndex((b) => b.id === id)
    if (i === -1) return
    this.bodies.splice(i, 1)
    // Something may have been resting on it.
    this.wakeAll()
  }

  /** Removes every body (a scene change starts from an empty world). */
  clearBodies() {
    this.bodies.length = 0
  }

  /**
   * A sleeping body is skipped by integration and contact, so it cannot notice that what it rests
   * on moved or vanished. Wake everything whenever the static boxes differ from the last step
   * (a DOM-backed box moves when the page scrolls or resizes; scene boxes come and go).
   */
  private wakeIfStaticsChanged(aabbs: AABB[]) {
    const previous = this.lastStatics
    let changed = previous.length !== aabbs.length * 4
    for (let i = 0; i < aabbs.length && !changed; i++) {
      const box = aabbs[i]
      changed =
        previous[i * 4] !== box.min.x ||
        previous[i * 4 + 1] !== box.min.y ||
        previous[i * 4 + 2] !== box.max.x ||
        previous[i * 4 + 3] !== box.max.y
    }
    if (!changed) return
    this.lastStatics = aabbs.flatMap((box) => [box.min.x, box.min.y, box.max.x, box.max.y])
    this.wakeAll()
  }

  private wakeAll() {
    for (const body of this.bodies) {
      if (!this.isSleeping(body)) continue
      this.markAwake(body)
      publishWake(this.bus, 'fixedEnd', { entityId: body.id >>> 0 })
    }
  }

  getBodyCenter(id: number) {
    const body = this.bodies.find((b) => b.id === id)
    if (!body) return null
    return { x: body.center.x, y: body.center.y }
  }

  configureCcd(opts: { speedThreshold?: number; epsilon?: number; enabled?: boolean }) {
    if (typeof opts.speedThreshold === 'number') {
      this.ccdSpeedThreshold = Math.max(0, opts.speedThreshold)
    }
    if (typeof opts.epsilon === 'number') {
      this.ccdEpsilon = Math.max(1e-6, opts.epsilon)
    }
    if (typeof opts.enabled === 'boolean') {
      this.ccdEnabled = opts.enabled
    } else {
      this.ccdEnabled = true
    }
  }

  /** Debug helper: returns a snapshot of all rigid bodies (id, center, half). */
  debugGetBodies() {
    return this.bodies.map((b) => ({
      id: b.id,
      center: { x: b.center.x, y: b.center.y },
      half: { x: b.half.x, y: b.half.y },
      angle: b.angle,
      velocity: { x: b.velocity.x, y: b.velocity.y },
      mass: b.mass ?? 1,
    }))
  }

  fixedUpdate(dt: number) {
    const aabbs = this.getAabbs()
    this.wakeIfStaticsChanged(aabbs)
    const ccdObstacles: CcdObstacle[] = []
    if (this.ccdEnabled) {
      for (const box of aabbs) {
        ccdObstacles.push({
          id: undefined,
          shape: {
            kind: 'aabb' as const,
            min: { x: box.min.x, y: box.min.y },
            max: { x: box.max.x, y: box.max.y },
          },
          velocity: { x: 0, y: 0 },
        })
      }
      for (const other of this.bodies) {
        ccdObstacles.push({
          id: other.id,
          shape: {
            kind: 'obb' as const,
            center: { x: other.center.x, y: other.center.y },
            half: { x: other.half.x, y: other.half.y },
            angle: other.angle,
          },
          velocity: { x: other.velocity.x, y: other.velocity.y },
        })
      }
    }

    for (const b of this.bodies) {
      const isStatic = this.isStaticObstacle(b)
      let state = this.sleepState.get(b)
      if (!state) {
        state = { framesBelow: 0, sleeping: false }
        this.sleepState.set(b, state)
      }

      // Static obstacles (mass <= 0) are treated as CCD obstacles only; they do not integrate.
      if (isStatic) continue

      // If body is already asleep, skip integration and collisions.
      if (state.sleeping) {
        continue
      }

      // Simple velocity-based sleep heuristic.
      const speedSq = b.velocity.x * b.velocity.x + b.velocity.y * b.velocity.y
      if (speedSq < this.sleepVelocityThresholdSq) {
        state.framesBelow += 1
        if (state.framesBelow >= this.sleepFramesThreshold) {
          state.sleeping = true
          b.velocity.x = 0
          b.velocity.y = 0
          publishSleep(this.bus, 'fixedEnd', { entityId: b.id >>> 0 })
          continue
        }
      } else {
        state.framesBelow = 0
      }

      // Integrate velocity (gravity in -Y canonical) and position
      b.velocity.y -= this.gravity * (b.gravityScale ?? 1) * dt
      const speedSqAfter = b.velocity.x * b.velocity.x + b.velocity.y * b.velocity.y

      if (this.shouldUseCcd(b, speedSqAfter) && ccdObstacles.length > 0) {
        const sweep = this.advanceBodyWithCcd(b, dt, ccdObstacles)
        if (sweep?.collided) {
          this.applyCcdVelocityResponse(b, sweep.normal, sweep.obstacleVelocity)
          const point = (sweep as { point?: { x: number; y: number } }).point
          publishCollisionV2(this.bus, 'fixedEnd', {
            entityAId: b.id >>> 0,
            entityBId: (sweep.obstacleId ?? 0) >>> 0,
            normal: sweep.normal,
            contact: point ?? {
              x: b.center.x - sweep.normal.x * b.half.x,
              y: b.center.y - sweep.normal.y * b.half.y,
            },
            depth: this.ccdEpsilon,
          })
        }
      } else {
        b.center.x += b.velocity.x * dt
        b.center.y += b.velocity.y * dt
      }
    }

    // Massless bodies never move, so everything else collides with them as with static boxes.
    const obstacles = aabbs.slice()
    for (const b of this.bodies) {
      if (this.isStaticObstacle(b)) obstacles.push(this.boundsOf(b))
    }

    for (let iteration = 0; iteration < CONTACT_ITERATIONS; iteration++) {
      const publish = iteration === 0
      this.resolveStaticContacts(obstacles, publish)
      if (this.enableDynamicPairs && this.bodies.length > 1) {
        this.resolveDynamicPairs(publish)
      }
    }
    // Finish on the static pass so pair corrections never leave a body inside a static box.
    this.resolveStaticContacts(obstacles, false)
  }

  private isSleeping(body: RigidBody) {
    return this.sleepState.get(body)?.sleeping === true
  }

  /** Axis-aligned bounds of a body, covering its rotated corners. */
  private boundsOf(body: RigidBody): AABB {
    const c = Math.abs(Math.cos(body.angle))
    const s = Math.abs(Math.sin(body.angle))
    const ex = c * body.half.x + s * body.half.y
    const ey = s * body.half.x + c * body.half.y
    return {
      min: { x: body.center.x - ex, y: body.center.y - ey },
      max: { x: body.center.x + ex, y: body.center.y + ey },
    }
  }

  /** Pushes every awake dynamic body out of the static boxes and cancels its velocity into them. */
  private resolveStaticContacts(obstacles: AABB[], publish: boolean) {
    for (const b of this.bodies) {
      if (this.isStaticObstacle(b) || this.isSleeping(b)) continue
      const obb: SatObb = { center: b.center, half: b.half, rotation: b.angle }
      for (const box of obstacles) {
        const res = obbVsAabb(obb, box)
        if (!res.collided) continue
        // SAT reports the normal pointing into the box; the body leaves the opposite way.
        const out = { x: -res.normal.x, y: -res.normal.y }
        b.center.x += out.x * res.depth
        b.center.y += out.y * res.depth
        const vn = b.velocity.x * out.x + b.velocity.y * out.y
        if (vn < 0) {
          const e = -vn < RESTING_SPEED ? 0 : Math.max(0, Math.min(1, b.restitution))
          const jn = -(1 + e) * vn
          b.velocity.x += jn * out.x
          b.velocity.y += jn * out.y
          // Coulomb friction along the surface, limited by the normal impulse.
          const t = { x: -out.y, y: out.x }
          const vt = b.velocity.x * t.x + b.velocity.y * t.y
          const mu = Math.max(0, Math.min(1, b.friction))
          const jt = Math.max(-mu * jn, Math.min(mu * jn, -vt))
          b.velocity.x += jt * t.x
          b.velocity.y += jt * t.y
        }
        if (publish) {
          publishCollisionV2(this.bus, 'fixedEnd', {
            entityAId: b.id >>> 0,
            entityBId: 0,
            normal: out,
            contact: { x: b.center.x - out.x * b.half.x, y: b.center.y - out.y * b.half.y },
            depth: res.depth,
          })
        }
      }
    }
  }

  private resolveDynamicPairs(publish: boolean) {
    const bodies = this.bodies
    const n = bodies.length
    for (let i = 0; i < n; i++) {
      const a = bodies[i]
      if (this.isStaticObstacle(a)) continue
      for (let j = i + 1; j < n; j++) {
        const b = bodies[j]
        if (this.isStaticObstacle(b)) continue
        if (this.isSleeping(a) && this.isSleeping(b)) continue
        this.handleDynamicPair(a, b, publish)
      }
    }
  }

  private markAwake(body: RigidBody) {
    const state = this.sleepState.get(body)
    if (state) {
      state.sleeping = false
      state.framesBelow = 0
    }
  }

  private handleDynamicPair(a: RigidBody, b: RigidBody, publish: boolean) {
    // Treat dynamic bodies as OBBs and use the same SAT helper as static collisions.
    const obbA: SatObb = { center: { x: a.center.x, y: a.center.y }, half: a.half, rotation: a.angle }
    const obbB: SatObb = { center: { x: b.center.x, y: b.center.y }, half: b.half, rotation: b.angle }
    const resAB = obbVsAabb(obbA, {
      min: { x: obbB.center.x - obbB.half.x, y: obbB.center.y - obbB.half.y },
      max: { x: obbB.center.x + obbB.half.x, y: obbB.center.y + obbB.half.y },
    })
    const resBA = obbVsAabb(obbB, {
      min: { x: obbA.center.x - obbA.half.x, y: obbA.center.y - obbA.half.y },
      max: { x: obbA.center.x + obbA.half.x, y: obbA.center.y + obbA.half.y },
    })
    if (!resAB.collided && !resBA.collided) return

    // Choose the shallower penetration as the contact frame to reduce jitter.
    const useAB = resAB.collided && (!resBA.collided || resAB.depth <= resBA.depth)
    const depth = useAB ? resAB.depth : resBA.depth
    // Unit normal pointing from A toward B.
    const normal = useAB ? resAB.normal : { x: -resBA.normal.x, y: -resBA.normal.y }

    const relVelX = a.velocity.x - b.velocity.x
    const relVelY = a.velocity.y - b.velocity.y
    // Positive when the two bodies are closing on each other.
    const closing = relVelX * normal.x + relVelY * normal.y

    // A sleeping body stays put (it acts as a static box) unless it is hit hard enough to wake.
    const aSleeping = this.isSleeping(a)
    const bSleeping = this.isSleeping(b)
    if ((aSleeping || bSleeping) && closing > WAKE_SPEED) {
      for (const body of [a, b]) {
        if (!this.isSleeping(body)) continue
        this.markAwake(body)
        publishWake(this.bus, 'fixedEnd', { entityId: body.id >>> 0 })
      }
    }
    const invMassA = this.isSleeping(a) ? 0 : 1 / (a.mass && a.mass > 0 ? a.mass : 1)
    const invMassB = this.isSleeping(b) ? 0 : 1 / (b.mass && b.mass > 0 ? b.mass : 1)
    const invMassSum = invMassA + invMassB
    if (invMassSum <= 0) return

    a.center.x -= normal.x * depth * (invMassA / invMassSum)
    a.center.y -= normal.y * depth * (invMassA / invMassSum)
    b.center.x += normal.x * depth * (invMassB / invMassSum)
    b.center.y += normal.y * depth * (invMassB / invMassSum)

    if (closing <= 0) return

    const restitution = closing < RESTING_SPEED
      ? 0
      : Math.max(0, Math.min(1, ((a.restitution ?? 0) + (b.restitution ?? 0)) * 0.5))
    const jn = ((1 + restitution) * closing) / invMassSum
    const jx = -jn * normal.x
    const jy = -jn * normal.y

    a.velocity.x += jx * invMassA
    a.velocity.y += jy * invMassA
    b.velocity.x -= jx * invMassB
    b.velocity.y -= jy * invMassB

    const tx = -normal.y
    const ty = normal.x
    const vt = (a.velocity.x - b.velocity.x) * tx + (a.velocity.y - b.velocity.y) * ty
    const friction = Math.max(0, Math.min(1, ((a.friction ?? 0) + (b.friction ?? 0)) * 0.5))
    const jt = Math.max(-friction * jn, Math.min(friction * jn, -vt / invMassSum))
    const fx = jt * tx
    const fy = jt * ty

    a.velocity.x += fx * invMassA
    a.velocity.y += fy * invMassA
    b.velocity.x -= fx * invMassB
    b.velocity.y -= fy * invMassB

    if (!publish) return

    publishCollisionV2(this.bus, 'fixedEnd', {
      entityAId: a.id >>> 0,
      entityBId: b.id >>> 0,
      normal,
      // Approximate contact at midpoint between centers.
      contact: { x: (a.center.x + b.center.x) * 0.5, y: (a.center.y + b.center.y) * 0.5 },
      depth,
    })
    publishImpulse(this.bus, 'fixedEnd', { entityId: a.id >>> 0, impulse: { x: jx + fx, y: jy + fy } })
    publishImpulse(this.bus, 'fixedEnd', { entityId: b.id >>> 0, impulse: { x: -jx - fx, y: -jy - fy } })
  }

  pickAt(point: { x: number; y: number }) {
    const candidates = this.bodies.map((b) => ({
      id: b.id,
      center: { x: b.center.x, y: b.center.y },
      half: { x: b.half.x, y: b.half.y },
    }))
    const hit = pickBodyAtPoint(point, candidates)
    if (!hit) return
    publishPick(this.bus, 'frameEnd', {
      entityId: hit.id >>> 0,
      point: hit.point,
    })
  }

  private shouldUseCcd(body: RigidBody, speedSq: number) {
    if (!this.ccdEnabled) return false
    if (this.isStaticObstacle(body)) return false
    if (body.ccd === true) return true
    if (body.ccd === false) return false
    return Math.sqrt(speedSq) >= this.ccdSpeedThreshold
  }

  private advanceBodyWithCcd(body: RigidBody, dt: number, obstacles: CcdObstacle[]): CcdSweepResult {
    if (obstacles.length === 0) {
      body.center.x += body.velocity.x * dt
      body.center.y += body.velocity.y * dt
      return null
    }
    const moverShape: CcdObb = {
      kind: 'obb',
      center: { x: body.center.x, y: body.center.y },
      half: { x: body.half.x, y: body.half.y },
      angle: body.angle,
    }

    let best: ReturnType<typeof advanceWithCCD> | null = null
    let bestVel: { x: number; y: number } | null = null
    let bestId: number | undefined
    for (const obs of obstacles) {
      // Skip self
      if (obs.id !== undefined && body.id !== undefined && obs.id === body.id) continue
      const vRel = {
        x: body.velocity.x - obs.velocity.x,
        y: body.velocity.y - obs.velocity.y,
      }
      const sweep = advanceWithCCD(moverShape, vRel, dt, [obs.shape], { epsilon: this.ccdEpsilon })
      if (!sweep.collided) continue
      if (sweep.t <= 0) {
        // Already touching: the sweep cannot tell pressing in from sliding along or leaving, and
        // reports a hit either way, which would freeze the body against the surface. Decide from
        // the actual contact direction instead.
        const contact = obbVsAabb(
          { center: moverShape.center, half: moverShape.half, rotation: moverShape.angle },
          this.inflate(this.shapeBounds(obs.shape), 2 * this.ccdEpsilon),
        )
        if (contact.collided) {
          const pressingIn = vRel.x * contact.normal.x + vRel.y * contact.normal.y
          if (pressingIn <= 0) continue
          sweep.normal = { x: -contact.normal.x, y: -contact.normal.y }
        }
      }
      if (best === null || sweep.t < best.t) {
        best = sweep
        bestVel = obs.velocity
        bestId = obs.id
      }
    }

    if (best) {
      // The sweep ran in the obstacle's frame; add back the obstacle's own travel up to the hit.
      const obstacleVelocity = bestVel ?? { x: 0, y: 0 }
      body.center.x = best.center.x + obstacleVelocity.x * dt * best.t
      body.center.y = best.center.y + obstacleVelocity.y * dt * best.t
      return { ...best, obstacleVelocity, obstacleId: bestId }
    }

    body.center.x += body.velocity.x * dt
    body.center.y += body.velocity.y * dt
    return null
  }

  private shapeBounds(shape: CcdShape): AABB {
    if (shape.kind === 'aabb') return { min: shape.min, max: shape.max }
    const c = Math.abs(Math.cos(shape.angle))
    const s = Math.abs(Math.sin(shape.angle))
    const ex = c * shape.half.x + s * shape.half.y
    const ey = s * shape.half.x + c * shape.half.y
    return {
      min: { x: shape.center.x - ex, y: shape.center.y - ey },
      max: { x: shape.center.x + ex, y: shape.center.y + ey },
    }
  }

  private inflate(box: AABB, margin: number): AABB {
    return {
      min: { x: box.min.x - margin, y: box.min.y - margin },
      max: { x: box.max.x + margin, y: box.max.y + margin },
    }
  }

  private applyCcdVelocityResponse(body: RigidBody, normal: { x: number; y: number }, obstacleVelocity: { x: number; y: number }) {
    const mass = body.mass && body.mass > 0 ? body.mass : 1
    const invMass = 1 / mass
    let n = normal
    let vnRel = (body.velocity.x - obstacleVelocity.x) * n.x + (body.velocity.y - obstacleVelocity.y) * n.y
    if (vnRel > 0) {
      n = { x: -n.x, y: -n.y }
      vnRel = -vnRel
    }
    if (vnRel < 0) {
      const e = -vnRel < RESTING_SPEED ? 0 : Math.max(0, Math.min(1, body.restitution))
      const jn = invMass > 0 ? (-(1 + e) * vnRel) / invMass : 0
      body.velocity.x += (jn * n.x) * invMass
      body.velocity.y += (jn * n.y) * invMass
      // Coulomb friction along the surface, limited by the normal impulse (as in discrete contact).
      const t = { x: -n.y, y: n.x }
      const vt = (body.velocity.x - obstacleVelocity.x) * t.x + (body.velocity.y - obstacleVelocity.y) * t.y
      const mu = Math.max(0, Math.min(1, body.friction))
      const limit = mu * jn * invMass
      const dvt = Math.max(-limit, Math.min(limit, -vt))
      body.velocity.x += dvt * t.x
      body.velocity.y += dvt * t.y
    }
    // Remove any residual inward relative component (the normal opposes the motion, so inward is
    // negative).
    const vnAfter = (body.velocity.x - obstacleVelocity.x) * n.x + (body.velocity.y - obstacleVelocity.y) * n.y
    if (vnAfter < 0) {
      body.velocity.x -= vnAfter * n.x
      body.velocity.y -= vnAfter * n.y
    }
  }

  private isStaticObstacle(body: RigidBody) {
    return typeof body.mass === 'number' && body.mass <= 0
  }
}
