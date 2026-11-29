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
import { chooseHanging, layoutSlots, ropeDrop, type Slot, type YardShape } from './layout'
import { LaundryScene, type ClothReport, type PagePoint, type Side } from './scene'
import { WindowMotion } from './windowMotion'
import { PX_PER_METER } from '../lib/units'

declare global {
  interface Window {
    /** The file's own source, kept by an inline script in the built single file. */
    __LAUNDRY_SOURCE__?: unknown
    /** For the end-to-end check: what the cloth is doing, and a way to shake it without a real window drag. */
    __laundry?: { cloths: () => ClothReport[]; jolt: (dx: number, dy: number) => void; ready: () => boolean }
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
const ROPE_TOPS = [60, 310] as const
const ROPE_SAG = 26

function element<T extends HTMLElement>(id: string, kind: new () => T): T {
  const found = document.getElementById(id)
  if (!(found instanceof kind)) throw new Error(`The page is missing #${id}.`)
  return found
}

const yard = element('yard', HTMLElement)
const ropes = document.getElementById('ropes')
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
let slotCount = 0
let ready = false
const placed = new Map<string, { card: HTMLElement; slot: Slot }>()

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
    ropeTops: ROPE_TOPS,
    sag: ROPE_SAG,
  }
}

function pagePointInYard(x: number, y: number): PagePoint {
  const rect = yard.getBoundingClientRect()
  return { x: rect.left + window.scrollX + x, y: rect.top + window.scrollY + y }
}

/** Where the two pegs for a slot grip, in yard pixels: on the rope, a little inside the card's corners. */
function pegPoints(slot: Slot): Record<Side, { x: number; y: number }> {
  const half = (CARD_WIDTH * PEG_SPREAD) / 2
  const width = yard.clientWidth
  return {
    left: { x: slot.x - half, y: ROPE_TOPS[slot.rope] + ropeDrop(slot.x - half, width, ROPE_SAG) },
    right: { x: slot.x + half, y: ROPE_TOPS[slot.rope] + ropeDrop(slot.x + half, width, ROPE_SAG) },
  }
}

function pinTargets(slot: Slot): Record<Side, PagePoint> {
  const points = pegPoints(slot)
  return { left: pagePointInYard(points.left.x, points.left.y), right: pagePointInYard(points.right.x, points.right.y) }
}

function drawRopes() {
  if (!ropes) return
  const width = yard.clientWidth
  ropes.replaceChildren(
    ...ROPE_TOPS.map((top) => {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      // A quadratic curve whose control point hangs twice the sag is the parabola `ropeDrop` describes.
      path.setAttribute('d', `M 0 ${top} Q ${width / 2} ${top + ROPE_SAG * 2} ${width} ${top}`)
      return path
    })
  )
}

function placeCard(card: HTMLElement, slot: Slot) {
  card.style.left = `${slot.x - CARD_WIDTH / 2}px`
  card.style.top = `${slot.y}px`
}

function addPegs(id: string, label: string, slot: Slot) {
  const points = pegPoints(slot)
  let open = 0
  for (const side of ['left', 'right'] as const) {
    const peg = document.createElement('button')
    peg.type = 'button'
    peg.className = 'peg'
    peg.dataset.card = id
    peg.dataset.side = side
    peg.style.left = `${points[side].x}px`
    peg.style.top = `${points[side].y}px`
    peg.setAttribute('aria-label', `Unclip the ${side} peg of ${label}`)
    peg.addEventListener('click', () => {
      if (!scene || peg.disabled) return
      scene.release(id, side)
      peg.disabled = true
      peg.classList.add('peg--open')
      open += 1
      const sentence = open === 2 ? `${label} is in the grass.` : `${label} is hanging by one peg.`
      status.textContent = sentence.charAt(0).toUpperCase() + sentence.slice(1)
    })
    pegsLayer.append(peg)
  }
}

function movePegs(id: string, slot: Slot) {
  const points = pegPoints(slot)
  for (const peg of pegsLayer.querySelectorAll<HTMLButtonElement>(`.peg[data-card="${id}"]`)) {
    const side = peg.dataset.side === 'right' ? 'right' : 'left'
    peg.style.left = `${points[side].x}px`
    peg.style.top = `${points[side].y}px`
  }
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
async function clothify(id: string, source: HTMLElement, slot: Slot): Promise<boolean> {
  if (!scene) return false
  try {
    await scene.hang(id, source, pinTargets(slot))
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
  slotCount = slots.length
  scene?.clear()
  placed.clear()
  cardsLayer.replaceChildren()
  pegsLayer.replaceChildren()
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
    placed.set(id, { card, slot })
    return { id, label, card, slot }
  })

  for (const job of jobs) {
    if (mine !== generation) return
    if (await clothify(job.id, job.card, job.slot)) {
      if (mine !== generation) return
      job.card.classList.add('is-cloth')
      addPegs(job.id, job.label, job.slot)
    }
  }
  if (mine === generation) ready = true
}

/** After a resize that keeps the same number of places: slide everything to where its place now is. */
function reflow() {
  const { slots } = plan()
  drawRopes()
  let position = 0
  for (const [id, entry] of placed) {
    const slot = slots[position++]
    if (!slot) continue
    entry.slot = slot
    placeCard(entry.card, slot)
    movePegs(id, slot)
    scene?.retarget(id, pinTargets(slot))
  }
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

  const { slots, hanging } = plan()
  const slot = slots[hanging.onLine.length - 1]
  const flew = slot !== undefined && slots.length === slotCount && (await clothify(id, form, slot))
  if (!flew || !scene || slot === undefined) {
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
  placeCard(card, slot)
  cardsLayer.append(card)
  placed.set(id, { card, slot })
  addPegs(id, label, slot)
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
    return new LaundryScene(document.body, { random: Math.random })
  } catch (error) {
    console.error(error)
    status.textContent = 'This browser could not start WebGL, so the cards stay as plain HTML.'
    return null
  }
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
      const jolt = motion.sample(window.screenX, window.screenY)
      scene.jolt(jolt.x, jolt.y)
      scene.frame(now / 1000)
    }
    window.requestAnimationFrame(tick)
  }
  window.requestAnimationFrame(tick)

  window.addEventListener('pointermove', (event) => {
    scene?.brush(event.clientX, event.clientY, event.movementX, event.movementY)
  })

  let resizeTimer = 0
  window.addEventListener('resize', () => {
    scene?.resize()
    window.clearTimeout(resizeTimer)
    resizeTimer = window.setTimeout(() => {
      if (layoutSlots(yardShape()).length !== slotCount || !ready) void rebuild()
      else reflow()
    }, 150)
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
    jolt: (dx, dy) => scene?.jolt(dx, dy),
    ready: () => ready,
  }

  void rebuild()
}

run()
