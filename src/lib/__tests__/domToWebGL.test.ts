import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three', () => {
  class Vector3 {
    constructor(public x = 0, public y = 0, public z = 0) {}
    set(x: number, y: number, z: number) {
      this.x = x
      this.y = y
      this.z = z
      return this
    }
    clone() {
      return new Vector3(this.x, this.y, this.z)
    }
  }

  class Group {
    public children: any[] = []
    public scale = new Vector3(1, 1, 1)
    add(child: any) {
      this.children.push(child)
    }
    remove(child: any) {
      this.children = this.children.filter((c) => c !== child)
    }
  }

  class Scene extends Group {}

  class PlaneGeometry {
    public parameters: any
    public attributes: any
    constructor(public width: number, public height: number, widthSegments: number, heightSegments: number) {
      this.parameters = { widthSegments, heightSegments }
      const vertexCount = (widthSegments + 1) * (heightSegments + 1)
      this.attributes = {
        position: {
          array: new Float32Array(vertexCount * 3),
        },
      }
    }
  }

  class MeshBasicMaterial {
    constructor(public config: any) {}
    dispose() {}
  }

  class Mesh {
    public position = new Vector3()
    public scale = new Vector3(1, 1, 1)
    public frustumCulled = true
    constructor(public geometry: any, public material: any) {}
  }

  class OrthographicCamera {
    public left = 0
    public right = 0
    public top = 0
    public bottom = 0
    public near = 0
    public far = 0
    public position = new Vector3()
    updateProjectionMatrix() {}
    lookAt() {}
  }

  class CanvasTexture {
    constructor(public canvas: HTMLCanvasElement) {}
    needsUpdate = false
    minFilter = 0
    magFilter = 0
    dispose() {}
  }

  class WebGLRenderer {
    public domElement: HTMLCanvasElement
    public lastSize: { width: number; height: number } | null = null
    constructor(_options: any) {
      this.domElement = document.createElement('canvas')
    }
    setPixelRatio() {}
    setSize(width: number, height: number) {
      this.lastSize = { width, height }
    }
    render() {}
    dispose() {}
  }

  return {
    Scene,
    OrthographicCamera,
    WebGLRenderer,
    PlaneGeometry,
    MeshBasicMaterial,
    Mesh,
    CanvasTexture,
    Group,
    Vector3,
    LinearFilter: 0,
    DoubleSide: 2,
  }
})

import { DOMToWebGL } from '../domToWebGL'
import { toCanonicalHeightMeters, toCanonicalWidthMeters, toCanonicalX, toCanonicalY } from '../units'

const defaultRect = (left: number, top: number, width: number, height: number): DOMRect => ({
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

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 })
  document.body.innerHTML = ''
})

describe('DOMToWebGL canonical mapping', () => {
  it('positions meshes using canonical coordinates derived from DOM rects', () => {
    const dom = new DOMToWebGL(document.body)
    const element = document.createElement('div')
    const rect = defaultRect(100, 200, 120, 60)
    element.getBoundingClientRect = () => rect
    const texture = { dispose: vi.fn() } as any

    const record = dom.createMesh(element, texture, 1)

    const expectedX = toCanonicalX(rect.left + rect.width / 2, window.innerWidth)
    const expectedY = toCanonicalY(rect.top + rect.height / 2, window.innerHeight)
    expect(record.mesh.position.x).toBeCloseTo(expectedX)
    expect(record.mesh.position.y).toBeCloseTo(expectedY)
    expect(record.widthMeters).toBeCloseTo(toCanonicalWidthMeters(rect.width, window.innerWidth))
    expect(record.heightMeters).toBeCloseTo(toCanonicalHeightMeters(rect.height, window.innerHeight))

    dom.detach()
  })

  it('updates mesh transform when DOM rect changes', () => {
    const dom = new DOMToWebGL(document.body)
    const element = document.createElement('div')
    let rect = defaultRect(50, 50, 80, 40)
    element.getBoundingClientRect = () => rect
    const record = dom.createMesh(element, {} as any, 1)

    rect = defaultRect(150, 120, 160, 80)
    dom.updateMeshTransform(element, record)

    const expectedX = toCanonicalX(rect.left + rect.width / 2, window.innerWidth)
    const expectedY = toCanonicalY(rect.top + rect.height / 2, window.innerHeight)
    expect(record.mesh.position.x).toBeCloseTo(expectedX)
    expect(record.mesh.position.y).toBeCloseTo(expectedY)

    const expectedScaleX = toCanonicalWidthMeters(rect.width, window.innerWidth) / record.baseWidthMeters
    const expectedScaleY = toCanonicalHeightMeters(rect.height, window.innerHeight) / record.baseHeightMeters
    expect(record.mesh.scale.x).toBeCloseTo(expectedScaleX)
    expect(record.mesh.scale.y).toBeCloseTo(expectedScaleY)

    dom.detach()
  })

  it('updates root group scale when resizing the viewport', () => {
    const dom = new DOMToWebGL(document.body)
    const rootGroup = (dom as any).rootGroup as { scale: { x: number; y: number } }
    expect(rootGroup.scale.x).toBe(1)
    expect(rootGroup.scale.y).toBe(1)

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 })
    dom.resize()

    expect(rootGroup.scale.x).toBe(1)
    expect(rootGroup.scale.y).toBe(1)

    dom.detach()
  })

  it('maps pointer positions into canonical space', () => {
    const dom = new DOMToWebGL(document.body)
    const canonical = dom.pointerToCanonical(600, 450)
    expect(canonical.x).toBeCloseTo(0)
    expect(canonical.y).toBeCloseTo(0)
    dom.detach()
  })

  it('treats a full-viewport element as a 4m×3m mesh at the 1024×768 baseline', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 })
    const dom = new DOMToWebGL(document.body)

    const element = document.createElement('div')
    const rect = defaultRect(0, 0, 1024, 768)
    element.getBoundingClientRect = () => rect
    const texture = { dispose: vi.fn() } as any

    const record = dom.createMesh(element, texture, 1)

    // A full-viewport element at the baseline resolution should span 4m×3m in world space
    expect(record.widthMeters).toBeCloseTo(4, 3)
    expect(record.heightMeters).toBeCloseTo(3, 3)
    // And its center should land at the world origin
    expect(record.mesh.position.x).toBeCloseTo(0, 6)
    expect(record.mesh.position.y).toBeCloseTo(0, 6)

    // The orthographic camera should frame this world slice symmetrically.
    const cam = dom.camera
    expect(cam.left).toBeCloseTo(-2, 3)
    expect(cam.right).toBeCloseTo(2, 3)
    expect(cam.top).toBeCloseTo(1.5, 3)
    expect(cam.bottom).toBeCloseTo(-1.5, 3)

    dom.detach()
  })

  it('keeps a mesh at the same world position when the page scrolls, and moves the view instead', () => {
    const setScrollY = (y: number) =>
      Object.defineProperty(window, 'scrollY', { configurable: true, value: y })
    const dom = new DOMToWebGL(document.body)
    const element = document.createElement('div')
    let scrollY = 0
    element.getBoundingClientRect = () => defaultRect(100, 500 - scrollY, 120, 60)
    const record = dom.createMesh(element, {} as any, 1)
    const before = { x: record.mesh.position.x, y: record.mesh.position.y }
    expect(dom.getViewOffset()).toEqual({ x: 0, y: 0 })

    scrollY = 256
    setScrollY(256)
    dom.updateMeshTransform(element, record)

    const offset = dom.getViewOffset()
    setScrollY(0)
    expect(record.mesh.position.x).toBe(before.x)
    expect(record.mesh.position.y).toBe(before.y)
    // Oracle: 256 px down the page is one metre down in the world (256 px per metre, +Y up).
    expect(offset).toEqual({ x: 0, y: -1 })
    dom.detach()
  })

  it('mounts the canvas in page flow, stuck to the viewport top, rather than fixed to the screen', () => {
    // A fixed canvas stays put while the browser's elastic overscroll slides the page under it. A
    // sticky anchor is part of the page, so the drawing bounces with the elements it is drawn over.
    document.body.appendChild(document.createElement('main'))
    const dom = new DOMToWebGL(document.body)

    const canvas = dom.renderer.domElement
    const anchor = canvas.parentElement as HTMLElement
    expect(anchor).not.toBe(document.body)
    expect(anchor.style.position).toBe('sticky')
    expect(anchor.style.top).toBe('0px')
    // Takes no room in the layout, yet is not an empty block that margins could collapse through.
    expect(anchor.style.height).toBe('1px')
    expect(anchor.style.marginBottom).toBe('-1px')
    expect(anchor.style.pointerEvents).toBe('none')
    // First in the page, so it sticks for the page's whole height.
    expect(document.body.firstElementChild).toBe(anchor)
    expect(canvas.style.position).toBe('absolute')

    dom.detach()
    expect(document.body.contains(anchor)).toBe(false)
    expect(document.body.contains(canvas)).toBe(false)
  })
})
