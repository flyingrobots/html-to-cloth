import * as THREE from 'three'
import { ClothPhysics } from '../lib/clothPhysics'
import { shadeClothGeometry } from '../lib/clothShading'
import { DOMToWebGL, type DOMMeshRecord } from '../lib/domToWebGL'
import { PX_PER_METER, viewOffsetMeters } from '../lib/units'

/** A point on the page in CSS pixels, measured from the page's top-left corner. */
export type PagePoint = { x: number; y: number }

export type Side = 'left' | 'right'

/** Where a pin should be right now. Asked every step, so a pin can follow something that moves. */
export type Anchor = () => PagePoint

/** Fabric tuning; the same values the main demo uses, minus its wall behind the cloth. */
const FABRIC = {
  damping: 0.992,
  bendStiffness: 0.02,
  shearStiffness: 0.03,
  drag: 5,
  windVelocity: [0.2, 0, 0.7] as const,
  windTurbulence: 2.4,
  constraintIterations: 4,
  substeps: 2,
  segments: 18,
  gravity: 9.81,
  /** Longest pointer travel per event passed on as a shove, in metres. */
  maxShove: 0.004,
  shoveRadius: 0.2,
  shoveLift: 0.7,
  maxLift: 0.002,
} as const

const STEP_SECONDS = 1 / 60
const MAX_STEPS_PER_FRAME = 3

type Pin = {
  index: number
  held: boolean
  /** Where the pin is now, in world metres. */
  at: THREE.Vector2
  /** Where the pin belongs. */
  anchor: Anchor
  /** True once the pin has caught up with its anchor; from then on it moves with it exactly. */
  attached: boolean
}

type Hung = {
  id: string
  cloth: ClothPhysics
  record: DOMMeshRecord
  pins: Record<Side, Pin>
  landed: boolean
  arrived: (() => void) | null
}

export type ClothReport = {
  id: string
  held: Record<Side, boolean>
  /** Centre of the fabric on the page, in CSS pixels. */
  centre: PagePoint
  /** How far down the page the lowest point of the fabric is, in CSS pixels. */
  bottom: number
  asleep: boolean
  landed: boolean
}

export type LaundrySceneOptions = {
  /** Uniform random numbers in [0, 1) for the gusts. */
  random: () => number
  /** Called at the start of every fixed step, before the pins are moved to their anchors. */
  beforeStep?: (seconds: number) => void
}

/**
 * The washing line's cloth: captures DOM elements, hangs each from two movable pins, and steps and
 * draws them. It knows nothing about guestbooks; the page tells it what to hang and where.
 */
export class LaundryScene {
  private readonly view: DOMToWebGL
  private readonly random: () => number
  private readonly beforeStep: ((seconds: number) => void) | null
  private readonly hung = new Map<string, Hung>()
  private viewport: { width: number; height: number }
  private floorPageY = Number.POSITIVE_INFINITY
  private accumulator = 0
  private lastFrame: number | null = null
  private layer = 0

  constructor(container: HTMLElement, options: LaundrySceneOptions) {
    this.view = new DOMToWebGL(container)
    this.random = options.random
    this.beforeStep = options.beforeStep ?? null
    this.viewport = this.view.getViewportPixels()
  }

  /** Page pixels to world metres. World space is page space, with the origin at the centre of the unscrolled viewport. */
  pageToWorld(point: PagePoint): THREE.Vector2 {
    return new THREE.Vector2(
      (point.x - this.viewport.width / 2) / PX_PER_METER,
      (this.viewport.height / 2 - point.y) / PX_PER_METER
    )
  }

  worldToPage(x: number, y: number): PagePoint {
    return {
      x: x * PX_PER_METER + this.viewport.width / 2,
      y: this.viewport.height / 2 - y * PX_PER_METER,
    }
  }

  /** The page height below which loose fabric cannot fall. */
  setFloor(pageY: number) {
    this.floorPageY = pageY
  }

  has(id: string) {
    return this.hung.has(id)
  }

  /**
   * Captures `element` where it stands and hangs the copy by its top corners. The pins then travel
   * to their anchors, carrying the fabric with them, and follow the anchors from then on. Resolves
   * once the cloth exists; `whenArrived` reports the end of the journey.
   */
  async hang(id: string, element: HTMLElement, pins: Record<Side, Anchor>): Promise<void> {
    const texture = await this.view.captureElement(element)
    this.remove(id)
    const record = this.view.createMesh(element, texture, FABRIC.segments)
    const material = record.mesh.material
    material.vertexColors = true
    material.needsUpdate = true
    // Each cloth gets its own depth so overlapping sheets do not flicker against each other.
    this.layer += 1
    record.mesh.position.z = this.layer * 0.002

    const cloth = new ClothPhysics(record.mesh, {
      damping: FABRIC.damping,
      constraintIterations: FABRIC.constraintIterations,
      bendStiffness: FABRIC.bendStiffness,
      shearStiffness: FABRIC.shearStiffness,
      drag: FABRIC.drag,
      wind: { velocity: new THREE.Vector3(...FABRIC.windVelocity), turbulence: FABRIC.windTurbulence },
      gravity: new THREE.Vector3(0, -FABRIC.gravity, 0),
      random: this.random,
      onGeometrySync: shadeClothGeometry,
    })
    cloth.setSubsteps(FABRIC.substeps)

    const [leftIndex, rightIndex] = cloth.getTopCornerIndices()
    const positions = cloth.getVertexPositions()
    const makePin = (index: number, anchor: Anchor): Pin => {
      cloth.setPinned(index, true)
      const corner = positions[index]
      return {
        index,
        held: true,
        at: new THREE.Vector2(corner.x + record.mesh.position.x, corner.y + record.mesh.position.y),
        anchor,
        attached: false,
      }
    }
    const item: Hung = {
      id,
      cloth,
      record,
      pins: { left: makePin(leftIndex, pins.left), right: makePin(rightIndex, pins.right) },
      landed: false,
      arrived: null,
    }
    shadeClothGeometry(record.mesh.geometry)
    this.view.addMesh(record.mesh)
    this.hung.set(id, item)
  }

  /** Resolves when both pins of `id` have reached their targets, or at once if it is not hanging. */
  whenArrived(id: string): Promise<void> {
    const item = this.hung.get(id)
    if (!item || this.hasArrived(item)) return Promise.resolve()
    return new Promise((resolve) => {
      item.arrived = resolve
    })
  }

  /**
   * Tells the pins of `id` that their anchors have moved somewhere else. They travel there, as on
   * the first journey, without snapping across the gap.
   */
  reglide(id: string) {
    const item = this.hung.get(id)
    if (!item) return
    for (const pin of [item.pins.left, item.pins.right]) pin.attached = false
    item.cloth.wake()
  }

  /** Lets go of one pin. With both gone the cloth falls to the floor. */
  release(id: string, side: Side) {
    const item = this.hung.get(id)
    if (!item) return
    const pin = item.pins[side]
    if (!pin.held) return
    pin.held = false
    item.cloth.setPinned(pin.index, false)
  }

  remove(id: string) {
    const item = this.hung.get(id)
    if (!item) return
    this.view.removeMesh(item.record.mesh)
    this.view.disposeMesh(item.record)
    item.arrived?.()
    this.hung.delete(id)
  }

  clear() {
    for (const id of [...this.hung.keys()]) this.remove(id)
  }

  /** Shifts the free fabric of everything still hanging; see {@link ClothPhysics.displaceFree}. */
  jolt(dx: number, dy: number) {
    if (dx === 0 && dy === 0) return
    for (const item of this.hung.values()) {
      if (!item.pins.left.held && !item.pins.right.held) continue
      item.cloth.displaceFree(dx, dy)
    }
  }

  /** A pointer passing over the page at a viewport position, having moved by a number of pixels. */
  brush(clientX: number, clientY: number, movedX: number, movedY: number) {
    const world = this.view.pointerToCanonical(clientX, clientY)
    const force = new THREE.Vector2(movedX / PX_PER_METER, -movedY / PX_PER_METER)
    const travel = force.length()
    if (travel === 0) return
    force.clampLength(0, FABRIC.maxShove)
    const lift = Math.min(FABRIC.maxLift, travel * FABRIC.shoveLift)
    const local = new THREE.Vector2()
    for (const item of this.hung.values()) {
      if (item.landed) continue
      local.set(world.x - item.record.mesh.position.x, world.y - item.record.mesh.position.y)
      const sphere = item.cloth.getBoundingSphere()
      if (local.distanceTo(sphere.center) > sphere.radius + FABRIC.shoveRadius) continue
      item.cloth.applyImpulse(local, force, FABRIC.shoveRadius, lift)
    }
  }

  /**
   * Call when the viewport changes size. The world origin is the viewport centre, so a resize moves
   * every page point in world space; the cloths are carried along to stay over the same page spot.
   */
  resize() {
    const before = this.viewport
    this.view.resize()
    this.viewport = this.view.getViewportPixels()
    const dx = -(this.viewport.width - before.width) / 2 / PX_PER_METER
    const dy = (this.viewport.height - before.height) / 2 / PX_PER_METER
    if (dx === 0 && dy === 0) return
    for (const item of this.hung.values()) {
      item.record.mesh.position.x += dx
      item.record.mesh.position.y += dy
      for (const pin of [item.pins.left, item.pins.right]) {
        pin.at.x += dx
        pin.at.y += dy
      }
    }
  }

  /** Advances the simulation to `nowSeconds` in fixed steps and draws one frame. */
  frame(nowSeconds: number) {
    const elapsed = this.lastFrame === null ? 0 : Math.max(0, nowSeconds - this.lastFrame)
    this.lastFrame = nowSeconds
    this.accumulator = Math.min(this.accumulator + elapsed, STEP_SECONDS * MAX_STEPS_PER_FRAME)
    while (this.accumulator >= STEP_SECONDS) {
      this.step(STEP_SECONDS)
      this.accumulator -= STEP_SECONDS
    }
    const view = viewOffsetMeters()
    this.view.camera.position.set(view.x, view.y, 500)
    this.view.render()
  }

  report(): ClothReport[] {
    return [...this.hung.values()].map((item) => {
      const sphere = item.cloth.getBoundingSphere()
      const lowest = Math.min(...item.cloth.getVertexPositions().map((position) => position.y))
      return {
        id: item.id,
        bottom: this.worldToPage(0, lowest + item.record.mesh.position.y).y,
        held: { left: item.pins.left.held, right: item.pins.right.held },
        centre: this.worldToPage(
          sphere.center.x + item.record.mesh.position.x,
          sphere.center.y + item.record.mesh.position.y
        ),
        asleep: item.cloth.isSleeping(),
        landed: item.landed,
      }
    })
  }

  /** Centre of one cloth on the page, or null when it is not in the scene. */
  centreOf(id: string): PagePoint | null {
    const item = this.hung.get(id)
    if (!item) return null
    const sphere = item.cloth.getBoundingSphere()
    return this.worldToPage(sphere.center.x + item.record.mesh.position.x, sphere.center.y + item.record.mesh.position.y)
  }

  dispose() {
    this.clear()
    this.view.detach()
    this.view.renderer.dispose()
  }

  private step(dt: number) {
    this.beforeStep?.(dt)
    const floorWorldY = this.pageToWorld({ x: 0, y: this.floorPageY }).y
    for (const item of this.hung.values()) {
      const origin = item.record.mesh.position
      for (const pin of [item.pins.left, item.pins.right]) {
        if (!pin.held) continue
        this.glide(pin, dt)
        item.cloth.movePin(pin.index, pin.at.x - origin.x, pin.at.y - origin.y)
      }
      if (item.arrived && this.hasArrived(item)) {
        item.arrived()
        item.arrived = null
      }

      item.cloth.update(dt)

      const loose = !item.pins.left.held && !item.pins.right.held
      if (loose && Number.isFinite(floorWorldY) && !item.cloth.isSleeping()) {
        const floorLocalY = floorWorldY - origin.y
        item.cloth.clampToFloor(floorLocalY)
        if (!item.landed && item.cloth.getBoundingSphere().center.y - floorLocalY < item.record.heightMeters * 0.35) {
          // On the ground the breeze would slide it about for ever; let it settle and sleep.
          item.landed = true
          item.cloth.setWind(null)
          item.cloth.setDamping(0.9)
        }
      }
    }
  }

  /** Moves a pin toward its anchor, quickly while far away and easing in, then keeps it there. */
  private glide(pin: Pin, dt: number) {
    const target = this.pageToWorld(pin.anchor())
    if (pin.attached) {
      pin.at.copy(target)
      return
    }
    const distance = pin.at.distanceTo(target)
    const travel = Math.max(0.6, distance * 4) * dt
    if (travel >= distance) {
      pin.at.copy(target)
      pin.attached = true
    } else {
      pin.at.lerp(target, travel / distance)
    }
  }

  private hasArrived(item: Hung) {
    return [item.pins.left, item.pins.right].every((pin) => !pin.held || pin.attached)
  }
}
