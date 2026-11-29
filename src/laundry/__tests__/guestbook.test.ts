import { describe, expect, it } from 'vitest'
import {
  ENTRY_LIMIT,
  NAME_LIMIT,
  NOTE_LIMIT,
  cleanText,
  copyFileName,
  emptyGuestbook,
  nextCopySource,
  parseGuestbook,
  parseGuestbookText,
  sign,
  toEmbeddableJson,
  type Guestbook,
} from '../guestbook'

const page = (block: string) =>
  `<!doctype html><html><head><script type="application/json" id="laundry-data">${block}</script></head>` +
  `<body><script>const decoy = '<script id="laundry-data">not this one</script>'</script></body></html>`

const blockOf = (source: string) => {
  const start = source.indexOf('id="laundry-data">') + 'id="laundry-data">'.length
  return source.slice(start, source.indexOf('</script>', start))
}

describe('signing the guestbook', () => {
  it('adds the signature after the earlier ones', () => {
    const first = sign(emptyGuestbook(), 'Ada', 'hello', '2026-11-28')
    if (!first.ok) throw new Error('expected the first signature to be accepted')
    const second = sign(first.book, 'Grace', 'hi', '2026-11-29')
    if (!second.ok) throw new Error('expected the second signature to be accepted')

    expect(second.book.entries).toEqual([
      { name: 'Ada', note: 'hello', day: '2026-11-28' },
      { name: 'Grace', note: 'hi', day: '2026-11-29' },
    ])
  })

  it('refuses a signature with no name', () => {
    expect(sign(emptyGuestbook(), '   ', 'hello', '2026-11-28')).toEqual({ ok: false, reason: 'name-missing' })
  })

  it('accepts a signature with no note', () => {
    const result = sign(emptyGuestbook(), 'Ada', '', '2026-11-28')
    expect(result.ok && result.entry.note).toBe('')
  })

  it('does not change the book it was given', () => {
    const book = emptyGuestbook()
    sign(book, 'Ada', 'hello', '2026-11-28')
    expect(book.entries).toEqual([])
  })

  it('cuts a long name and a long note to their limits', () => {
    const result = sign(emptyGuestbook(), 'n'.repeat(200), 'x'.repeat(500), '2026-11-28')
    if (!result.ok) throw new Error('expected the signature to be accepted')
    expect(result.entry.name).toHaveLength(NAME_LIMIT)
    expect(result.entry.note).toHaveLength(NOTE_LIMIT)
  })

  it('drops the oldest entry once the book is full', () => {
    const entries = Array.from({ length: ENTRY_LIMIT }, (_, i) => ({ name: `p${i}`, note: '', day: '2026-01-01' }))
    const result = sign({ version: 1, copies: 3, entries }, 'Newest', '', '2026-11-28')
    if (!result.ok) throw new Error('expected the signature to be accepted')
    expect(result.book.entries).toHaveLength(ENTRY_LIMIT)
    expect(result.book.entries[0].name).toBe('p1')
    expect(result.book.entries.at(-1)?.name).toBe('Newest')
  })
})

describe('cleaning what a person typed', () => {
  it('collapses runs of whitespace and trims the ends', () => {
    expect(cleanText('  a \n\t b  ', 10)).toBe('a b')
  })

  it('replaces control characters and line separators with spaces', () => {
    expect(cleanText('a\u0000b\u2028c\u0085d', 10)).toBe('a b c d')
  })

  it('counts an emoji as one character when it cuts', () => {
    expect(cleanText('😀😀😀', 2)).toBe('😀😀')
  })
})

describe('reading the guestbook a file carries', () => {
  it('reads back what it wrote', () => {
    const book: Guestbook = { version: 1, copies: 4, entries: [{ name: 'Ada', note: '<b>hi</b>', day: '2026-11-28' }] }
    expect(parseGuestbookText(toEmbeddableJson(book))).toEqual(book)
  })

  it.each([
    ['text that is not JSON', 'not json'],
    ['a JSON value that is not an object', '[1,2,3]'],
    ['an object with another version', '{"version":2,"copies":0,"entries":[]}'],
    ['an object whose entries are not a list', '{"version":1,"copies":0,"entries":"x"}'],
  ])('reads %s as an empty book', (_label, text) => {
    expect(parseGuestbookText(text)).toEqual(emptyGuestbook())
  })

  it('leaves out entries that are not well formed and keeps the rest', () => {
    const book = parseGuestbook({
      version: 1,
      copies: 1,
      entries: [
        { name: 'Ada', note: 'ok', day: '2026-11-28' },
        { name: '', note: 'no name', day: '2026-11-28' },
        { name: 'Bad day', note: '', day: 'yesterday' },
        { name: 7, note: '', day: '2026-11-28' },
        null,
        'a string',
        { name: 'Grace', note: 'ok', day: '2026-11-29', extra: '<script>' },
      ],
    })
    expect(book.entries).toEqual([
      { name: 'Ada', note: 'ok', day: '2026-11-28' },
      { name: 'Grace', note: 'ok', day: '2026-11-29' },
    ])
  })

  it.each([[-1], [1.5], ['3'], [Number.MAX_SAFE_INTEGER + 2], [null]])(
    'reads a copy count of %s as zero',
    (copies) => {
      expect(parseGuestbook({ version: 1, copies, entries: [] }).copies).toBe(0)
    }
  )

  it('cuts over-long text that someone wrote into the file by hand', () => {
    const book = parseGuestbook({ version: 1, copies: 0, entries: [{ name: 'n'.repeat(999), note: 'x'.repeat(999), day: '2026-11-28' }] })
    expect(book.entries[0].name).toHaveLength(NAME_LIMIT)
    expect(book.entries[0].note).toHaveLength(NOTE_LIMIT)
  })
})

describe('writing the next copy of the file', () => {
  const book: Guestbook = { version: 1, copies: 2, entries: [{ name: 'Ada', note: 'hello', day: '2026-11-28' }] }

  it('replaces the block and counts one more copy', () => {
    const next = nextCopySource(page('{"version":1,"copies":2,"entries":[]}'), book)
    expect(parseGuestbookText(blockOf(next))).toEqual({ ...book, copies: 3 })
  })

  it('changes nothing outside the first block', () => {
    const source = page('{"version":1,"copies":2,"entries":[]}')
    const next = nextCopySource(source, book)
    const head = source.slice(0, source.indexOf('{"version"'))
    const tail = source.slice(source.indexOf('</script>'))
    expect(next.startsWith(head)).toBe(true)
    expect(next.endsWith(tail)).toBe(true)
  })

  it('keeps a note that tries to close the script element inside the block', () => {
    const hostile: Guestbook = { version: 1, copies: 0, entries: [{ name: 'x', note: '</script><img onerror=alert(1)>', day: '2026-11-28' }] }
    const next = nextCopySource(page('{}'), hostile)
    const block = blockOf(next)
    expect(block).not.toContain('<')
    expect(parseGuestbookText(block).entries[0].note).toBe('</script><img onerror=alert(1)>')
  })

  it('survives being saved onward many times', () => {
    let source = page('{}')
    let current = emptyGuestbook()
    for (let hop = 0; hop < 25; hop++) {
      const signed = sign(current, `person ${hop}`, 'a "quoted" \\ note', '2026-11-28')
      if (!signed.ok) throw new Error('expected the signature to be accepted')
      source = nextCopySource(source, signed.book)
      current = parseGuestbookText(blockOf(source))
    }
    expect(current.copies).toBe(25)
    expect(current.entries.map((entry) => entry.name)).toEqual(Array.from({ length: 25 }, (_, hop) => `person ${hop}`))
    expect(current.entries[7].note).toBe('a "quoted" \\ note')
  })

  it('refuses a source that has no block', () => {
    expect(() => nextCopySource('<html><body></body></html>', book)).toThrow(/no <script id="laundry-data">/)
  })

  it('refuses a source whose block is not closed', () => {
    expect(() => nextCopySource('<script type="application/json" id="laundry-data">{}', book)).toThrow(/not closed/)
  })

  it('names the file after the copy it will be', () => {
    expect(copyFileName(book)).toBe('pass-the-laundry-3.html')
  })
})
