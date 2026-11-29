/**
 * The guestbook that travels inside the file.
 *
 * The page's HTML carries one JSON block. Signing adds an entry in memory; "Pass it on" writes a
 * copy of the page's own source with the block replaced. Nothing here touches the network, the
 * clock or the DOM: callers pass the day and the source text in.
 */

export type Entry = {
  /** Who signed. */
  name: string
  /** Their one line. */
  note: string
  /** The local calendar day they signed, as `YYYY-MM-DD`. */
  day: string
}

export type Guestbook = {
  version: 1
  /** How many times the file has been saved onward. The first file is copy 0. */
  copies: number
  /** Oldest first. */
  entries: Entry[]
}

export const NAME_LIMIT = 24
export const NOTE_LIMIT = 80
/** A file that has gone round the world still opens: past this, the oldest entries are dropped. */
export const ENTRY_LIMIT = 2000

export const DATA_ELEMENT_ID = 'laundry-data'

export function emptyGuestbook(): Guestbook {
  return { version: 1, copies: 0, entries: [] }
}

/** Collapses whitespace, drops control characters and cuts to `limit` characters. */
export function cleanText(value: string, limit: number): string {
  const collapsed = Array.from(value)
    .map((character) => (isControl(character) ? ' ' : character))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(collapsed).slice(0, limit).join('').trim()
}

function isControl(character: string) {
  const code = character.codePointAt(0) ?? 0
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

function parseEntry(value: unknown): Entry | null {
  if (!isRecord(value)) return null
  const { name, note, day } = value
  if (typeof name !== 'string' || typeof note !== 'string' || typeof day !== 'string') return null
  const cleanName = cleanText(name, NAME_LIMIT)
  if (cleanName === '' || !DAY.test(day)) return null
  return { name: cleanName, note: cleanText(note, NOTE_LIMIT), day }
}

/**
 * Turns whatever the file carried into a guestbook. The file may have been edited by hand or by
 * someone hostile, so nothing is trusted: a block that is not a guestbook reads as an empty one,
 * and entries that are not well formed are left out.
 */
export function parseGuestbook(value: unknown): Guestbook {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.entries)) return emptyGuestbook()
  const entries = value.entries
    .map(parseEntry)
    .filter((entry): entry is Entry => entry !== null)
    .slice(-ENTRY_LIMIT)
  const copies =
    typeof value.copies === 'number' && Number.isSafeInteger(value.copies) && value.copies >= 0 ? value.copies : 0
  return { version: 1, copies, entries }
}

export function parseGuestbookText(text: string): Guestbook {
  try {
    const parsed: unknown = JSON.parse(text)
    return parseGuestbook(parsed)
  } catch {
    return emptyGuestbook()
  }
}

export type SignResult = { ok: true; book: Guestbook; entry: Entry } | { ok: false; reason: 'name-missing' }

/** Adds a signature. `day` comes from the caller so this stays independent of the clock. */
export function sign(book: Guestbook, name: string, note: string, day: string): SignResult {
  const cleanName = cleanText(name, NAME_LIMIT)
  if (cleanName === '') return { ok: false, reason: 'name-missing' }
  const entry: Entry = { name: cleanName, note: cleanText(note, NOTE_LIMIT), day }
  const entries = [...book.entries, entry].slice(-ENTRY_LIMIT)
  return { ok: true, book: { ...book, entries }, entry }
}

/**
 * JSON that is safe inside a `<script>` element: no `<` (so it cannot close the element or open a
 * comment) and no line separators that older parsers treat as newlines.
 */
export function toEmbeddableJson(book: Guestbook): string {
  return JSON.stringify(book)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

const OPENING_TAG = new RegExp(`<script\\b[^>]*\\bid="${DATA_ELEMENT_ID}"[^>]*>`)
const CLOSING_TAG = '</script>'

/**
 * Returns `source` with its guestbook block replaced by the next copy of `book`: the same entries
 * and a copy count one higher. Throws when the source has no block, because a file saved without
 * one would silently lose every signature.
 */
export function nextCopySource(source: string, book: Guestbook): string {
  const opening = OPENING_TAG.exec(source)
  if (!opening) throw new Error(`The page source has no <script id="${DATA_ELEMENT_ID}"> block to write to.`)
  const start = opening.index + opening[0].length
  const end = source.indexOf(CLOSING_TAG, start)
  if (end < 0) throw new Error('The guestbook block in the page source is not closed.')
  const next: Guestbook = { ...book, copies: book.copies + 1 }
  return source.slice(0, start) + toEmbeddableJson(next) + source.slice(end)
}

export function copyFileName(book: Guestbook): string {
  return `pass-the-laundry-${book.copies + 1}.html`
}
