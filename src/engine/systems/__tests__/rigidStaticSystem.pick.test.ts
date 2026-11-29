import { describe, it, expect } from 'vitest'
import { RigidStaticSystem, type RigidBody } from '../rigidStaticSystem'
import { EventBus } from '../../events/bus'
import { EventIds } from '../../events/ids'

function makeSystem() {
  const bus = new EventBus({ capacity: 64, mailboxCapacity: 64 })
  const sys = new RigidStaticSystem({ bus, getAabbs: () => [], gravity: 0 })
  const body: RigidBody = {
    id: 7,
    center: { x: 0, y: 0 },
    half: { x: 0.1, y: 0.1 },
    angle: 0,
    velocity: { x: 0, y: 0 },
    restitution: 0.2,
    friction: 0.5,
  }
  sys.addBody(body)
  const cursor = bus.subscribe('test', [{ channel: 'frameEnd', ids: [EventIds.Pick] }])
  const readPicks = () => {
    const picks: Array<{ entityId: number; x: number; y: number }> = []
    cursor.read('frameEnd', (_h, r) => {
      picks.push({ entityId: r.u32[0], x: r.f32[0], y: r.f32[1] })
    })
    return picks
  }
  return { sys, readPicks }
}

describe('RigidStaticSystem.pickAt', () => {
  it('publishes a Pick event naming the body under the point', () => {
    const { sys, readPicks } = makeSystem()

    sys.pickAt({ x: 0.05, y: -0.05 })

    const picks = readPicks()
    expect(picks).toHaveLength(1)
    expect(picks[0].entityId).toBe(7)
    expect(picks[0].x).toBeCloseTo(0.05)
    expect(picks[0].y).toBeCloseTo(-0.05)
  })

  it('publishes nothing when no body is under the point', () => {
    const { sys, readPicks } = makeSystem()

    sys.pickAt({ x: 0.5, y: 0.5 })

    expect(readPicks()).toHaveLength(0)
  })
})
