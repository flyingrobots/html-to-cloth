import type { EngineSystem } from '../types'
import type { EventBus } from '../events/bus'
import { RigidStaticSystem, type RigidBody, type AABB } from './rigidStaticSystem'

export type PhysicsSystemOptions = {
  bus: EventBus
  getAabbs: () => AABB[]
  gravity?: number
  enableDynamicPairs?: boolean
}

/**
 * Minimal orchestrator that runs rigid (static-first) before other lanes.
 * Cloth continues to be driven by the existing SimulationSystem separately.
 */
export class PhysicsSystem implements EngineSystem {
  id?: string
  priority?: number
  allowWhilePaused = false

  private readonly rigid: RigidStaticSystem

  constructor(opts: PhysicsSystemOptions) {
    this.rigid = new RigidStaticSystem({
      getAabbs: opts.getAabbs,
      bus: opts.bus,
      gravity: opts.gravity,
      enableDynamicPairs: opts.enableDynamicPairs,
    })
    this.id = 'physics-core'
    this.priority = 101 // run before SimulationSystem (100)
  }

  fixedUpdate(dt: number): void {
    this.rigid.fixedUpdate(dt)
  }

  addRigidBody(b: RigidBody) { this.rigid.addBody(b) }
  removeRigidBody(id: number) { this.rigid.removeBody(id) }
  /** Removes every rigid body. */
  clearRigidBodies() { this.rigid.clearBodies() }

  configureCcd(opts: { speedThreshold?: number; epsilon?: number; enabled?: boolean }) {
    this.rigid.configureCcd(opts)
  }

  getRigidBodyCenter(id: number): { x: number; y: number } | null {
    return this.rigid.getBodyCenter(id)
  }

  /** Publishes a Pick event for the rigid body under the point, if any. */
  pickAt(point: { x: number; y: number }) {
    this.rigid.pickAt(point)
  }

  /** Debug helper: expose rigid body snapshot for overlays. */
  debugGetRigidBodies(): Array<{
    id: number
    center: { x: number; y: number }
    half: { x: number; y: number }
    angle: number
    velocity?: { x: number; y: number }
  }> {
    return this.rigid.debugGetBodies()
  }
}
