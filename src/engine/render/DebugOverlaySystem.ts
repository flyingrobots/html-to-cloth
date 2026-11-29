import * as THREE from 'three'

import type { EngineSystem } from '../types'
import type { RenderView } from './worldRendererSystem'
import { DebugOverlayState } from './DebugOverlayState'

/** Live providers for the gizmos that mark moving things. */
export type DebugOverlaySources = {
  getSimSnapshot?: () => DebugOverlayState['simSnapshot']
  getRigidBodies?: () => DebugOverlayState['rigidBodies']
}

export type DebugOverlayOptions = {
  view: RenderView
  state: DebugOverlayState
  /**
   * When given, sleep circles and rigid outlines are re-read every frame. Without them the state
   * only changes when someone writes to it, and the gizmos lag behind the bodies they mark.
   */
  sources?: DebugOverlaySources
}

/**
 * Renders developer gizmos (e.g., pointer collider) from a shared overlay state.
 * Runs during frameUpdate and is safe while paused.
 */
export class DebugOverlaySystem implements EngineSystem {
  id?: string
  priority?: number
  allowWhilePaused = true

  private readonly view: RenderView
  private readonly state: DebugOverlayState
  private readonly sources: DebugOverlaySources
  private pointer?: THREE.LineLoop
  private attached = false
  private aabbGroup?: THREE.Group
  private domRectGroup?: THREE.Group
  private rigidGroup?: THREE.Group
  private circleGroup?: THREE.Group
  private pinGroup?: THREE.Group
  private wakeGroup?: THREE.Group

  constructor(options: DebugOverlayOptions) {
    this.view = options.view
    this.state = options.state
    this.sources = options.sources ?? {}
    this.priority = 5
  }

  onDetach() {
    this.dispose()
  }

  dispose() {
    // Pointer
    if (this.pointer) {
      this.pointer.geometry.dispose()
      const mat = this.pointer.material
      if (mat instanceof THREE.Material) mat.dispose()
      if (this.attached) this.view.scene?.remove(this.pointer)
      this.pointer = undefined
      this.attached = false
    }
    // Groups
    if (this.aabbGroup) {
      this.clearOverlayGroup(this.aabbGroup)
      this.view.scene?.remove(this.aabbGroup)
      this.aabbGroup = undefined
    }
    if (this.domRectGroup) {
      this.clearOverlayGroup(this.domRectGroup)
      this.view.scene?.remove(this.domRectGroup)
      this.domRectGroup = undefined
    }
    if (this.pinGroup) {
      this.clearOverlayGroup(this.pinGroup)
      this.view.scene?.remove(this.pinGroup)
      this.pinGroup = undefined
    }
    if (this.circleGroup) {
      this.clearOverlayGroup(this.circleGroup)
      this.view.scene?.remove(this.circleGroup)
      this.circleGroup = undefined
    }
    if (this.wakeGroup) {
      this.clearOverlayGroup(this.wakeGroup)
      this.view.scene?.remove(this.wakeGroup)
      this.wakeGroup = undefined
    }
    if (this.rigidGroup) {
      this.clearOverlayGroup(this.rigidGroup)
      this.view.scene?.remove(this.rigidGroup)
      this.rigidGroup = undefined
    }
  }

  frameUpdate() {
    if (this.sources.getSimSnapshot) this.state.simSnapshot = this.sources.getSimSnapshot()
    if (this.sources.getRigidBodies) this.state.rigidBodies = this.sources.getRigidBodies()
    const mesh = this.ensurePointer()
    const visible = this.state.visible
    if (visible && !this.attached) {
      this.view.camera.updateProjectionMatrix() // no-op but ensures camera exists
      this.view.scene?.add?.(mesh)
      this.attached = true
    } else if (!visible && this.attached) {
      this.view.scene?.remove?.(mesh)
      this.attached = false
    }
    mesh.visible = visible
    if (visible) {
      mesh.position.set(this.state.pointer.x, this.state.pointer.y, 0.2)
      mesh.scale.setScalar(this.state.pointerRadius)
    }
    // Render other gizmos independently of pointer visibility
    this.drawAABBs(!!this.state.drawAABBs)
    this.drawDomRects(!!this.state.drawDomRects)
    this.drawRigidBodies(!!this.state.drawAABBs)
    this.drawSimCircles(!!this.state.drawSleep)
    this.drawPins(!!this.state.drawPins)
    this.drawWakeMarkers(!!this.state.drawWake)
  }

  /**
   * The pointer gizmo is a circle showing the pointer's area of influence: fabric inside it is
   * pushed. It is a unit circle scaled to the current radius, which is larger than the cursor.
   */
  private ensurePointer() {
    if (!this.pointer) {
      const segments = 48
      const points: number[] = []
      for (let i = 0; i < segments; i++) {
        const angle = (i / segments) * Math.PI * 2
        points.push(Math.cos(angle), Math.sin(angle), 0)
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
      const material = new THREE.LineBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.9 })
      this.pointer = new THREE.LineLoop(geometry, material)
      this.pointer.name = 'pointer-gizmo'
      this.pointer.visible = false
    }
    return this.pointer
  }

  private clearOverlayGroup(group: THREE.Group) {
    for (const child of [...group.children]) {
      if (child instanceof THREE.LineSegments || child instanceof THREE.LineLoop) {
        child.geometry.dispose()
        const mat = child.material
        if (mat instanceof THREE.Material) mat.dispose()
      }
      group.remove(child)
    }
  }

  private drawAABBs(visible: boolean) {
    if (!this.view.scene) return
    if (!this.aabbGroup) {
      this.aabbGroup = new THREE.Group()
      this.aabbGroup.renderOrder = 999
      this.view.scene.add(this.aabbGroup)
    }
    this.aabbGroup.visible = visible
    if (!visible) return
    // Rebuild each frame for simplicity (counts are small); dispose old resources first.
    this.clearOverlayGroup(this.aabbGroup)
    const color = new THREE.Color(0x8888ff)
    for (const box of this.state.aabbs) {
      const geom = new THREE.BufferGeometry()
      const min = box.min, max = box.max
      const vertices = new Float32Array([
        min.x, min.y, 0,
        max.x, min.y, 0,
        max.x, min.y, 0,
        max.x, max.y, 0,
        max.x, max.y, 0,
        min.x, max.y, 0,
        min.x, max.y, 0,
        min.x, min.y, 0,
      ])
      geom.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.6 })
      const lines = new THREE.LineSegments(geom, mat)
      this.aabbGroup.add(lines)
    }
  }

  private drawDomRects(visible: boolean) {
    if (!this.view.scene) return
    if (!this.domRectGroup) {
      this.domRectGroup = new THREE.Group()
      this.domRectGroup.renderOrder = 999
      this.view.scene.add(this.domRectGroup)
    }
    this.domRectGroup.visible = visible
    if (!visible) return
    this.clearOverlayGroup(this.domRectGroup)
    const color = new THREE.Color(0xff66ff)
    for (const box of this.state.domRects) {
      const geom = new THREE.BufferGeometry()
      const min = box.min, max = box.max
      const vertices = new Float32Array([
        min.x, min.y, 0,
        max.x, min.y, 0,
        max.x, min.y, 0,
        max.x, max.y, 0,
        max.x, max.y, 0,
        min.x, max.y, 0,
        min.x, max.y, 0,
        min.x, min.y, 0,
      ])
      geom.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
      const mat = new THREE.LineDashedMaterial({ color, transparent: true, opacity: 0.85, dashSize: 0.06, gapSize: 0.04 })
      const lines = new THREE.LineSegments(geom, mat)
      lines.computeLineDistances()
      this.domRectGroup.add(lines)
    }
  }

  private drawPins(visible: boolean) {
    if (!this.view.scene) return
    if (!this.pinGroup) {
      this.pinGroup = new THREE.Group()
      this.pinGroup.renderOrder = 1001
      this.view.scene.add(this.pinGroup)
    }
    this.pinGroup.visible = visible
    if (!visible) return
    this.clearOverlayGroup(this.pinGroup)
    const size = 0.02
    const color = new THREE.Color(0x00ffff)
    for (const p of this.state.pinMarkers) {
      const geom = new THREE.BufferGeometry()
      const verts = new Float32Array([
        p.x - size, p.y, 0.12,
        p.x + size, p.y, 0.12,
        p.x, p.y - size, 0.12,
        p.x, p.y + size, 0.12,
      ])
      geom.setAttribute('position', new THREE.BufferAttribute(verts, 3))
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 })
      const lines = new THREE.LineSegments(geom, mat)
      this.pinGroup.add(lines)
    }
  }

  private drawSimCircles(visible: boolean) {
    if (!this.view.scene) return
    if (!this.circleGroup) {
      this.circleGroup = new THREE.Group()
      this.circleGroup.renderOrder = 1000
      this.view.scene.add(this.circleGroup)
    }
    this.circleGroup.visible = visible
    if (!visible) return
    this.clearOverlayGroup(this.circleGroup)
    const snap = this.state.simSnapshot
    if (!snap) return
    for (const body of snap.bodies) {
      const segments = 64
      const verts: number[] = []
      for (let i = 0; i < segments; i++) {
        const t = (i / segments) * Math.PI * 2
        verts.push(body.center.x + Math.cos(t) * body.radius, body.center.y + Math.sin(t) * body.radius, 0.1)
      }
      const geom = new THREE.BufferGeometry()
      geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
      const mat = new THREE.LineBasicMaterial({
        color: body.sleeping ? 0x55cc55 : 0xff8844,
        transparent: true,
        opacity: 0.9,
      })
      const loop = new THREE.LineLoop(geom, mat)
      this.circleGroup.add(loop)
    }
  }

  private drawWakeMarkers(visible: boolean) {
    if (!this.view.scene) return
    if (!this.wakeGroup) {
      this.wakeGroup = new THREE.Group()
      this.wakeGroup.renderOrder = 1002
      this.view.scene.add(this.wakeGroup)
    }
    this.wakeGroup.visible = visible
    if (!visible) return
    this.clearOverlayGroup(this.wakeGroup)
    const size = 0.06
    const color = new THREE.Color(0xfff066)
    for (const p of this.state.wakeMarkers) {
      const geom = new THREE.BufferGeometry()
      const verts = new Float32Array([
        p.x - size, p.y - size, 0.14,
        p.x + size, p.y - size, 0.14,
        p.x + size, p.y - size, 0.14,
        p.x + size, p.y + size, 0.14,
        p.x + size, p.y + size, 0.14,
        p.x - size, p.y + size, 0.14,
        p.x - size, p.y + size, 0.14,
        p.x - size, p.y - size, 0.14,
      ])
      geom.setAttribute('position', new THREE.BufferAttribute(verts, 3))
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 })
      const lines = new THREE.LineSegments(geom, mat)
      this.wakeGroup.add(lines)
    }
  }

  private drawRigidBodies(visible: boolean) {
    if (!this.view.scene) return
    if (!this.rigidGroup) {
      this.rigidGroup = new THREE.Group()
      this.rigidGroup.renderOrder = 1003
      this.view.scene.add(this.rigidGroup)
    }
    this.rigidGroup.visible = visible
    if (!visible) return
    this.clearOverlayGroup(this.rigidGroup)
    const color = new THREE.Color(0x00ff88)
    for (const body of this.state.rigidBodies) {
      const { center, half } = body
      const minX = center.x - half.x
      const maxX = center.x + half.x
      const minY = center.y - half.y
      const maxY = center.y + half.y
      const geom = new THREE.BufferGeometry()
      const vertices = new Float32Array([
        minX, minY, 0.16,
        maxX, minY, 0.16,
        maxX, minY, 0.16,
        maxX, maxY, 0.16,
        maxX, maxY, 0.16,
        minX, maxY, 0.16,
        minX, maxY, 0.16,
        minX, minY, 0.16,
      ])
      geom.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 })
      const lines = new THREE.LineSegments(geom, mat)
      this.rigidGroup.add(lines)
    }
  }
}
