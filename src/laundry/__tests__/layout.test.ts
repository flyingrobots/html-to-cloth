import { describe, expect, it } from 'vitest'
import { chooseHanging, layoutSlots, ropeDrop, type YardShape } from '../layout'

const yard = (overrides: Partial<YardShape> = {}): YardShape => ({
  width: 1000,
  cardWidth: 200,
  gap: 20,
  margin: 50,
  ropeTops: [100, 400],
  sag: 30,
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

  it('hangs each card where its rope is, lower toward the middle', () => {
    const row = layoutSlots(yard()).filter((slot) => slot.rope === 0)
    expect(row[0].y).toBeCloseTo(100 + ropeDrop(row[0].x, 1000, 30), 10)
    expect(row[1].y).toBeGreaterThan(row[0].y)
  })

  it('drops a rope by nothing at its ends and by the sag in the middle', () => {
    expect(ropeDrop(0, 1000, 30)).toBe(0)
    expect(ropeDrop(1000, 1000, 30)).toBe(0)
    expect(ropeDrop(500, 1000, 30)).toBe(30)
    expect(ropeDrop(-50, 1000, 30)).toBe(0)
    expect(ropeDrop(10, 0, 30)).toBe(0)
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
