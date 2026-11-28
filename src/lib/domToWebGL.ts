import * as THREE from 'three'
import {
  PX_PER_METER,
  fromPointerToCanonical,
  toCanonicalHeightMeters,
  toCanonicalWidthMeters,
  toCanonicalX,
  toCanonicalY,
  viewOffsetMeters,
} from './units'
import { WorldBody } from './WorldBody'
import { ensureHtml2CanvasInterception, restoreHtml2CanvasInterception } from './h2cInterception'

export type DOMMeshRecord = {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  baseWidthMeters: number
  baseHeightMeters: number
  widthMeters: number
  heightMeters: number
  texture: THREE.Texture
  initialPositions: Float32Array
  segments: number
  worldBody: WorldBody
}

export type DOMToWebGLOptions = {}

export class DOMToWebGL {
  public scene: THREE.Scene
  public camera: THREE.OrthographicCamera
  public renderer: THREE.WebGLRenderer
  private rootGroup: THREE.Group

  private container: HTMLElement
  private html2canvasRef: typeof import('html2canvas')['default'] | null = null
  /** Sticky element at the page top that the canvas hangs from; see the constructor. */
  private anchor: HTMLDivElement
  private viewportWidth: number
  private viewportHeight: number

  constructor(container: HTMLElement, _options: DOMToWebGLOptions = {}) {
    this.container = container
    this.scene = new THREE.Scene()
    this.camera = new THREE.OrthographicCamera()
    const mode = (import.meta as any)?.env?.MODE
    if (mode === 'test') {
      const canvas = document.createElement('canvas')
      const fakeRenderer: Partial<THREE.WebGLRenderer> = {
        domElement: canvas as any,
        setPixelRatio: () => {},
        setSize: () => {},
        render: () => {},
        dispose: () => {},
      }
      ;(fakeRenderer.domElement as any).style = {} as any
      this.renderer = fakeRenderer as THREE.WebGLRenderer
    } else {
      this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true })
    }

    const { width, height } = this.getViewportSize()
    this.viewportWidth = width
    this.viewportHeight = height

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setSize(this.viewportWidth, this.viewportHeight)
    const style = (this.renderer.domElement as any).style ?? ((this.renderer.domElement as any).style = {})
    style.position = 'absolute'
    style.top = '0'
    style.left = '0'
    style.pointerEvents = 'none'
    style.width = '100vw'
    style.height = '100vh'

    // The canvas hangs from a sticky anchor at the top of the page instead of being
    // `position: fixed`. Both keep it over the viewport while scrolling, but a fixed canvas stays
    // put during the browser's elastic overscroll while the page slides under it; the anchor is
    // part of the page, so the drawing bounces with the elements it is drawn over.
    this.anchor = document.createElement('div')
    this.anchor.dataset.clothStage = ''
    Object.assign(this.anchor.style, {
      position: 'sticky',
      top: '0px',
      left: '0px',
      width: '0px',
      // One pixel tall with the pixel taken back: an empty zero-height block would let the page's
      // top margin collapse through it and push it (and the canvas) down from the page top.
      height: '1px',
      marginBottom: '-1px',
      pointerEvents: 'none',
      // Layering: above page DOM but below the debug Drawer (zIndex 2100 in App).
      zIndex: '1000',
    })
    this.anchor.appendChild(this.renderer.domElement)

    this.rootGroup = new THREE.Group()
    this.scene.add(this.rootGroup)

    this.updateCamera()
    this.attach()
  }

  attach() {
    if (!this.anchor.contains(this.renderer.domElement)) {
      this.anchor.appendChild(this.renderer.domElement)
    }
    // First in the container, so the anchor sticks for the container's whole height.
    if (this.container.firstChild !== this.anchor) {
      this.container.insertBefore(this.anchor, this.container.firstChild)
    }
  }

  detach() {
    this.anchor.remove()
    this.renderer.domElement.remove()
    // Restore global monkey patches to be a good citizen during hot reloads/tests.
    try { restoreHtml2CanvasInterception() } catch { /* no-op */ }
  }

  resize() {
    const { width, height } = this.getViewportSize()
    this.viewportWidth = width
    this.viewportHeight = height
    this.renderer.setSize(this.viewportWidth, this.viewportHeight)
    this.updateCamera()
  }

  render() {
    this.renderer.render(this.scene, this.camera)
  }

  async captureElement(element: HTMLElement) {
    const html2canvas = await this.ensureHtml2Canvas()
    try { ensureHtml2CanvasInterception() } catch { /* no-op */ }

    // Ensure the element is visible during capture to avoid transparent textures
    const prev = {
      visibility: element.style.visibility,
      opacity: element.style.opacity,
    }
    element.style.visibility = element.style.visibility || 'visible'
    element.style.opacity = element.style.opacity || '1'
    let canvas: HTMLCanvasElement
    try {
      canvas = await html2canvas(element, {
        backgroundColor: null,
      scale: window.devicePixelRatio,
      logging: false,
      useCORS: true,
    })
    } finally {
      element.style.visibility = prev.visibility
      element.style.opacity = prev.opacity
    }

    const texture = new THREE.CanvasTexture(canvas)
    texture.needsUpdate = true
    texture.minFilter = THREE.LinearFilter
    texture.magFilter = THREE.LinearFilter

    return texture
  }

  createMesh(element: HTMLElement, texture: THREE.Texture, segments = 24): DOMMeshRecord {
    const rect = element.getBoundingClientRect()
    const widthMeters = toCanonicalWidthMeters(rect.width, this.viewportWidth)
    const heightMeters = toCanonicalHeightMeters(rect.height, this.viewportHeight)
    // `segments` counts cells along the long side; the short side gets proportionally fewer so
    // cells stay roughly square and the cloth folds equally well in both directions.
    const aspect = widthMeters > 0 && heightMeters > 0 ? widthMeters / heightMeters : 1
    const widthSegments = aspect >= 1 ? segments : Math.max(2, Math.round(segments * aspect))
    const heightSegments = aspect >= 1 ? Math.max(2, Math.round(segments / aspect)) : segments
    const geometry = new THREE.PlaneGeometry(widthMeters, heightMeters, widthSegments, heightSegments)

    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      side: THREE.DoubleSide,
    })

    const mesh = new THREE.Mesh(geometry, material)
    const obj = mesh as unknown as { userData?: Record<string, unknown> }
    obj.userData = { ...(obj.userData || {}), isStatic: true, isCloth: false }
    mesh.frustumCulled = false
    // Establish world transform via WorldBody so simulation can remain in model space
    const [px, py, pz] = this.domPositionToWorld(rect)
    const worldBody = new WorldBody({ id: element.id || null, mesh })
    worldBody.setPositionComponents(px, py, pz)
    worldBody.setScaleComponents(1, 1, 1)
    worldBody.applyToMesh()

    const positions = mesh.geometry.attributes.position
    const initialPositions = new Float32Array(positions.array as Float32Array)

    return {
      mesh,
      baseWidthMeters: widthMeters,
      baseHeightMeters: heightMeters,
      widthMeters,
      heightMeters,
      texture,
      initialPositions,
      segments,
      worldBody,
    }
  }

  addMesh(mesh: THREE.Object3D) {
    this.rootGroup.add(mesh)
  }

  removeMesh(mesh: THREE.Object3D) {
    this.rootGroup.remove(mesh)
  }

  updateMeshTransform(element: HTMLElement, record: DOMMeshRecord) {
    const rect = element.getBoundingClientRect()
    const [px, py, pz] = this.domPositionToWorld(rect)

    const widthMeters = toCanonicalWidthMeters(rect.width, this.viewportWidth)
    const heightMeters = toCanonicalHeightMeters(rect.height, this.viewportHeight)
    const scaleX = widthMeters / (record.baseWidthMeters || 1)
    const scaleY = heightMeters / (record.baseHeightMeters || 1)
    record.worldBody.setPositionComponents(px, py, pz)
    record.worldBody.setScaleComponents(scaleX, scaleY, 1)
    record.worldBody.applyToMesh()
    record.widthMeters = widthMeters
    record.heightMeters = heightMeters
  }

  disposeMesh(record: DOMMeshRecord) {
    record.mesh.geometry.dispose()
    record.mesh.material.dispose()
    record.texture.dispose()
  }

  /** Where the viewport centre sits in world space; the renderer pans the camera by this. */
  getViewOffset() {
    return viewOffsetMeters()
  }

  getViewportPixels() {
    return {
      width: this.viewportWidth,
      height: this.viewportHeight,
    }
  }

  private getViewportSize() {
    // Use innerWidth/innerHeight consistently to avoid shifts when visualViewport changes (e.g., scrollbar, pinch).
    const width = typeof window !== 'undefined' ? window.innerWidth : 0
    const height = typeof window !== 'undefined' ? window.innerHeight : 0
    return { width, height }
  }

  pointerToCanonical(clientX: number, clientY: number) {
    // Prefer camera-unproject mapping to respect zoom/position, but fall back
    // to pure viewport mapping if three is partially mocked in tests.
    const ndcX = (clientX / this.viewportWidth) * 2 - 1
    const ndcY = -(clientY / this.viewportHeight) * 2 + 1
    const vecUnknown = new THREE.Vector3(ndcX, ndcY, 0) as unknown
    const maybeUnproject = (vecUnknown as { unproject?: (cam: THREE.Camera) => void }).unproject
    if (typeof maybeUnproject === 'function') {
      maybeUnproject.call(vecUnknown as THREE.Vector3, this.camera)
      const v = vecUnknown as THREE.Vector3
      return { x: v.x, y: v.y }
    }
    // Fallback: viewport→world mapping without the camera.
    const point = fromPointerToCanonical(clientX, clientY, this.viewportWidth, this.viewportHeight)
    const view = viewOffsetMeters()
    return { x: point.x + view.x, y: point.y + view.y }
  }

  private updateCamera() {
    const widthMeters = this.viewportWidth / PX_PER_METER
    const heightMeters = this.viewportHeight / PX_PER_METER
    this.camera.left = -widthMeters / 2
    this.camera.right = widthMeters / 2
    this.camera.top = heightMeters / 2
    this.camera.bottom = -heightMeters / 2
    this.camera.near = -1000
    this.camera.far = 1000
    this.camera.position.set(0, 0, 500)
    this.camera.lookAt(new THREE.Vector3(0, 0, 0))
    this.camera.updateProjectionMatrix()
  }

  private domPositionToWorld(rect: DOMRect): [number, number, number] {
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    const view = viewOffsetMeters()
    const x = toCanonicalX(centerX, this.viewportWidth) + view.x
    const y = toCanonicalY(centerY, this.viewportHeight) + view.y
    return [x, y, 0]
  }

  private async ensureHtml2Canvas() {
    if (this.html2canvasRef) return this.html2canvasRef
    const module = await import('html2canvas')
    this.html2canvasRef = module.default
    return this.html2canvasRef
  }
}
