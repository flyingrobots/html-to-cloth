import { describe, it, expect } from 'vitest'

import { EventBus } from '../bus'
import { EventIds } from '../ids'
import { EventOverlayAdapter, type EventLogEntry } from '../EventOverlayAdapter'
import { publishCollisionV2, publishRegistryEvent, publishSleep, publishWake } from '../typed'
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

describe('EventOverlayAdapter logged payloads', () => {
  // Oracle: publishCollisionV2 packs the two entity ids into u32[0] and u32[1].
  it('logs the two entity ids of a collision', () => {
    const { bus, drain } = createAdapter()
    publishCollisionV2(bus, 'fixedEnd', {
      entityAId: 7,
      entityBId: 9,
      normal: { x: 0, y: 1 },
      contact: { x: 0, y: 0 },
      depth: 0.1,
    })

    const collision = drain().find((entry) => entry.id === EventIds.CollisionV2)
    expect(collision?.payload).toEqual({ a: 7, b: 9 })
  })

  // Oracle: publishRegistryEvent packs nothing, so there is no payload to report.
  it('logs no payload for a registry event, whatever an earlier event left in the slot', () => {
    const bus = new EventBus({ capacity: 2, mailboxCapacity: 8 })
    const log: EventLogEntry[] = []
    const adapter = new EventOverlayAdapter({
      bus,
      overlay: new DebugOverlayState(),
      logSink: (batch) => log.push(...batch),
    })
    const UNRELATED_ID = 999
    // Two publishes fill the two-slot ring; the third reuses the first one's slot.
    bus.publish('frameEnd', UNRELATED_ID, (w) => {
      w.i32[0] = 1234
    })
    bus.publish('frameEnd', UNRELATED_ID, () => {})
    publishRegistryEvent(bus, 'frameEnd', 'add')

    adapter.frameUpdate()
    adapter.flush()

    const added = log.find((entry) => entry.id === EventIds.RegistryAdd)
    expect(added).toBeDefined()
    expect(added?.payload).toBeNull()
  })
})

describe('EventOverlayAdapter.discardPendingPointer', () => {
  const publishMove = (bus: EventBus, x: number, y: number) =>
    bus.publish('frameBegin', EventIds.PointerMove, (w) => {
      w.f32[0] = x
      w.f32[1] = y
    })

  const setup = () => {
    const bus = new EventBus({ capacity: 32, mailboxCapacity: 32 })
    const overlay = new DebugOverlayState()
    const log: EventLogEntry[] = []
    const adapter = new EventOverlayAdapter({ bus, overlay, logSink: (batch) => log.push(...batch) })
    return { bus, overlay, log, adapter }
  }

  it('does not apply a queued pointer move to the overlay once it has been discarded', () => {
    const { bus, overlay, adapter } = setup()
    publishMove(bus, 2, 1.5)

    adapter.discardPendingPointer()
    adapter.frameUpdate()

    expect({ x: overlay.pointer.x, y: overlay.pointer.y }).toEqual({ x: 0, y: 0 })
  })

  it('still records the discarded move in the event log', () => {
    const { bus, log, adapter } = setup()
    publishMove(bus, 2, 1.5)

    adapter.discardPendingPointer()
    adapter.flush()

    const moves = log.filter((entry) => entry.id === EventIds.PointerMove)
    expect(moves.map((entry) => entry.payload)).toEqual([{ x: 2, y: 1.5 }])
  })

  it('applies a move that arrives after the discard', () => {
    const { bus, overlay, adapter } = setup()
    publishMove(bus, 2, 1.5)
    adapter.discardPendingPointer()

    publishMove(bus, 3, 4)
    adapter.frameUpdate()

    expect({ x: overlay.pointer.x, y: overlay.pointer.y }).toEqual({ x: 3, y: 4 })
  })
})

describe('EventOverlayAdapter flush on request', () => {
  it('calls the log sink outside a bus read, so the sink may use the bus', () => {
    const bus = new EventBus({ capacity: 32, mailboxCapacity: 32 })
    const overlay = new DebugOverlayState()
    let readingDuringSink: boolean | undefined
    const adapter = new EventOverlayAdapter({
      bus,
      overlay,
      logSink: () => {
        readingDuringSink = bus._isReading()
      },
    })
    bus.publish('frameEnd', EventIds.PerfRow, (w) => {
      w.f32[0] = 16
    })
    bus.publish('immediate', EventIds.EventLogFlush, () => {})

    adapter.frameUpdate()

    expect(readingDuringSink).toBe(false)
  })
})
