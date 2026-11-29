import { describe, expect, it } from 'vitest'

import { EventBus } from '../../events/bus'
import { EventIds } from '../../events/ids'
import { RigidStaticSystem, type RigidBody } from '../rigidStaticSystem'

/**
 * A fast body under CCD catches up with a slower body moving the same way. Units are metres and
 * seconds; there is no gravity and discrete pair contact is off, so only the sweep moves the body.
 */
const DT = 0.2

const makeScene = () => {
  const bus = new EventBus({ capacity: 64, mailboxCapacity: 64 })
  const system = new RigidStaticSystem({ bus, getAabbs: () => [], gravity: 0, enableDynamicPairs: false })
  system.configureCcd({ enabled: true, epsilon: 1e-4 })
  const body = (id: number, x: number, vx: number, ccd: boolean): RigidBody => ({
    id,
    center: { x, y: 0 },
    half: { x: 0.1, y: 0.1 },
    angle: 0,
    velocity: { x: vx, y: 0 },
    mass: 1,
    restitution: 0,
    friction: 0,
    ccd,
  })
  const chaser = body(1, 0, 10, true)
  const leader = body(2, 1, 5, false)
  system.addBody(chaser)
  system.addBody(leader)
  return { bus, system, chaser }
}

describe('RigidStaticSystem CCD against a moving body', () => {
  it('places the swept body where the two bodies actually meet', () => {
    const { system, chaser } = makeScene()

    system.fixedUpdate(DT)

    // Oracle: the faces start 0.8 apart and close at 10 - 5 = 5 m/s, so they meet after 0.16 s.
    // By then the chaser, moving at 10 m/s, has travelled 1.6.
    expect(chaser.center.x).toBeCloseTo(1.6, 3)
  })

  it('names the body that was hit in the collision event', () => {
    const { bus, system } = makeScene()
    const cursor = bus.subscribe('test', [{ channel: 'fixedEnd', ids: [EventIds.CollisionV2] }])

    system.fixedUpdate(DT)

    const pairs: Array<{ a: number; b: number }> = []
    cursor.read('fixedEnd', (_h, r) => pairs.push({ a: r.u32[0], b: r.u32[1] }))
    expect(pairs).toEqual([{ a: 1, b: 2 }])
  })
})
