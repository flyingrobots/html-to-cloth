import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'

const domMocks = {
  capture: vi.fn(),
  createMesh: vi.fn(),
  addMesh: vi.fn(),
  removeMesh: vi.fn(),
  disposeMesh: vi.fn(),
  updateMeshTransform: vi.fn(),
  resize: vi.fn(),
  render: vi.fn(),
  pointerToCanonical: vi.fn((x: number, y: number) => ({ x: x / 100, y: y / 100 })),
  detach: vi.fn(),
  rendererDispose: vi.fn(),
  sceneAdd: vi.fn(),
  sceneRemove: vi.fn(),
  instances: [] as any[],
}

const poolMocks = {
  prepare: vi.fn(),
  mount: vi.fn(),
  getRecord: vi.fn(),
  recycle: vi.fn(),
  resetGeometry: vi.fn(),
  destroy: vi.fn(),
  instances: [] as any[],
}

const collisionMocks = {
  addStaticBody: vi.fn(),
  removeStaticBody: vi.fn(),
  apply: vi.fn(),
  setViewportDimensions: vi.fn(),
  refresh: vi.fn(),
  clear: vi.fn(),
}

const simulationRunnerMocks = {
  update: vi.fn(),
  stepOnce: vi.fn(),
  setRealTime: vi.fn(),
  setSubsteps: vi.fn(),
  setPaused: vi.fn(),
  frame: vi.fn(),
  instances: [] as any[],
}

const simulationSystemMocks = {
  addBody: vi.fn(),
  removeBody: vi.fn(),
  notifyPointer: vi.fn(),
  queueWarmStart: vi.fn(),
  queueSleepConfiguration: vi.fn(),
  clear: vi.fn(),
  getSnapshot: vi.fn(() => ({ bodies: [] })),
  instances: [] as any[],
}

const clothMocks = {
  instances: [] as any[],
  applyImpulse: vi.fn(),
}

const recordMap = new Map<HTMLElement, any>()

vi.mock('../domToWebGL', () => {
  class MockDOMToWebGL {
    constructor(public container: HTMLElement) {
      domMocks.instances.push(this)
    }

    captureElement = domMocks.capture
    createMesh = domMocks.createMesh
    addMesh = domMocks.addMesh
    removeMesh = domMocks.removeMesh
    disposeMesh = domMocks.disposeMesh
    updateMeshTransform = domMocks.updateMeshTransform
    resize = domMocks.resize
    render = domMocks.render
    renderer = { dispose: vi.fn(() => domMocks.rendererDispose()) }
    detach = vi.fn(() => domMocks.detach())
    scene = {
      add: vi.fn((object: THREE.Object3D) => domMocks.sceneAdd(object)),
      remove: vi.fn((object: THREE.Object3D) => domMocks.sceneRemove(object)),
    } as unknown as THREE.Scene

    pointerToCanonical(x: number, y: number) {
      return domMocks.pointerToCanonical(x, y)
    }

    getViewportPixels() {
      return { width: 1200, height: 900 }
    }

    getViewportMeters() {
      return { width: 1, height: 1 }
    }
  }

  return { DOMToWebGL: MockDOMToWebGL }
})

vi.mock('../elementPool', () => {
  class MockElementPool {
    constructor() {
      poolMocks.instances.push(this)
    }

    prepare = vi.fn(async (element: HTMLElement, segments = 24) => {
      const existing = recordMap.get(element)
      if (existing && existing.segments === segments) {
        return
      }
      poolMocks.prepare(element, segments)
      const geometry = new THREE.PlaneGeometry(1, 1, 1, 1)
      const material = new THREE.MeshBasicMaterial()
      const mesh = new THREE.Mesh(geometry, material)
      const initialPositions = new Float32Array((geometry.attributes.position.array as Float32Array).slice())
      recordMap.set(element, {
        mesh,
        baseWidthMeters: 1,
        baseHeightMeters: 1,
        widthMeters: 1,
        heightMeters: 1,
        texture: {} as THREE.Texture,
        initialPositions,
        segments,
      })
    })

    mount = vi.fn((element: HTMLElement) => poolMocks.mount(element))
    getRecord = vi.fn((element: HTMLElement) => {
      poolMocks.getRecord(element)
      return recordMap.get(element)
    })
    recycle = vi.fn((element: HTMLElement) => poolMocks.recycle(element))
    resetGeometry = vi.fn((element: HTMLElement) => poolMocks.resetGeometry(element))
    destroy = vi.fn(() => poolMocks.destroy())
  }

  return { ElementPool: MockElementPool }
})

vi.mock('../collisionSystem', () => {
  class MockCollisionSystem {
    addStaticBody = vi.fn((element: HTMLElement) => collisionMocks.addStaticBody(element))
    removeStaticBody = vi.fn((element: HTMLElement) => collisionMocks.removeStaticBody(element))
    apply = vi.fn(() => collisionMocks.apply())
    setViewportDimensions = vi.fn((w: number, h: number) => collisionMocks.setViewportDimensions(w, h))
    refresh = vi.fn(() => collisionMocks.refresh())
    clear = vi.fn(() => collisionMocks.clear())
    getStaticAABBs = vi.fn(() => [])
    addStaticBox = vi.fn()
    clearStaticBoxes = vi.fn()
  }

  return { CollisionSystem: MockCollisionSystem }
})

vi.mock('../../engine/simulationRunner', () => {
  class MockSimulationRunner {
    constructor() {
      simulationRunnerMocks.instances.push(this)
    }

    update = vi.fn((dt: number) => simulationRunnerMocks.update(dt))
    stepOnce = vi.fn(() => simulationRunnerMocks.stepOnce())
    setRealTime = vi.fn((value: boolean) => simulationRunnerMocks.setRealTime(value))
    setSubsteps = vi.fn((value: number) => simulationRunnerMocks.setSubsteps(value))
    frame = vi.fn((dt: number) => simulationRunnerMocks.frame(dt))
    getEngine = vi.fn(() => ({
      setPaused: simulationRunnerMocks.setPaused,
      frame: simulationRunnerMocks.frame,
    }))
  }

  return { SimulationRunner: MockSimulationRunner }
})

vi.mock('../../engine/systems/simulationSystem', () => {
  class MockSimulationSystem {
    public id = `simulation-mock-${simulationSystemMocks.instances.length + 1}`

    constructor() {
      simulationSystemMocks.instances.push(this)
    }

    addBody = vi.fn((body: any, options?: any) => simulationSystemMocks.addBody(body, options))
    removeBody = vi.fn((id: string) => simulationSystemMocks.removeBody(id))
    notifyPointer = vi.fn((point: THREE.Vector2) => simulationSystemMocks.notifyPointer(point))
    queueWarmStart = vi.fn((id: string, config: any) => simulationSystemMocks.queueWarmStart(id, config))
    queueSleepConfiguration = vi.fn((id: string, config: any) =>
      simulationSystemMocks.queueSleepConfiguration(id, config)
    )
    clear = vi.fn(() => simulationSystemMocks.clear())
    getSnapshot = vi.fn(() => simulationSystemMocks.getSnapshot())
  }

  return { SimulationSystem: MockSimulationSystem }
})

vi.mock('../clothPhysics', () => {
  class MockClothPhysics {
    public pinTopEdge = vi.fn()
    public pinBottomEdge = vi.fn()
    public pinCorners = vi.fn()
    public addTurbulence = vi.fn()
    public releaseAllPins = vi.fn()
    public releasePinsExcept = vi.fn()
    public getTopCornerIndices = vi.fn(() => [0, 1])
    public poke = vi.fn()
    public update = vi.fn()
    public applyPointForce = vi.fn()
    public applyImpulse = vi.fn((point: THREE.Vector2, force: THREE.Vector2, radius: number) =>
      clothMocks.applyImpulse(point, force, radius)
    )
    public isOffscreen = vi.fn(() => false)
    public wake = vi.fn()
    public wakeIfPointInside = vi.fn()
    public setGravity = vi.fn()
    public setConstraintIterations = vi.fn()
    public setSubsteps = vi.fn()
    public relaxConstraints = vi.fn()
    public setSleepThresholds = vi.fn()
    public isSleeping = vi.fn(() => false)
    public getPinnedVertexPositions = vi.fn(() => [])

    constructor(public mesh: THREE.Mesh) {
      clothMocks.instances.push(this)
    }
  }

  return { ClothPhysics: MockClothPhysics }
})

import { ClothSceneController } from '../clothSceneController'
import { createSceneBoundary } from '../sceneBoundary'

const getSimulationRunner = () => {
  const instance = simulationRunnerMocks.instances.at(-1)
  if (!instance) {
    throw new Error('Simulation runner instance not found')
  }
  return instance as {
    update: ReturnType<typeof vi.fn>
    stepOnce: ReturnType<typeof vi.fn>
    setRealTime: ReturnType<typeof vi.fn>
    setSubsteps: ReturnType<typeof vi.fn>
    setPaused: ReturnType<typeof vi.fn>
  }
}

const getSimulationSystem = () => {
  const instance = simulationSystemMocks.instances.at(-1)
  if (!instance) {
    throw new Error('Simulation system instance not found')
  }
  return instance as {
    addBody: ReturnType<typeof vi.fn>
    removeBody: ReturnType<typeof vi.fn>
    notifyPointer: ReturnType<typeof vi.fn>
    queueWarmStart: ReturnType<typeof vi.fn>
    queueSleepConfiguration: ReturnType<typeof vi.fn>
    clear: ReturnType<typeof vi.fn>
    getSnapshot: ReturnType<typeof vi.fn>
  }
}

const resetSpies = () => {
  domMocks.capture.mockReset()
  domMocks.createMesh.mockReset()
  domMocks.addMesh.mockReset()
  domMocks.removeMesh.mockReset()
  domMocks.disposeMesh.mockReset()
  domMocks.updateMeshTransform.mockReset()
  domMocks.resize.mockReset()
  domMocks.render.mockReset()
  domMocks.pointerToCanonical.mockClear()
  domMocks.detach.mockReset()
  domMocks.rendererDispose.mockReset()
  domMocks.sceneAdd.mockReset()
  domMocks.sceneRemove.mockReset()
  domMocks.instances.length = 0

  poolMocks.prepare.mockReset()
  poolMocks.mount.mockReset()
  poolMocks.getRecord.mockReset()
  poolMocks.recycle.mockReset()
  poolMocks.resetGeometry.mockReset()
  poolMocks.destroy.mockReset()
  poolMocks.instances.length = 0

  collisionMocks.addStaticBody.mockReset()
  collisionMocks.removeStaticBody.mockReset()
  collisionMocks.apply.mockReset()
  collisionMocks.setViewportDimensions.mockReset()
  collisionMocks.refresh.mockReset()
  collisionMocks.clear.mockReset()

  simulationRunnerMocks.update.mockReset()
  simulationRunnerMocks.stepOnce.mockReset()
  simulationRunnerMocks.setRealTime.mockReset()
  simulationRunnerMocks.setSubsteps.mockReset()
  simulationRunnerMocks.setPaused.mockReset()
  simulationRunnerMocks.frame.mockReset()
  simulationRunnerMocks.instances.length = 0

  simulationSystemMocks.addBody.mockReset()
  simulationSystemMocks.removeBody.mockReset()
  simulationSystemMocks.notifyPointer.mockReset()
  simulationSystemMocks.queueWarmStart.mockReset()
  simulationSystemMocks.queueSleepConfiguration.mockReset()
  simulationSystemMocks.clear.mockReset()
  simulationSystemMocks.getSnapshot.mockReset()
  simulationSystemMocks.getSnapshot.mockImplementation(() => ({ bodies: [] }))
  simulationSystemMocks.instances.length = 0

  clothMocks.instances.length = 0
  clothMocks.applyImpulse.mockReset()
  recordMap.clear()
}

let rafSpy: vi.SpyInstance<number, [FrameRequestCallback]>
let cafSpy: vi.SpyInstance<void, [number]>

beforeAll(() => {
  if (typeof (globalThis as any).PointerEvent === 'undefined') {
    ;(globalThis as any).PointerEvent = MouseEvent as unknown as typeof PointerEvent
  }
})

beforeEach(() => {
  resetSpies()
  vi.useFakeTimers()
  rafSpy = vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1 as any)
  cafSpy = vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {})
  document.body.innerHTML = `
    <main class="demo">
      <h1>Tactile demo</h1>
      <button id="cta" class="cloth-enabled">Peel Back</button>
    </main>
  `
  ;(document.getElementById('cta') as HTMLElement).getBoundingClientRect = () => ({
    left: 100,
    top: 200,
    right: 220,
    bottom: 260,
    width: 120,
    height: 60,
    x: 100,
    y: 200,
    toJSON() {},
  })
})

afterEach(() => {
  rafSpy.mockRestore()
  cafSpy.mockRestore()
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('ClothSceneController DOM integration', () => {
  it('captures cloth-enabled elements, mounts meshes, and leaves DOM visible until activation', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const clothElements = Array.from(document.querySelectorAll<HTMLElement>('.cloth-enabled'))

    expect(clothElements).toHaveLength(1)
    expect(poolMocks.prepare).toHaveBeenCalledTimes(1)
    expect(poolMocks.mount).toHaveBeenCalledTimes(1)
    clothElements.forEach((el) => {
      // DOM remains visible until the element is activated; opacity is
      // only set to 0 on click.
      expect(el.style.opacity).toBe('')
    })

    expect(collisionMocks.setViewportDimensions).toHaveBeenCalledWith(1200, 900)

    webgl.dispose()
  })

  it('refreshes meshes and collision bounds on scroll/resize', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const initialSetCalls = collisionMocks.setViewportDimensions.mock.calls.length
    window.dispatchEvent(new Event('resize'))
    expect(domMocks.resize).toHaveBeenCalled()
    // Allow for multiple callers to adjust viewport dims; we only require
    // that resize leads to at least one additional call.
    expect(collisionMocks.setViewportDimensions.mock.calls.length).toBeGreaterThan(initialSetCalls)

    window.dispatchEvent(new Event('scroll'))
    expect(domMocks.updateMeshTransform).toHaveBeenCalled()

    webgl.dispose()
  })

  it('activates cloth on click and routes pointer events through the simulation system', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const simulation = getSimulationSystem()

    const button = document.getElementById('cta') as HTMLElement
    button.dispatchEvent(new MouseEvent('click'))

    expect(clothMocks.instances).toHaveLength(1)
    expect(simulation.addBody).toHaveBeenCalledTimes(1)
    const [, options] = simulation.addBody.mock.calls[0]
    expect(options?.warmStart).toBeDefined()
    expect(options?.sleep).toMatchObject({ frameThreshold: expect.any(Number) })

    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 500, clientY: 400 }))
    expect(simulation.notifyPointer).toHaveBeenCalled()

    webgl.dispose()
  })

  it('applies default impulse radius based on mesh width', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const simulation = getSimulationSystem()

    const button = document.getElementById('cta') as HTMLElement
    button.dispatchEvent(new MouseEvent('click'))

    const adapter = simulation.addBody.mock.calls[0][0]
    const cloth = clothMocks.instances[0]
    const pointer = (webgl as any).pointer as any

    pointer.previous.set(0, 0)
    pointer.position.set(0.2, 0.1)
    pointer.velocity.set(0.2, 0.1)
    pointer.needsImpulse = true

    cloth.applyImpulse.mockReset()
    const initialVelocity = pointer.velocity.clone()
    adapter.update(0.016)

    expect(cloth.applyImpulse).toHaveBeenCalledTimes(1)
    const [, force, radius] = cloth.applyImpulse.mock.calls[0]
    // Default radius scaled to base/12 to keep impulses sane across sizes
    expect(radius).toBeCloseTo(0.08333333333333333)
    // A swipe this fast (0.22 m in one event) is capped at a 0.003 m shove along the same direction.
    expect(force.length()).toBeCloseTo(0.003, 5)
    expect(force.x / force.y).toBeCloseTo(initialVelocity.x / initialVelocity.y)

    webgl.dispose()
  })

  it('passes a gentle pointer move through to the cloth unchanged', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const simulation = getSimulationSystem()
    const button = document.getElementById('cta') as HTMLElement
    button.dispatchEvent(new MouseEvent('click'))
    const adapter = simulation.addBody.mock.calls[0][0]
    const cloth = clothMocks.instances[0]
    const pointer = (webgl as any).pointer as any

    pointer.position.set(0.002, 0.001)
    pointer.velocity.set(0.002, 0.001)
    pointer.needsImpulse = true
    cloth.applyImpulse.mockReset()
    adapter.update(0.016)

    const [, force] = cloth.applyImpulse.mock.calls[0]
    expect(force.x).toBeCloseTo(0.002, 5)
    expect(force.y).toBeCloseTo(0.001, 5)

    webgl.dispose()
  })

  it('honors per-element impulse tuning via data attributes', async () => {
    const button = document.getElementById('cta') as HTMLElement
    button.dataset.clothImpulseRadius = '0.9'
    button.dataset.clothImpulseStrength = '1.5'

    const webgl = new ClothSceneController()
    await webgl.init()

    const simulation = getSimulationSystem()

    button.dispatchEvent(new MouseEvent('click'))
    const adapter = simulation.addBody.mock.calls[0][0]
    const cloth = clothMocks.instances[0]
    const pointer = (webgl as any).pointer as any

    pointer.previous.set(0, 0)
    pointer.position.set(0.3, 0.2)
    pointer.velocity.set(0.3, 0.2)
    pointer.needsImpulse = true

    cloth.applyImpulse.mockReset()
    const datasetVelocity = pointer.velocity.clone()
    adapter.update(0.016)

    const [, force, radius] = cloth.applyImpulse.mock.calls[0]
    expect(radius).toBeCloseTo(0.9)
    // The 0.003 m shove cap applies first; the element's strength of 1.5 then scales it.
    expect(force.length()).toBeCloseTo(0.003 * 1.5, 5)
    expect(force.x / force.y).toBeCloseTo(datasetVelocity.x / datasetVelocity.y)

    webgl.dispose()
  })

  it('returns cloth to dormant state after it falls offscreen', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const simulation = getSimulationSystem()

    const button = document.getElementById('cta') as HTMLElement
    button.dispatchEvent(new MouseEvent('click'))

    expect(simulation.addBody).toHaveBeenCalledTimes(1)
    const adapter = simulation.addBody.mock.calls[0][0]
    const cloth = clothMocks.instances[0]

    cloth.isOffscreen = vi.fn().mockReturnValue(true)
    adapter.update(0.016)

    expect(poolMocks.recycle).toHaveBeenCalledWith(button)
    expect(poolMocks.resetGeometry).toHaveBeenCalledWith(button)
    expect(poolMocks.mount).toHaveBeenCalledWith(button)
    expect(simulation.removeBody).toHaveBeenCalled()

    simulation.addBody.mockClear()

    button.dispatchEvent(new MouseEvent('click'))
    expect(simulation.addBody).toHaveBeenCalledTimes(1)
    expect(clothMocks.instances.length).toBe(2)

    webgl.dispose()
  })

  it('steps physics using fixed substeps when stepping manually', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const simulation = getSimulationRunner()
    simulation.stepOnce.mockClear()

    ;(webgl as any).setSubsteps(3)
    expect(simulation.setSubsteps).toHaveBeenCalledWith(3)

    ;(webgl as any).stepOnce()
    expect(simulation.stepOnce).toHaveBeenCalledTimes(1)

    webgl.dispose()
  })

  it('initializes static collision bodies and ticks the simulation when only rigid-static elements are present', async () => {
    // Override the default DOM to contain only a rigid-static element and no cloth-enabled buttons.
    document.body.innerHTML = `
      <main class="demo">
        <textarea id="floor" class="rigid-static"></textarea>
      </main>
    `

    const webgl = new ClothSceneController()
    await webgl.init()

    // Static collision body should be registered from the DOM.
    expect(collisionMocks.addStaticBody).toHaveBeenCalledTimes(1)

    // Simulation runner should have been ticked at least once via the animate loop.
    const runner = getSimulationRunner()
    expect(runner.update).toHaveBeenCalled()

    webgl.dispose()
  })

  it('does not turn marked elements inside debug UI into cloth or static bodies', async () => {
    // docs/adr/0001-debug-ui-is-outside-the-simulation.md
    const panel = document.createElement('div')
    panel.setAttribute('data-physics-ignore', '')
    panel.innerHTML = '<button id="panel-cloth" class="cloth-enabled">Pause</button><textarea id="panel-floor" class="rigid-static"></textarea>'
    document.body.appendChild(panel)

    const webgl = new ClothSceneController()
    await webgl.init()

    const prepared = poolMocks.prepare.mock.calls.map((call) => (call[0] as HTMLElement).id)
    expect(prepared).toEqual(['cta'])
    const statics = collisionMocks.addStaticBody.mock.calls.map((call) => (call[0] as HTMLElement).id)
    expect(statics).not.toContain('panel-floor')

    webgl.dispose()
  })

  it('ignores the pointer while it is over debug UI, so panels never push or wake the simulation', async () => {
    // The application tells the controller what else is outside the scene (here, a portal).
    const webgl = new ClothSceneController({ sceneBoundary: createSceneBoundary({ ignore: ['[data-portal]'] }) })
    await webgl.init()
    const pointer = (webgl as any).pointer as { active: boolean; needsImpulse: boolean }
    const simulation = getSimulationSystem()
    // Two kinds of debug UI: an element carrying the marker, and one the application named.
    const panel = document.createElement('div')
    panel.setAttribute('data-physics-ignore', '')
    const portal = document.createElement('div')
    portal.setAttribute('data-portal', 'true')
    const button = document.createElement('button')
    portal.appendChild(button)
    document.body.append(panel, portal)

    // Move over the page first, so there is live pointer state to drop.
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, clientY: 200 }))
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 260, clientY: 220 }))
    expect(pointer.active).toBe(true)
    simulation.notifyPointer.mockClear()

    for (const target of [panel, button]) {
      target.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 240, bubbles: true }))
      target.dispatchEvent(new PointerEvent('pointermove', { clientX: 360, clientY: 260, bubbles: true }))
      target.dispatchEvent(new PointerEvent('pointerup', { clientX: 360, clientY: 260, bubbles: true }))
    }

    expect(simulation.notifyPointer).not.toHaveBeenCalled()
    expect(pointer.active).toBe(false)
    expect(pointer.needsImpulse).toBe(false)

    webgl.dispose()
  })

  it('does not activate a cloth element when the click lands on debug UI inside it', async () => {
    // docs/adr/0001-debug-ui-is-outside-the-simulation.md
    const webgl = new ClothSceneController()
    await webgl.init()
    const cta = document.getElementById('cta') as HTMLElement
    const control = document.createElement('span')
    control.setAttribute('data-physics-ignore', '')
    cta.appendChild(control)

    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    control.dispatchEvent(click)

    expect(clothMocks.instances).toHaveLength(0)
    // The control keeps its own default behaviour.
    expect(click.defaultPrevented).toBe(false)

    webgl.dispose()
  })

  it('still activates a cloth element when the click lands on ordinary content inside it', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()
    const cta = document.getElementById('cta') as HTMLElement
    const label = document.createElement('span')
    cta.appendChild(label)

    label.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    expect(clothMocks.instances).toHaveLength(1)

    webgl.dispose()
  })

  it('drops a static body on resync once its element is outside the scene, and restores it when it returns', async () => {
    // docs/adr/0001-debug-ui-is-outside-the-simulation.md
    document.body.innerHTML = '<main class="demo"><textarea id="floor" class="rigid-static"></textarea></main>'
    const floor = document.getElementById('floor') as HTMLElement
    const webgl = new ClothSceneController()
    await webgl.init()
    const addedSinceClear = () => collisionMocks.addStaticBody.mock.calls.map((call) => (call[0] as HTMLElement).id)

    collisionMocks.addStaticBody.mockClear()
    collisionMocks.clear.mockClear()
    floor.setAttribute('data-physics-ignore', '')
    webgl.resyncStaticDomBodies()

    // Every static body was dropped and the floor, now outside the scene, was not added back.
    expect(collisionMocks.clear).toHaveBeenCalledTimes(1)
    expect(addedSinceClear()).toEqual([])

    floor.removeAttribute('data-physics-ignore')
    webgl.resyncStaticDomBodies()

    expect(addedSinceClear()).toEqual(['floor'])

    webgl.dispose()
  })

  it('does not run a rigid-body pick when the pointer is released over debug UI', async () => {
    // docs/adr/0001-debug-ui-is-outside-the-simulation.md
    const webgl = new ClothSceneController()
    await webgl.init()
    const pickAt = vi.spyOn(webgl.getPhysicsSystem()!, 'pickAt')
    const panel = document.createElement('div')
    panel.setAttribute('data-physics-ignore', '')
    document.body.appendChild(panel)

    panel.dispatchEvent(new PointerEvent('pointerup', { clientX: 300, clientY: 240, bubbles: true }))
    expect(pickAt).not.toHaveBeenCalled()

    // A release over the page itself still picks.
    document.body.dispatchEvent(new PointerEvent('pointerup', { clientX: 300, clientY: 240, bubbles: true }))
    expect(pickAt).toHaveBeenCalledTimes(1)

    webgl.dispose()
  })

  it('resets pointer state and geometry before activating a cloth body', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, clientY: 200 }))
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 260, clientY: 220 }))

    const pointer = (webgl as any).pointer as { active: boolean; needsImpulse: boolean; velocity: THREE.Vector2 }
    expect(pointer.active).toBe(true)
    expect(pointer.needsImpulse).toBe(true)

    poolMocks.resetGeometry.mockClear()
    const button = document.getElementById('cta') as HTMLElement
    button.dispatchEvent(new MouseEvent('click'))

    expect(poolMocks.resetGeometry).toHaveBeenCalledWith(button)
    expect(pointer.active).toBe(false)
    expect(pointer.needsImpulse).toBe(false)
    expect(pointer.velocity.lengthSq()).toBe(0)

    webgl.dispose()
  })

  it('applies configured pin mode and gravity to newly activated cloth', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    ;(webgl as any).setPinMode('corners')
    ;(webgl as any).setGravity(14)

    const button = document.getElementById('cta') as HTMLElement
    button.dispatchEvent(new MouseEvent('click'))

    const cloth = clothMocks.instances.at(-1) as any
    expect(cloth.pinCorners).toHaveBeenCalled()
    expect(cloth.setGravity).toHaveBeenCalled()
    const gravityArg = cloth.setGravity.mock.calls.at(-1)?.[0] as THREE.Vector3
    expect(gravityArg.y).toBeCloseTo(-14)

    const simulation = getSimulationSystem()
    simulation.queueWarmStart.mockClear()
    ;(webgl as any).setPinMode('bottom')
    expect(simulation.queueWarmStart).toHaveBeenCalled()

    webgl.dispose()
  })

  it('clears pending release pin timers on dispose', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const button = document.getElementById('cta') as HTMLElement
    button.dispatchEvent(new MouseEvent('click'))

    const cloth = clothMocks.instances.at(-1) as any
    expect(cloth.releaseAllPins).not.toHaveBeenCalled()

    webgl.dispose()
    vi.runAllTimers()

    expect(cloth.releaseAllPins).not.toHaveBeenCalled()
  })

  it('rebuilds meshes when tessellation segments change', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    poolMocks.prepare.mockClear()
    poolMocks.mount.mockClear()

    await (webgl as any).setTessellationSegments(12)

    const button = document.getElementById('cta') as HTMLElement
    // Auto tessellation scales with element size; ensure it stays within [6, 12]
    const calledSegments = poolMocks.prepare.mock.calls[0][1]
    expect(calledSegments).toBeGreaterThanOrEqual(6)
    expect(calledSegments).toBeLessThanOrEqual(12)
    expect(poolMocks.mount).toHaveBeenCalledWith(button)

    webgl.dispose()
  })

  it('updates constraint iterations for active cloth bodies', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const button = document.getElementById('cta') as HTMLElement
    button.dispatchEvent(new MouseEvent('click'))

    const cloth = clothMocks.instances.at(-1) as any
    cloth.setConstraintIterations.mockClear()

    ;(webgl as any).setConstraintIterations(8)

    expect(cloth.setConstraintIterations).toHaveBeenCalledWith(8)

    webgl.dispose()
  })

  it('sizes the pointer gizmo to the radius that the nearest active cloth is pushed with', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()
    const state = (webgl as any).getOverlayState?.()

    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, clientY: 150 }))
    // Oracle: with no active cloth the default radius applies, 0.12 m.
    expect(state.pointerRadius).toBeCloseTo(0.12, 6)

    const button = document.getElementById('cta') as HTMLElement
    // This element asks for its own pointer radius, so the gizmo must show that, not the default.
    button.dataset.clothImpulseRadius = '0.05'
    button.dispatchEvent(new MouseEvent('click'))
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 210, clientY: 160 }))

    expect(state.pointerRadius).toBeCloseTo(0.05, 6)

    webgl.dispose()
  })

  it('keeps the overlay pointer cleared when the pointer leaves before the next frame is drawn', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()
    const state = webgl.getOverlayState()!

    // The move is also queued on the event bus for the overlay to pick up on the next frame.
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, clientY: 150 }))
    window.dispatchEvent(new Event('pointerleave'))
    // Draw a frame, which is when the queued move would be applied.
    webgl.refreshOverlayDebug()

    expect({ x: state.pointer.x, y: state.pointer.y }).toEqual({ x: 0, y: 0 })

    webgl.dispose()
  })

  it('returns the pointer gizmo to the default radius on the next frame after its cloth falls offscreen', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()
    const state = webgl.getOverlayState()!
    const button = document.getElementById('cta') as HTMLElement
    button.dataset.clothImpulseRadius = '0.05'
    button.dispatchEvent(new MouseEvent('click'))
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 210, clientY: 160 }))
    expect(state.pointerRadius).toBeCloseTo(0.05, 6)

    // The cloth falls offscreen and stops being active; the pointer does not move again.
    const adapter = getSimulationSystem().addBody.mock.calls[0][0]
    clothMocks.instances[0].isOffscreen = vi.fn().mockReturnValue(true)
    adapter.update(0.016)
    // Run the next animation frame the controller scheduled.
    const nextFrame = rafSpy.mock.calls.at(-1)![0]
    nextFrame(0)

    // Oracle: with no active cloth the default radius applies, 0.12 m.
    expect(state.pointerRadius).toBeCloseTo(0.12, 6)

    webgl.dispose()
  })

  it('updates overlay pointer state on pointer move and resets on leave', async () => {
    const webgl = new ClothSceneController()
    await webgl.init()

    const state = (webgl as any).getOverlayState?.()
    expect(state).toBeTruthy()
    expect(state.pointer.x).toBe(0)
    expect(state.pointer.y).toBe(0)

    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, clientY: 150 }))
    expect(state.pointer.x).not.toBe(0)
    expect(state.pointer.y).not.toBe(0)

    window.dispatchEvent(new Event('pointerleave'))
    expect(state.pointer.x).toBe(0)
    expect(state.pointer.y).toBe(0)

    webgl.dispose()
  })
})
