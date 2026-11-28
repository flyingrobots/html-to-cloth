import * as THREE from 'three'
import { edgeToCanonicalX, edgeToCanonicalY, viewOffsetMeters } from './units'
import type { ClothObstacle, ClothPhysics } from './clothPhysics'

/** Converts world-space points into a cloth's model space (see {@link WorldBody}). */
export type WorldToLocal = {
  worldToLocalPoint: (world: THREE.Vector3, target?: THREE.Vector3) => THREE.Vector3
}

type StaticBody = {
  element: HTMLElement
  min: THREE.Vector2
  max: THREE.Vector2
  observer?: ResizeObserver
}

/** Axis-aligned box in world metres. */
export type WorldBox = { min: { x: number; y: number }; max: { x: number; y: number } }

export class CollisionSystem {
  private staticBodies: StaticBody[] = []
  /** Boxes placed directly in the world by a scene, with no DOM element behind them. */
  private staticBoxes: Array<{ min: THREE.Vector2; max: THREE.Vector2 }> = []
  private viewportWidth = window.innerWidth
  private viewportHeight = window.innerHeight
  private scratchWorld = new THREE.Vector3()
  private scratchLocal = new THREE.Vector3()

  getStaticCount() {
    return this.staticBodies.length + this.staticBoxes.length
  }

  /** Adds a static box given in world metres (a scene's floor or wall). */
  addStaticBox(box: WorldBox) {
    this.staticBoxes.push({
      min: new THREE.Vector2(box.min.x, box.min.y),
      max: new THREE.Vector2(box.max.x, box.max.y),
    })
  }

  /** Removes every box added with {@link addStaticBox}; DOM-backed bodies are untouched. */
  clearStaticBoxes() {
    this.staticBoxes = []
  }

  setViewportDimensions(width: number, height: number) {
    this.viewportWidth = width
    this.viewportHeight = height
    this.refresh()
  }

  addStaticBody(element: HTMLElement) {
    const body: StaticBody = {
      element,
      min: new THREE.Vector2(),
      max: new THREE.Vector2(),
    }
    this.recomputeBody(body)

    if (typeof ResizeObserver !== 'undefined') {
      const obs = new ResizeObserver(() => {
        this.recomputeBody(body)
      })
      obs.observe(element)
      body.observer = obs
    }

    this.staticBodies.push(body)
  }

  removeStaticBody(element: HTMLElement) {
    this.staticBodies = this.staticBodies.filter((body) => {
      if (body.element === element) {
        body.observer?.disconnect()
        return false
      }
      return true
    })
  }

  refresh() {
    for (const body of this.staticBodies) {
      this.recomputeBody(body)
    }
  }

  /**
   * Pushes cloth particles out of every static body. Static bodies are stored in world space while
   * cloth particles live in the mesh's model space, so pass the cloth's `transform` to bridge them.
   */
  apply(cloth: ClothPhysics, transform?: WorldToLocal | null) {
    const bodies = [...this.staticBodies, ...this.staticBoxes]
    if (bodies.length === 0) return
    const obstacles: ClothObstacle[] = bodies.map((body) => {
      const a = this.toLocal(body.min.x, body.min.y, transform)
      const b = this.toLocal(body.max.x, body.max.y, transform)
      return {
        kind: 'aabb',
        min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
        max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) },
      }
    })
    cloth.collideWithObstacles(obstacles)
  }

  private toLocal(x: number, y: number, transform?: WorldToLocal | null) {
    if (!transform) return { x, y }
    const local = transform.worldToLocalPoint(this.scratchWorld.set(x, y, 0), this.scratchLocal)
    return { x: local.x, y: local.y }
  }

  clear() {
    for (const body of this.staticBodies) body.observer?.disconnect()
    this.staticBodies = []
    this.staticBoxes = []
  }

  private recomputeBody(body: StaticBody) {
    const rect = body.element.getBoundingClientRect()
    // If layout is not ready yet (e.g., fonts loading), retry on the next frame when width/height are too small.
    if ((rect.width ?? 0) < 4 || (rect.height ?? 0) < 4) {
      requestAnimationFrame(() => this.recomputeBody(body))
      return
    }
    body.min = this.rectMin(rect)
    body.max = this.rectMax(rect)
  }

  /** Returns a snapshot of static body AABBs (canonical units). */
  getStaticAABBs(): Array<{ min: THREE.Vector2; max: THREE.Vector2 }> {
    return [...this.staticBodies, ...this.staticBoxes].map((b) => ({
      min: b.min.clone(),
      max: b.max.clone(),
    }))
  }

  private rectMin(rect: DOMRect) {
    // Viewport-relative rect plus the viewport's own place in the world gives a page position.
    const view = viewOffsetMeters()
    return new THREE.Vector2(
      edgeToCanonicalX(rect.left, this.viewportWidth) + view.x,
      edgeToCanonicalY(rect.bottom, this.viewportHeight) + view.y
    )
  }

  private rectMax(rect: DOMRect) {
    const view = viewOffsetMeters()
    return new THREE.Vector2(
      edgeToCanonicalX(rect.right, this.viewportWidth) + view.x,
      edgeToCanonicalY(rect.top, this.viewportHeight) + view.y
    )
  }
}
