import { describe, expect, it } from 'vitest'
import { chooseHanging, layoutSlots, placesPerRope, type YardShape } from '../layout'

const yard = (overrides: Partial<YardShape> = {}): YardShape => ({
  width: 1000,
  cardWidth: 200,
  gap: 20,
  margin: 50,
  ropes: 2,
  ...overrides,
})

describe('where cards hang', () => {
  it('fits as many cards on each rope as the width allows', () => {
    // 900 usable: four cards of 200 with three gaps of 20 is 860; five would need 1080.
    const slots = layoutSlots(yard())
    expect(slots.filter((slot) => slot.rope === 0)).toHaveLength(4)
    expect(slots.filter((slot) => slot.rope === 1)).toHaveLength(4)
  })

  it('keeps every card clear of the poles and of its neighbours', () => {
    const shape = yard()
    const row = layoutSlots(shape).filter((slot) => slot.rope === 0)
    expect(row[0].x - shape.cardWidth / 2).toBeGreaterThanOrEqual(shape.margin)
    expect(row.at(-1)!.x + shape.cardWidth / 2).toBeLessThanOrEqual(shape.width - shape.margin)
    for (let i = 1; i < row.length; i++) {
      expect(row[i].x - row[i - 1].x).toBeGreaterThanOrEqual(shape.cardWidth + shape.gap)
    }
  })

  it('centres the cards on the yard', () => {
    const row = layoutSlots(yard()).filter((slot) => slot.rope === 0)
    expect((row[0].x + row.at(-1)!.x) / 2).toBeCloseTo(500, 10)
  })

  it('still offers one place per rope when the yard is narrower than a card', () => {
    const slots = layoutSlots(yard({ width: 150 }))
    expect(slots).toHaveLength(2)
    expect(slots[0].x).toBe(75)
  })

  it('keeps a fixed number of places per rope inside the poles when the yard gets narrow', () => {
    const shape = yard({ width: 600 })
    expect(placesPerRope(shape)).toBe(2)
    const row = layoutSlots(shape, 4).filter((slot) => slot.rope === 0)
    expect(row).toHaveLength(4)
    expect(row[0].x - shape.cardWidth / 2).toBeCloseTo(shape.margin, 10)
    expect(row.at(-1)!.x + shape.cardWidth / 2).toBeCloseTo(shape.width - shape.margin, 10)
    expect(row[1].x).toBeGreaterThan(row[0].x)
  })

  it('slides every place smoothly as the yard changes width, never jumping or changing rope', () => {
    let previous = layoutSlots(yard({ width: 1400 }), 4)
    for (let width = 1399; width >= 200; width--) {
      const now = layoutSlots(yard({ width }), 4)
      now.forEach((slot, index) => {
        expect(slot.rope).toBe(previous[index].rope)
        expect(Math.abs(slot.x - previous[index].x)).toBeLessThanOrEqual(1)
      })
      previous = now
    }
  })

  it('stacks the places on one spot when the yard is narrower than a card', () => {
    const slots = layoutSlots(yard({ width: 150 }), 3)
    expect(slots).toHaveLength(6)
    expect(new Set(slots.map((slot) => slot.x))).toEqual(new Set([75]))
  })
})

describe('what goes on the line', () => {
  const house = ['h1', 'h2', 'h3']

  it('hangs only the house cards when nobody has signed', () => {
    const { onLine, inBasket } = chooseHanging([], house, 8)
    expect(onLine.map((item) => item.card)).toEqual(['h1', 'h2', 'h3'])
    expect(inBasket).toBe(0)
  })

  it('puts people after the house cards, oldest first', () => {
    const { onLine } = chooseHanging(['a', 'b'], house, 8)
    expect(onLine.map((item) => item.card)).toEqual(['h1', 'h2', 'h3', 'a', 'b'])
  })

  it('gives house cards up before any person', () => {
    const { onLine, inBasket } = chooseHanging(['a', 'b', 'c', 'd'], house, 5)
    expect(onLine.map((item) => item.card)).toEqual(['h1', 'a', 'b', 'c', 'd'])
    expect(inBasket).toBe(0)
  })

  it('sends the oldest people to the basket when there are more people than places', () => {
    const { onLine, inBasket } = chooseHanging(['a', 'b', 'c', 'd', 'e'], house, 3)
    expect(onLine).toEqual([
      { kind: 'person', card: 'c', index: 2 },
      { kind: 'person', card: 'd', index: 3 },
      { kind: 'person', card: 'e', index: 4 },
    ])
    expect(inBasket).toBe(2)
  })

  it('keeps reserved places free', () => {
    const { onLine, inBasket } = chooseHanging(['a', 'b', 'c'], house, 3, 1)
    expect(onLine.map((item) => item.card)).toEqual(['b', 'c'])
    expect(inBasket).toBe(1)
  })

  it('hangs nothing when there are no places', () => {
    expect(chooseHanging(['a'], house, 0)).toEqual({ onLine: [], inBasket: 1 })
  })
})
