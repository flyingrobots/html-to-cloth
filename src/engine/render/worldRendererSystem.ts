import * as THREE from 'three'

import type { EngineSystem } from '../types'
import type { CameraSystem } from '../camera/CameraSystem'

export type RenderView = {
  camera: THREE.OrthographicCamera
  render: () => void
  scene?: THREE.Scene
  /**
   * World position of the viewport centre (page scroll, in metres). The camera is panned by it, so
   * scrolling moves the view over the world instead of moving the world's bodies.
   */
  getViewOffset?: () => { x: number; y: number }
}

/**
 * Frame systems run in descending priority, and the renderer must run last: overlays and settings
 * move their gizmos in `frameUpdate`, so rendering before them would draw every gizmo one frame
 * late. Every other frame system has a priority of zero or more.
 */
export const RENDER_PRIORITY = -1000

export type WorldRendererOptions = {
  view: RenderView
  camera: CameraSystem
}

/**
 * Renders the engine world by applying the CameraSystem snapshot to an
 * Orthographic camera and invoking the view's render call each frame.
 *
 * This system runs during frameUpdate and is safe to run while the engine
 * is paused; it never mutates simulation state and treats camera snapshots
 * as read-only.
 */
export class WorldRendererSystem implements EngineSystem {
  id?: string
  priority?: number
  allowWhilePaused = true

  private readonly view: RenderView
  private readonly camera: CameraSystem

  constructor(options: WorldRendererOptions) {
    this.view = options.view
    this.camera = options.camera
    this.priority = RENDER_PRIORITY
  }

  frameUpdate() {
    if (!this.view?.camera) return
    const snap = this.camera.getSnapshot()
    if (!snap) return

    // Apply snapshot to the view camera without mutating the snapshot itself.
    this.view.camera.position.copy(snap.position)
    const offset = this.view.getViewOffset?.()
    if (offset) {
      this.view.camera.position.x += offset.x
      this.view.camera.position.y += offset.y
    }
    this.view.camera.zoom = snap.zoom
    this.view.camera.updateProjectionMatrix()
    // Keep the world matrix current so pointer unprojection sees the panned camera.
    this.view.camera.updateMatrixWorld()

    this.view.render()
  }
}
