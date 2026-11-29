import { describe, expect, it, vi } from 'vitest'

import { EngineWorld } from '../world'
import type { EngineSystem } from '../types'

const createSystem = (
  name: string,
  overrides: Partial<EngineSystem & { fixedUpdate: (dt: number) => void }> = {}
) => {
  const { fixedUpdate, ...rest } = overrides
  const mock = fixedUpdate
    ? vi.fn((dt: number) => {
        fixedUpdate(dt)
      })
    : vi.fn()

  return {
    id: name,
    fixedUpdate: mock,
    ...rest,
  } as EngineSystem
}

describe('EngineWorld', () => {
  it('ticks systems in priority order during each step', () => {
    const world = new EngineWorld()
    const low = createSystem('low')
    const high = createSystem('high')

    world.addSystem(low, { priority: -5 })
    world.addSystem(high, { priority: 10 })

    world.step(0.02)

    expect(high.fixedUpdate!).toHaveBeenCalledWith(0.02)
    expect(low.fixedUpdate!).toHaveBeenCalledWith(0.02)
    const highOrder = (high.fixedUpdate as any).mock.invocationCallOrder[0]
    const lowOrder = (low.fixedUpdate as any).mock.invocationCallOrder[0]
    expect(highOrder).toBeLessThan(lowOrder)
  })

  it('skips non-unpauseable systems while paused', () => {
    const world = new EngineWorld()
    const paused = createSystem('paused')
    const always = createSystem('always', { allowWhilePaused: true })

    world.addSystem(paused)
    world.addSystem(always, { allowWhilePaused: true })

    world.setPaused(true)
    world.step(0.016)

    expect(always.fixedUpdate).toHaveBeenCalledTimes(1)
    expect(paused.fixedUpdate).not.toHaveBeenCalled()
  })

  it('invokes lifecycle hooks exactly once', () => {
    const world = new EngineWorld()
    const onAttach = vi.fn()
    const onDetach = vi.fn()

    const system = createSystem('lifecycle', {
      onAttach,
      onDetach,
    })

    world.addSystem(system)
    expect(onAttach).toHaveBeenCalledTimes(1)
    expect(onAttach).toHaveBeenCalledWith(world)

    world.removeSystem(system.id ?? 'lifecycle')
    expect(onDetach).toHaveBeenCalledTimes(1)
  })

  it('returns assigned id and supports removal by instance', () => {
    const world = new EngineWorld()
    const onAttach = vi.fn()
    const onDetach = vi.fn()
    const system = createSystem('instance-remove', { onAttach, onDetach })

    const id = world.addSystem(system, { priority: 1 })
    expect(typeof id).toBe('string')
    expect(onAttach).toHaveBeenCalledWith(world)

    world.removeSystemInstance(system)
    expect(onDetach).toHaveBeenCalledTimes(1)
  })
})

describe('EngineWorld removal during an update', () => {
  it('does not run fixedUpdate on a system that an earlier system removed in the same step', () => {
    const world = new EngineWorld()
    const victim = createSystem('victim')
    const remover = createSystem('remover', {
      fixedUpdate: () => world.removeSystemInstance(victim),
    })
    world.addSystem(remover, { priority: 10 })
    world.addSystem(victim, { priority: 0 })

    world.step(0.016)

    expect(victim.fixedUpdate).not.toHaveBeenCalled()
  })

  it('does not run frameUpdate on a system that an earlier system removed in the same frame', () => {
    const world = new EngineWorld()
    const victimFrame = vi.fn()
    const victim: EngineSystem = { id: 'victim', frameUpdate: victimFrame }
    const remover: EngineSystem = {
      id: 'remover',
      frameUpdate: () => world.removeSystemInstance(victim),
    }
    world.addSystem(remover, { priority: 10 })
    world.addSystem(victim, { priority: 0 })

    world.frame(0.016)

    expect(victimFrame).not.toHaveBeenCalled()
  })
})
