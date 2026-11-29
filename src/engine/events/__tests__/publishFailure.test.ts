import { describe, it, expect } from 'vitest'

import { EventBus } from '../bus'

describe('EventBus: a publish whose pack callback throws', () => {
  it('does not deliver the half-written event to subscribers', () => {
    const bus = new EventBus({ capacity: 8 })
    const ID = 1
    const cur = bus.subscribe('S', [{ channel: 'frameEnd', ids: [ID] }])

    bus.publish('frameEnd', ID, (w) => {
      w.f32[0] = 5
      throw new Error('pack failed')
    })

    const seen: number[] = []
    cur.read('frameEnd', (h) => seen.push(h.seq))
    expect(seen).toEqual([])
  })

  it('still delivers the events published before and after the failed one', () => {
    const bus = new EventBus({ capacity: 8 })
    const ID = 1
    const cur = bus.subscribe('S', [{ channel: 'frameEnd', ids: [ID] }])

    const before = bus.publish('frameEnd', ID, () => {})
    bus.publish('frameEnd', ID, () => {
      throw new Error('pack failed')
    })
    const after = bus.publish('frameEnd', ID, () => {})

    const seen: number[] = []
    cur.read('frameEnd', (h) => seen.push(h.seq))
    expect(seen).toEqual([before, after])
  })
})

describe('EventBus: a subscriber that arrives after a failed publish', () => {
  const ID = 1
  const failingPublish = (bus: EventBus) =>
    bus.publish('frameEnd', ID, () => {
      throw new Error('pack failed')
    })

  it('does not lose an earlier event to the failed one when its mailbox is small', () => {
    const bus = new EventBus({ capacity: 8, mailboxCapacity: 2 })
    const first = bus.publish('frameEnd', ID, () => {})
    const second = bus.publish('frameEnd', ID, () => {})
    failingPublish(bus)

    const late = bus.subscribe('late', [{ channel: 'frameEnd', ids: [ID] }])

    const seen: number[] = []
    late.read('frameEnd', (h) => seen.push(h.seq))
    expect(seen).toEqual([first, second])
  })

  it('does not count the failed event as a tombstone drop', () => {
    const bus = new EventBus({ capacity: 8 })
    failingPublish(bus)

    const late = bus.subscribe('late', [{ channel: 'frameEnd', ids: [ID] }])
    late.read('frameEnd', () => {})

    expect(bus.metrics().drops.tombstone).toBe(0)
  })

  it('does not spend a read limit on the failed event', () => {
    const bus = new EventBus({ capacity: 8 })
    failingPublish(bus)
    const valid = bus.publish('frameEnd', ID, () => {})

    const late = bus.subscribe('late', [{ channel: 'frameEnd', ids: [ID] }])

    const seen: number[] = []
    late.read('frameEnd', (h) => seen.push(h.seq), 1)
    expect(seen).toEqual([valid])
  })
})
