import './laundry.css'
import {
  DATA_ELEMENT_ID,
  copyFileName,
  nextCopySource,
  parseGuestbookText,
  sign,
  type Entry,
  type Guestbook,
} from './guestbook'
import { chooseHanging, layoutSlots, type Slot, type YardShape } from './layout'
import { Rope, type Point } from './rope'
import { LaundryScene, type Anchor, type ClothReport, type Side } from './scene'
import { WindowMotion } from './windowMotion'
import { PX_PER_METER } from '../lib/units'

declare global {
  interface Window {
    /** The file's own source, kept by an inline script in the built single file. */
    __LAUNDRY_SOURCE__?: unknown
    /** For the end-to-end check: what the cloth is doing, and a way to shake it without a real window drag. */
    __laundry?: {
      cloths: () => ClothReport[]
      /** Each rope's nodes, in page pixels. */
      ropes: () => Point[][]
      jolt: (dx: number, dy: number) => void
      ready: () => boolean
    }
  }
}

type HouseCard = { title: string; text: string }

const HOUSE_CARDS: readonly HouseCard[] = [
  { title: 'This card is HTML', text: 'Every card on the line is a real page element, captured and turned into cloth.' },
  { title: 'Shake the window', text: 'Drag this browser window around your screen and watch the line.' },
  { title: 'Unclip a peg', text: 'Click a peg and the card hangs by one corner. Click both and it falls.' },
]

const CARD_WIDTH = 220
/** The pegs grip a little inside the corners, so the top edge hangs slack between them. */
const PEG_SPREAD = 0.9
/** Height of each rope's ends, measured down from the top of the yard. */
const ROPE_TOPS = [60, 310] as const
/** Rope length over the distance between the poles: a little spare, so it sags. */
const ROPE_SLACK = 1.001
/** What one peg's share of a card weighs, in rope-node masses. */
const PEG_WEIGHT = 4
/** How much of a swinging card's sideways pull reaches the rope. */
const TUG = 0.5

function element<T extends HTMLElement>(id: string, kind: new () => T): T {
  const found = document.getElementById(id)
  if (!(found instanceof kind)) throw new Error(`The page is missing #${id}.`)
  return found
}

const yard = element('yard', HTMLElement)
const ropesSvg = document.getElementById('ropes')
const cardsLayer = element('cards', HTMLDivElement)
const pegsLayer = element('pegs', HTMLDivElement)
const form = element('sign-card', HTMLFormElement)
const nameInput = element('sign-name', HTMLInputElement)
const noteInput = element('sign-note', HTMLInputElement)
const signError = element('sign-error', HTMLParagraphElement)
const passPanel = element('pass', HTMLDivElement)
const passButton = element('pass-button', HTMLButtonElement)
const passNote = element('pass-note', HTMLParagraphElement)
const status = element('status', HTMLParagraphElement)
const tally = element('tally', HTMLParagraphElement)
const ledgerList = element('ledger-list', HTMLOListElement)
const ledgerEmpty = element('ledger-empty', HTMLParagraphElement)
const rehangButton = element('rehang', HTMLButtonElement)
const grass = element('grass', HTMLElement)
const basketCount = element('basket-count', HTMLSpanElement)

let book: Guestbook = parseGuestbookText(document.getElementById(DATA_ELEMENT_ID)?.textContent ?? '')
let hasSigned = false
let scene: LaundryScene | null = null
/** Bumped by every rebuild so a slower, older one stops when it notices. */
let generation = 0
let ready = false
/** A card's place on the line. The object is shared with the card's anchors, so moving the slot moves the pins. */
type Place = { card: HTMLElement; slot: Slot }
const placed = new Map<string, Place>()
type Peg = { button: HTMLButtonElement; id: string; side: Side; place: Place }
let pegs: Peg[] = []
let ropes: Rope[] = []
let ropePaths: SVGPathElement[] = []

const prefersStillness = window.matchMedia('(prefers-reduced-motion: reduce)').matches

function today(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function text(tag: 'p' | 'span', className: string, content: string) {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = content
  return node
}

function personCardContent(entry: Entry, index: number): HTMLElement[] {
  return [
    text('p', 'card__name', entry.name),
    text('p', 'card__note', entry.note),
    text('p', 'card__meta', `No. ${index + 1} · ${entry.day}`),
  ]
}

function yardShape(): YardShape {
  return {
    width: yard.clientWidth,
    cardWidth: CARD_WIDTH,
    gap: 26,
    margin: 34,
    ropes: ROPE_TOPS.length,
  }
}

function yardOrigin(): Point {
  const rect = yard.getBoundingClientRect()
  return { x: rect.left + window.scrollX, y: rect.top + window.scrollY }
}

/** Hangs the ropes afresh between the poles, with nothing on them. */
function buildRopes() {
  const width = yard.clientWidth
  ropes = ROPE_TOPS.map((top) => {
    const rope = new Rope({
      start: { x: 0, y: top },
      end: { x: width, y: top },
      nodes: Math.max(12, Math.round(width / 40)),
      slack: ROPE_SLACK,
      breeze: 40,
    })
    rope.settle(3)
    return rope
  })
  ropePaths = ropes.map(() => document.createElementNS('http://www.w3.org/2000/svg', 'path'))
  ropesSvg?.replaceChildren(...ropePaths)
}

/** How far along its rope a slot's peg grips: a little inside the card's corner. */
function pegPosition(slot: Slot, side: Side): number {
  const half = (CARD_WIDTH * PEG_SPREAD) / 2
  return (slot.x + (side === 'left' ? -half : half)) / Math.max(1, yard.clientWidth)
}

/** Where a peg is on the rope right now, in yard pixels. */
function pegPoint(slot: Slot, side: Side): Point {
  return ropes[slot.rope].pointAt(pegPosition(slot, side))
}

/** The anchor for one of a card's pins: wherever its peg on the rope currently is. */
function anchorFor(place: Place, side: Side): Anchor {
  return () => {
    const origin = yardOrigin()
    const point = pegPoint(place.slot, side)
    return { x: origin.x + point.x, y: origin.y + point.y }
  }
}

function anchorsFor(place: Place): Record<Side, Anchor> {
  return { left: anchorFor(place, 'left'), right: anchorFor(place, 'right') }
}

function drawRopes() {
  ropes.forEach((rope, index) => {
    const d = rope
      .points()
      .map((point, i) => `${i === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
      .join(' ')
    ropePaths[index]?.setAttribute('d', d)
  })
}

function positionPegs() {
  for (const peg of pegs) {
    const point = pegPoint(peg.place.slot, peg.side)
    peg.button.style.left = `${point.x.toFixed(1)}px`
    peg.button.style.top = `${point.y.toFixed(1)}px`
  }
}

function loadName(id: string, side: Side) {
  return `${id}:${side}`
}

/** Puts a card's HTML under its place on the rope, where the capture will find it. */
function placeCard(card: HTMLElement, slot: Slot) {
  const top = Math.max(pegPoint(slot, 'left').y, pegPoint(slot, 'right').y)
  card.style.left = `${slot.x - CARD_WIDTH / 2}px`
  card.style.top = `${top}px`
}

function addPegs(id: string, label: string, place: Place) {
  let open = 0
  for (const side of ['left', 'right'] as const) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'peg'
    button.dataset.card = id
    button.dataset.side = side
    button.setAttribute('aria-label', `Unclip the ${side} peg of ${label}`)
    button.addEventListener('click', () => {
      if (!scene || button.disabled) return
      scene.release(id, side)
      // The rope carries that much less, and lifts.
      ropes[place.slot.rope].clearLoad(loadName(id, side))
      button.disabled = true
      button.classList.add('peg--open')
      open += 1
      const sentence = open === 2 ? `${label} is in the grass.` : `${label} is hanging by one peg.`
      status.textContent = sentence.charAt(0).toUpperCase() + sentence.slice(1)
    })
    pegsLayer.append(button)
    pegs.push({ button, id, side, place })
    ropes[place.slot.rope].setLoad(loadName(id, side), pegPosition(place.slot, side), PEG_WEIGHT)
  }
  positionPegs()
}

function plan() {
  const slots = layoutSlots(yardShape())
  // Until this reader signs, one place stays free for their card.
  const hanging = chooseHanging(book.entries, HOUSE_CARDS, slots.length, hasSigned ? 0 : 1)
  return { slots, hanging }
}

function describe() {
  const people = book.entries.length
  if (people === 0) {
    tally.textContent = 'Nobody has signed this file yet. You would be the first.'
  } else {
    const who = people === 1 ? '1 person has signed' : `${people} people have signed`
    const copy = book.copies === 0 ? 'This is the original file' : `This is copy ${book.copies}`
    tally.textContent = `${who}. ${copy}, and no server has ever seen it.`
  }
  ledgerEmpty.hidden = people > 0
  ledgerList.replaceChildren(
    ...book.entries.map((entry) => {
      const item = document.createElement('li')
      item.append(text('span', 'ledger__who', entry.name))
      if (entry.note) item.append(` — ${entry.note} `)
      else item.append(' ')
      item.append(text('span', 'ledger__day', entry.day))
      return item
    })
  )
}

function setFloor() {
  const rect = grass.getBoundingClientRect()
  // A little above the turf, so a fallen card lies in a heap among the blades rather than vanishing.
  scene?.setFloor(rect.top + window.scrollY - 8)
}

/** Hangs one card's cloth and hides the HTML it was made from. Leaves the HTML showing if that fails. */
async function clothify(id: string, source: HTMLElement, place: Place): Promise<boolean> {
  if (!scene) return false
  try {
    await scene.hang(id, source, anchorsFor(place))
    return true
  } catch (error) {
    console.error(error)
    status.textContent = 'This browser could not turn the cards into cloth, so they stay as plain HTML.'
    return false
  }
}

/** Builds every card on the line from the guestbook, as HTML first and then as cloth. */
async function rebuild() {
  const mine = ++generation
  ready = false
  const { slots, hanging } = plan()
  scene?.clear()
  placed.clear()
  cardsLayer.replaceChildren()
  pegsLayer.replaceChildren()
  pegs = []
  buildRopes()
  drawRopes()
  describe()
  basketCount.textContent =
    hanging.inBasket === 0 ? '' : hanging.inBasket === 1 ? '1 earlier card' : `${hanging.inBasket} earlier cards`

  const jobs = hanging.onLine.map((item, position) => {
    const slot = slots[position]
    const card = document.createElement('article')
    let id: string
    let label: string
    if (item.kind === 'house') {
      id = `h${position}`
      label = `the card “${item.card.title}”`
      card.className = 'card card--house'
      card.append(text('p', 'card__name', item.card.title), text('p', 'card__note', item.card.text))
    } else {
      id = `p${item.index}`
      label = `${item.card.name}’s card`
      card.className = hasSigned && item.index === book.entries.length - 1 ? 'card card--form' : 'card'
      card.append(...personCardContent(item.card, item.index))
    }
    card.dataset.id = id
    placeCard(card, slot)
    cardsLayer.append(card)
    const place: Place = { card, slot }
    placed.set(id, place)
    return { id, label, place }
  })

  for (const job of jobs) {
    if (mine !== generation) return
    if (await clothify(job.id, job.place.card, job.place)) {
      if (mine !== generation) return
      job.place.card.classList.add('is-cloth')
      addPegs(job.id, job.label, job.place)
    }
  }
  if (mine === generation) ready = true
}

/** Places for everything on the line now, plus one for a card that is still to come. */
function slotsForWhatHangs(): Slot[] {
  return layoutSlots(yardShape(), placed.size + (hasSigned ? 0 : 1))
}

/**
 * After the window changes size. Nothing is rebuilt: the ropes are retied to where the poles now
 * are, each card keeps its turn on the line and travels to wherever that place has moved, and
 * whatever was unclipped stays unclipped. A narrower yard hangs the cards closer together.
 */
function reflow() {
  const width = yard.clientWidth
  ropes.forEach((rope, index) => rope.retie({ x: 0, y: ROPE_TOPS[index] }, { x: width, y: ROPE_TOPS[index] }))
  const slots = slotsForWhatHangs()
  let position = 0
  for (const [id, place] of placed) {
    const slot = slots[position++]
    if (!slot) continue
    // A place that moved a long way is travelled to; a small shift, as while the window edge is
    // being dragged, is simply followed.
    const far = slot.rope !== place.slot.rope || Math.abs(slot.x - place.slot.x) > 40
    place.slot = slot
    if (place.card !== form) placeCard(place.card, slot)
    if (far) scene?.reglide(id)
  }
  // A peg may now grip a different spot, or a different rope.
  for (const peg of pegs) {
    const name = loadName(peg.id, peg.side)
    for (const rope of ropes) rope.clearLoad(name)
    if (peg.button.disabled) continue
    ropes[peg.place.slot.rope].setLoad(name, pegPosition(peg.place.slot, peg.side), PEG_WEIGHT)
  }
  if (!scene) for (const rope of ropes) rope.settle(3)
  drawRopes()
  positionPegs()
}

async function handleSign(event: SubmitEvent) {
  event.preventDefault()
  if (hasSigned) return
  const result = sign(book, nameInput.value, noteInput.value, today(new Date()))
  if (!result.ok) {
    signError.hidden = false
    nameInput.focus()
    return
  }
  book = result.book
  hasSigned = true
  const index = book.entries.length - 1
  const id = `p${index}`
  const label = `${result.entry.name}’s card`

  // The form becomes the card: same element, same box, the fields replaced by what was typed.
  form.replaceChildren(...personCardContent(result.entry, index))
  describe()

  // The next free place: after everything already on the line.
  const slot = layoutSlots(yardShape(), placed.size + 1)[placed.size]
  // The form stands in as the card until it arrives; the pins already aim at its place on the rope.
  const place: Place | null = slot === undefined ? null : { card: form, slot }
  // Registered before it flies, so a resize during the flight moves its place like any other.
  if (place) placed.set(id, place)
  const flew = place !== null && (await clothify(id, form, place))
  if (!flew || !scene || place === null) {
    placed.delete(id)
    form.hidden = true
    passPanel.hidden = false
    await rebuild()
    return
  }

  form.classList.add('is-cloth')
  status.textContent = 'Up it goes.'
  await scene.whenArrived(id)
  // From here on the card has an ordinary place on the line, so a later rebuild can find it.
  const card = document.createElement('article')
  card.className = 'card card--form is-cloth'
  card.dataset.id = id
  card.append(...personCardContent(result.entry, index))
  place.card = card
  placeCard(card, place.slot)
  cardsLayer.append(card)
  addPegs(id, label, place)
  form.hidden = true
  passPanel.hidden = false
  status.textContent = ''
  passButton.focus({ preventScroll: true })
}

function passItOn() {
  const source = window.__LAUNDRY_SOURCE__
  if (typeof source !== 'string') {
    passNote.textContent = 'Saving a copy works in the built single file, not on the development server.'
    return
  }
  let next: string
  try {
    next = nextCopySource(source, book)
  } catch (error) {
    console.error(error)
    passNote.textContent = 'This file could not write a copy of itself.'
    return
  }
  const url = URL.createObjectURL(new Blob([next], { type: 'text/html' }))
  const link = document.createElement('a')
  link.href = url
  link.download = copyFileName(book)
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  passNote.textContent = `Saved ${link.download}. Send that file to one person; this one stays as it was.`
}

function startScene(): LaundryScene | null {
  try {
    return new LaundryScene(document.body, {
      random: Math.random,
      // The ropes move first, so each pin is put where its peg is in the same step.
      beforeStep: (seconds) => {
        tugRopes(seconds)
        for (const rope of ropes) rope.step(seconds)
      },
    })
  } catch (error) {
    console.error(error)
    status.textContent = 'This browser could not start WebGL, so the cards stay as plain HTML.'
    return null
  }
}

/**
 * A card that swings pulls its pegs sideways, as a pendulum pulls its pivot: by its weight times
 * how far its centre is out of line with the peg, over how far it hangs below.
 */
function tugRopes(seconds: number) {
  if (!scene) return
  const origin = yardOrigin()
  const gravity = 9.81 * PX_PER_METER
  for (const peg of pegs) {
    if (peg.button.disabled) continue
    const centre = scene.centreOf(peg.id)
    if (!centre) continue
    const at = pegPosition(peg.place.slot, peg.side)
    const point = pegPoint(peg.place.slot, peg.side)
    const below = Math.max(40, centre.y - origin.y - point.y)
    const middle = peg.place.slot.x
    const lean = Math.max(-0.6, Math.min(0.6, (centre.x - origin.x - middle) / below))
    ropes[peg.place.slot.rope].pull(at, TUG * gravity * lean, 0, seconds)
  }
}

/** A jolt in world metres (+Y up) for everything that hangs: the cloth, and the ropes it hangs from. */
function jolt(dx: number, dy: number) {
  scene?.jolt(dx, dy)
  for (const rope of ropes) rope.displaceFree(dx * PX_PER_METER, -dy * PX_PER_METER)
}

function run() {
  if (prefersStillness) {
    rehangButton.textContent = 'Hang the laundry as cloth (it moves)'
  } else {
    scene = startScene()
  }

  const motion = new WindowMotion({ pixelsPerMeter: PX_PER_METER, gain: 0.9, maxJolt: 0.6 })
  const tick = (now: number) => {
    if (scene) {
      // Read every frame: signing, the status line and the ledger all change how tall the page is.
      setFloor()
      const moved = motion.sample(window.screenX, window.screenY)
      jolt(moved.x, moved.y)
      scene.frame(now / 1000)
      drawRopes()
      positionPegs()
    }
    window.requestAnimationFrame(tick)
  }
  window.requestAnimationFrame(tick)

  window.addEventListener('pointermove', (event) => {
    if (!scene) return
    scene.brush(event.clientX, event.clientY, event.movementX, event.movementY)
    const origin = yardOrigin()
    const at = { x: event.clientX + window.scrollX - origin.x, y: event.clientY + window.scrollY - origin.y }
    const clamp = (value: number) => Math.max(-8, Math.min(8, value))
    for (const rope of ropes) rope.shove(at, clamp(event.movementX), clamp(event.movementY), 36)
  })

  window.addEventListener('resize', () => {
    scene?.resize()
    // Only a page still being built starts over; a built one keeps everything as it is.
    if (ready) reflow()
    else void rebuild()
  })

  form.addEventListener('submit', (event) => void handleSign(event))
  nameInput.addEventListener('input', () => {
    signError.hidden = true
  })
  passButton.addEventListener('click', passItOn)
  rehangButton.addEventListener('click', () => {
    if (!scene) scene = startScene()
    status.textContent = ''
    void rebuild()
  })

  window.__laundry = {
    cloths: () => scene?.report() ?? [],
    ropes: () => {
      const origin = yardOrigin()
      return ropes.map((rope) => rope.points().map((point) => ({ x: origin.x + point.x, y: origin.y + point.y })))
    },
    jolt,
    ready: () => ready,
  }

  void rebuild()
}

run()
