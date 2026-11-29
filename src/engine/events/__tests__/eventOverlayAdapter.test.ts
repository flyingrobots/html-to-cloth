import { describe, it, expect } from 'vitest'

import { EventBus } from '../bus'
import { EventIds } from '../ids'
import { EventOverlayAdapter, type EventLogEntry } from '../EventOverlayAdapter'
import { publishCollisionV2, publishSleep, publishWake } from '../typed'
import { DebugOverlayState } from '../../render/DebugOverlayState'

const createAdapter = () => {
  const bus = new EventBus({ capacity: 32, mailboxCapacity: 32 })
  const log: EventLogEntry[] = []
  const adapter = new EventOverlayAdapter({
    bus,
    overlay: new DebugOverlayState(),
    logSink: (batch) => log.push(...batch),
  })
  const drain = () => {
    adapter.frameUpdate()
    adapter.flush()
    return log
  }
  return { bus, drain }
}

// Oracle for the channel: RigidStaticSystem publishes collisions, sleeps and wakes on
// 'fixedEnd', and ClothSceneController publishes CCD hits on 'fixedEnd'.
describe('EventOverlayAdapter event log', () => {
  it('logs a collision published on fixedEnd', () => {
    const { bus, drain } = createAdapter()
    publishCollisionV2(bus, 'fixedEnd', {
      entityAId: 7,
      entityBId: 9,
      normal: { x: 0, y: 1 },
      contact: { x: 0, y: 0 },
      depth: 0.1,
    })

    expect(drain().map((entry) => entry.id)).toContain(EventIds.CollisionV2)
  })

  it('logs a sleep published on fixedEnd', () => {
    const { bus, drain } = createAdapter()
    publishSleep(bus, 'fixedEnd', { entityId: 3 })

    expect(drain().map((entry) => entry.id)).toContain(EventIds.Sleep)
  })

  it('logs a wake published on fixedEnd', () => {
    const { bus, drain } = createAdapter()
    publishWake(bus, 'fixedEnd', { entityId: 3 })

    expect(drain().map((entry) => entry.id)).toContain(EventIds.Wake)
  })

  it('logs a CCD hit published on fixedEnd', () => {
    const { bus, drain } = createAdapter()
    bus.publish('fixedEnd', EventIds.CcdHit, (w) => {
      w.f32[0] = 0.5
    })

    expect(drain().map((entry) => entry.id)).toContain(EventIds.CcdHit)
  })
})
