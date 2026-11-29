import { describe, it, expect } from 'vitest'

import { EventBus } from '../bus'

describe('EventBus: backfill on first subscription', () => {
  it('delivers earlier events for every id asked for on one channel, not only the first', () => {
    const bus = new EventBus({ capacity: 16 })
    const A = 1
    const B = 2
    bus.publish('frameEnd', A, () => {})
    bus.publish('frameEnd', B, () => {})

    const cur = bus.subscribe('late', [{ channel: 'frameEnd', ids: [A, B] }])

    const ids: number[] = []
    cur.read('frameEnd', (h) => ids.push(h.id))
    expect(ids).toEqual([A, B])
  })

  it('delivers earlier events of interleaved ids in publish order', () => {
    const bus = new EventBus({ capacity: 16 })
    const A = 1
    const B = 2
    const published = [
      bus.publish('frameEnd', A, () => {}),
      bus.publish('frameEnd', B, () => {}),
      bus.publish('frameEnd', A, () => {}),
      bus.publish('frameEnd', B, () => {}),
    ]

    const cur = bus.subscribe('late', [{ channel: 'frameEnd', ids: [A, B] }])

    const seqs: number[] = []
    cur.read('frameEnd', (h) => seqs.push(h.seq))
    expect(seqs).toEqual(published)
  })
})
