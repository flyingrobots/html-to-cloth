/** Where cards hang on the lines. All lengths are CSS pixels inside the yard. */

export type YardShape = {
  /** Width of the yard. */
  width: number
  cardWidth: number
  /** Least space between neighbouring cards. */
  gap: number
  /** Space kept clear at each end of a rope, where the poles are. */
  margin: number
  /** Height of each rope's ends, measured down from the top of the yard. */
  ropeTops: readonly number[]
  /** How far the middle of a rope hangs below its ends. */
  sag: number
}

export type Slot = {
  rope: number
  /** Centre of the card. */
  x: number
  /** Where the rope is at `x`: the card's top edge hangs here. */
  y: number
}

/** Height of a sagging rope at `x`, measured down from its ends. A parabola is close enough. */
export function ropeDrop(x: number, width: number, sag: number): number {
  if (width <= 0) return 0
  const t = Math.min(1, Math.max(0, x / width))
  return sag * 4 * t * (1 - t)
}

/** Every place a card can hang, rope by rope, left to right. Each rope always offers one place. */
export function layoutSlots(yard: YardShape): Slot[] {
  const usable = yard.width - 2 * yard.margin
  const perRope = Math.max(1, Math.floor((usable + yard.gap) / (yard.cardWidth + yard.gap)))
  const spacing = perRope > 1 ? Math.max(yard.cardWidth, (usable - yard.cardWidth) / (perRope - 1)) : 0
  const first = yard.width / 2 - (spacing * (perRope - 1)) / 2
  const slots: Slot[] = []
  yard.ropeTops.forEach((top, rope) => {
    for (let i = 0; i < perRope; i++) {
      const x = first + spacing * i
      slots.push({ rope, x, y: top + ropeDrop(x, yard.width, yard.sag) })
    }
  })
  return slots
}

export type Hanging<Person, House> = {
  /** What goes on the line, in slot order: house cards first, then people, oldest first. */
  onLine: Array<{ kind: 'house'; card: House } | { kind: 'person'; card: Person; index: number }>
  /** How many of the oldest people did not fit and wait in the basket. */
  inBasket: number
}

/**
 * Chooses what hangs. The newest signatures always get a place; the house cards (the instructions)
 * take whatever places are left, so they give way as the book fills. `reserve` keeps places free,
 * for a card that is about to arrive.
 */
export function chooseHanging<Person, House>(
  people: readonly Person[],
  house: readonly House[],
  slotCount: number,
  reserve = 0
): Hanging<Person, House> {
  const places = Math.max(0, slotCount - reserve)
  const shown = Math.min(people.length, places)
  const firstShown = people.length - shown
  const houseShown = Math.min(house.length, places - shown)
  return {
    onLine: [
      ...house.slice(0, houseShown).map((card) => ({ kind: 'house' as const, card })),
      ...people.slice(firstShown).map((card, offset) => ({ kind: 'person' as const, card, index: firstShown + offset })),
    ],
    inBasket: firstShown,
  }
}
