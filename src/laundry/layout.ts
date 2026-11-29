/** Where cards hang on the lines. All lengths are CSS pixels inside the yard. */

export type YardShape = {
  /** Width of the yard. */
  width: number
  cardWidth: number
  /** Least space between neighbouring cards. */
  gap: number
  /** Space kept clear at each end of a rope, where the poles are. */
  margin: number
  /** How many ropes there are. */
  ropes: number
}

export type Slot = {
  rope: number
  /** Centre of the card, measured along the yard. How high it hangs is up to the rope. */
  x: number
}

/** How many cards fit side by side on one rope, with the gap between them. Never fewer than one. */
export function placesPerRope(yard: YardShape): number {
  const usable = yard.width - 2 * yard.margin
  return Math.max(1, Math.floor((usable + yard.gap) / (yard.cardWidth + yard.gap)))
}

/**
 * Every place a card can hang, rope by rope, left to right, spread evenly between the poles.
 *
 * `perRope` fixes how many places each rope has. A line that is already hung passes the number it
 * was built with, so that when the yard changes width every place slides along its own rope
 * instead of the places being dealt out afresh: closer together in a narrow yard, overlapping if
 * they must, and further apart in a wide one.
 */
export function layoutSlots(yard: YardShape, perRope = placesPerRope(yard)): Slot[] {
  const count = Math.max(1, Math.round(perRope))
  const usable = yard.width - 2 * yard.margin
  const spacing = count > 1 ? Math.max(0, usable - yard.cardWidth) / (count - 1) : 0
  const first = yard.width / 2 - (spacing * (count - 1)) / 2
  const slots: Slot[] = []
  for (let rope = 0; rope < yard.ropes; rope++) {
    for (let i = 0; i < count; i++) slots.push({ rope, x: first + spacing * i })
  }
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
