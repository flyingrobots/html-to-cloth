import { describe, expect, it } from 'vitest'
import { Rope } from '../rope'

const makeRope = (overrides: Partial<ConstructorParameters<typeof Rope>[0]> = {}) =>
  new Rope({ start: { x: 0, y: 100 }, end: { x: 1000, y: 100 }, nodes: 41, slack: 1.02, ...overrides })

const longestSegment = (rope: Rope) => {
  const points = rope.points()
  let longest = 0
  for (let i = 1; i < points.length; i++) {
    longest = Math.max(longest, Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y))
  }
  return longest
}

describe('a washing line', () => {
  it('keeps its ends where they were tied', () => {
    const rope = makeRope()
    rope.setLoad('card', 0.1, 20)
    rope.settle()
    rope.displaceFree(50, -80)
    rope.step(1 / 60)
    expect(rope.pointAt(0)).toEqual({ x: 0, y: 100 })
    expect(rope.pointAt(1)).toEqual({ x: 1000, y: 100 })
  })

  it('sags under its own weight, lowest in the middle and the same on both sides', () => {
    const rope = makeRope()
    rope.settle()
    const middle = rope.pointAt(0.5)
    expect(middle.y).toBeGreaterThan(150)
    expect(middle.x).toBeCloseTo(500, 0)
    expect(rope.pointAt(0.25).y).toBeLessThan(middle.y)
    expect(rope.pointAt(0.25).y).toBeCloseTo(rope.pointAt(0.75).y, 0)
  })

  it('stretches by less than a twentieth under a heavy card', () => {
    const rope = makeRope()
    rope.setLoad('card', 0.3, 30)
    rope.settle()
    expect(longestSegment(rope)).toBeLessThan(rope.getRestLength() * 1.05)
  })

  it('comes to rest', () => {
    const rope = makeRope()
    rope.settle(8)
    const before = rope.points()
    rope.step(1 / 60)
    const after = rope.points()
    expect(Math.max(...after.map((p, i) => Math.hypot(p.x - before[i].x, p.y - before[i].y)))).toBeLessThan(0.05)
  })

  it('hangs lower where a card is pegged to it', () => {
    const bare = makeRope()
    bare.settle()
    const loaded = makeRope()
    loaded.setLoad('card', 0.2, 20)
    loaded.settle()
    expect(loaded.pointAt(0.2).y).toBeGreaterThan(bare.pointAt(0.2).y + 5)
  })

  it('rises on the far side when one side is weighed down', () => {
    const bare = makeRope()
    bare.settle()
    const loaded = makeRope()
    loaded.setLoad('card', 0.2, 20)
    loaded.settle()
    expect(loaded.pointAt(0.8).y).toBeLessThan(bare.pointAt(0.8).y - 2)
  })

  it('springs back when the card is unpegged', () => {
    const bare = makeRope()
    bare.settle(10)
    const rope = makeRope()
    rope.setLoad('card', 0.2, 20)
    rope.settle()
    rope.clearLoad('card')
    rope.settle(10)
    expect(rope.hasLoad('card')).toBe(false)
    expect(rope.pointAt(0.2).y).toBeCloseTo(bare.pointAt(0.2).y, 0)
  })

  it('replaces a load that is set again under the same name', () => {
    const once = makeRope()
    once.setLoad('card', 0.5, 20)
    once.settle()
    const twice = makeRope()
    twice.setLoad('card', 0.5, 5)
    twice.setLoad('card', 0.5, 20)
    twice.settle()
    expect(twice.pointAt(0.5).y).toBeCloseTo(once.pointAt(0.5).y, 6)
  })

  it.each([
    ['a weight of zero', 0.5, 0],
    ['a negative weight', 0.5, -3],
    ['a position that is not a number', Number.NaN, 5],
  ])('ignores %s', (_label, at, weight) => {
    const rope = makeRope()
    rope.setLoad('card', at, weight)
    expect(rope.hasLoad('card')).toBe(false)
  })

  it('swings when jolted and then hangs where it did', () => {
    const rope = makeRope()
    rope.settle(8)
    const rest = rope.pointAt(0.5)
    rope.displaceFree(-60, 0)
    expect(rope.pointAt(0.5).x).toBeCloseTo(rest.x - 60, 6)
    rope.settle(12)
    expect(rope.pointAt(0.5).x).toBeCloseTo(rest.x, 0)
    expect(rope.pointAt(0.5).y).toBeCloseTo(rest.y, 0)
  })

  it('is pushed only near the point that shoves it', () => {
    const rope = makeRope()
    rope.settle(8)
    const near = rope.pointAt(0.5)
    const far = rope.pointAt(0.9)
    rope.shove(near, 0, -20, 60)
    expect(rope.pointAt(0.5).y).toBeCloseTo(near.y - 20, 6)
    expect(rope.pointAt(0.9)).toEqual(far)
  })

  it('is dragged sideways where something pulls on it, and not at its ends', () => {
    const rope = makeRope()
    rope.settle(8)
    const rest = rope.pointAt(0.5)
    for (let i = 0; i < 30; i++) {
      rope.pull(0.5, 60_000, 0, 1 / 60)
      rope.step(1 / 60)
    }
    // One point drags the whole rope with it, so even a hard pull moves it only a little.
    expect(rope.pointAt(0.5).x).toBeGreaterThan(rest.x + 1)
    rope.pull(0, 4000, 4000, 1 / 60)
    rope.pull(1, 4000, 4000, 1 / 60)
    expect(rope.pointAt(0)).toEqual({ x: 0, y: 100 })
    expect(rope.pointAt(1)).toEqual({ x: 1000, y: 100 })
  })

  it('keeps its shape and its load when its ends are tied closer together', () => {
    const rope = makeRope()
    rope.setLoad('card', 0.3, 20)
    rope.settle(8)
    const before = rope.pointAt(0.3)

    rope.retie({ x: 0, y: 100 }, { x: 600, y: 100 })

    expect(rope.pointAt(0)).toEqual({ x: 0, y: 100 })
    expect(rope.pointAt(1)).toEqual({ x: 600, y: 100 })
    expect(rope.hasLoad('card')).toBe(true)
    // At once, the same point is the same height and proportionally as far along.
    expect(rope.pointAt(0.3).x).toBeCloseTo(before.x * 0.6, 6)
    expect(rope.pointAt(0.3).y).toBeCloseTo(before.y, 6)
    expect(rope.getRestLength()).toBeCloseTo((600 * 1.02) / 40, 6)
  })

  it('does not jump when its ends are retied: it moves no faster than before', () => {
    const rope = makeRope()
    rope.settle(8)
    rope.retie({ x: 0, y: 100 }, { x: 900, y: 100 })
    const before = rope.points()
    rope.step(1 / 60)
    const after = rope.points()
    expect(Math.max(...after.map((p, i) => Math.hypot(p.x - before[i].x, p.y - before[i].y)))).toBeLessThan(3)
  })

  it('follows an end that is tied higher', () => {
    const rope = makeRope()
    rope.settle(8)
    rope.retie({ x: 0, y: 100 }, { x: 1000, y: 40 })
    rope.settle(8)
    expect(rope.pointAt(1)).toEqual({ x: 1000, y: 40 })
    expect(rope.pointAt(0.9).y).toBeLessThan(rope.pointAt(0.1).y)
  })

  it('reports a point between two nodes on the straight line between them', () => {
    const rope = makeRope({ nodes: 3, slack: 1 })
    expect(rope.pointAt(0.25)).toEqual({ x: 250, y: 100 })
    expect(rope.pointAt(-1)).toEqual({ x: 0, y: 100 })
    expect(rope.pointAt(2)).toEqual({ x: 1000, y: 100 })
  })
})
