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
