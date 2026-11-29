import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

const builtFile = path.resolve('dist-laundry/pass-the-laundry.html')

type Cloth = {
  id: string
  held: { left: boolean; right: boolean }
  centre: { x: number; y: number }
  bottom: number
  landed: boolean
}

const cloths = (page: Page) =>
  page.evaluate(() => (window as unknown as { __laundry: { cloths: () => unknown } }).__laundry.cloths()) as Promise<Cloth[]>

const ready = (page: Page) =>
  page.waitForFunction(() => (window as unknown as { __laundry?: { ready: () => boolean } }).__laundry?.ready() === true)

/** Opens a file from disk, refusing and recording anything that is not a local file. */
async function openFromDisk(page: Page, file: string) {
  const refused: string[] = []
  const errors: string[] = []
  await page.route(/^https?:/, (route) => {
    refused.push(route.request().url())
    return route.abort()
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(pathToFileURL(file).href)
  await ready(page)
  return { refused, errors }
}

async function signAs(page: Page, name: string, note: string) {
  await page.fill('#sign-name', name)
  await page.fill('#sign-note', note)
  await page.click('#sign-card button')
  await expect(page.locator('#pass')).toBeVisible()
}

async function saveCopy(page: Page, directory: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#pass-button')])
  const saved = path.join(directory, download.suggestedFilename())
  await download.saveAs(saved)
  return saved
}

test.beforeAll(() => {
  if (!existsSync(builtFile)) throw new Error(`${builtFile} is missing. Run "npm run build:laundry" first.`)
})

test.use({ viewport: { width: 1280, height: 900 } })

test('opens from disk and hangs every card as cloth without touching the network', async ({ page }) => {
  const { refused, errors } = await openFromDisk(page, builtFile)

  const hanging = await cloths(page)
  expect(hanging.map((cloth) => cloth.id)).toEqual(['h0', 'h1', 'h2'])
  expect(hanging.every((cloth) => cloth.held.left && cloth.held.right)).toBe(true)
  // The HTML each cloth was made from is hidden, and each card has its two pegs.
  await expect(page.locator('#cards .card.is-cloth')).toHaveCount(3)
  await expect(page.locator('.peg')).toHaveCount(6)
  expect(refused).toEqual([])
  expect(errors).toEqual([])
})

test('turns the form a person typed in into a card pegged on the line', async ({ page }) => {
  await openFromDisk(page, builtFile)
  const formTop = (await page.locator('#sign-card').boundingBox())!.y

  await signAs(page, 'Ada', 'First on the line.')

  const mine = (await cloths(page)).find((cloth) => cloth.id === 'p0')
  expect(mine?.held).toEqual({ left: true, right: true })
  // It has left the form's place and gone up to the first rope.
  expect(mine!.centre.y).toBeLessThan(formTop - 200)
  await expect(page.locator('#tally')).toHaveText('1 person has signed. This is the original file, and no server has ever seen it.')
  await expect(page.locator('#ledger-list li')).toHaveText(['Ada — First on the line. ' + (await page.evaluate(() => {
    const now = new Date()
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  }))])
})

test('refuses a signature with no name and says why', async ({ page }) => {
  await openFromDisk(page, builtFile)
  await page.click('#sign-card button')
  await expect(page.locator('#sign-error')).toBeVisible()
  await expect(page.locator('#pass')).toBeHidden()
  expect((await cloths(page)).some((cloth) => cloth.id === 'p0')).toBe(false)
})

test('saves a copy that carries the signature, and that copy can sign and save again', async ({ page, context }, testInfo) => {
  await openFromDisk(page, builtFile)
  await signAs(page, 'Ada', 'First on the line.')
  const firstCopy = await saveCopy(page, testInfo.outputDir)
  expect(path.basename(firstCopy)).toBe('pass-the-laundry-1.html')

  const second = await context.newPage()
  const opened = await openFromDisk(second, firstCopy)
  await expect(second.locator('#tally')).toHaveText('1 person has signed. This is copy 1, and no server has ever seen it.')
  expect((await cloths(second)).map((cloth) => cloth.id)).toContain('p0')
  await signAs(second, 'Grace', 'Second hand.')
  const secondCopy = await saveCopy(second, testInfo.outputDir)
  expect(path.basename(secondCopy)).toBe('pass-the-laundry-2.html')

  const third = await context.newPage()
  const reopened = await openFromDisk(third, secondCopy)
  await expect(third.locator('#tally')).toHaveText('2 people have signed. This is copy 2, and no server has ever seen it.')
  await expect(third.locator('#ledger-list .ledger__who')).toHaveText(['Ada', 'Grace'])
  expect([...opened.refused, ...reopened.refused]).toEqual([])
  expect([...opened.errors, ...reopened.errors]).toEqual([])
})

test('carries a note written as markup into the copy as plain text', async ({ page, context }, testInfo) => {
  await openFromDisk(page, builtFile)
  const hostile = '</script><img src=x onerror="document.title=\'pwned\'">'
  await signAs(page, 'Mallory', hostile)
  const copy = await saveCopy(page, testInfo.outputDir)

  const second = await context.newPage()
  const { errors } = await openFromDisk(second, copy)

  await expect(second.locator('#ledger-list li')).toContainText(hostile)
  await expect(second).toHaveTitle('Pass the Laundry')
  await expect(second.locator('#ledger-list img')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('drops a card into the grass when both of its pegs are unclipped', async ({ page }) => {
  await openFromDisk(page, builtFile)
  const pegs = page.locator('.peg[data-card="h1"]')

  await pegs.nth(0).click()
  await expect(page.locator('#status')).toHaveText('The card “Shake the window” is hanging by one peg.')
  expect((await cloths(page)).find((cloth) => cloth.id === 'h1')?.held).toEqual({ left: false, right: true })

  await pegs.nth(1).click()
  await expect(page.locator('#status')).toHaveText('The card “Shake the window” is in the grass.')
  await expect.poll(async () => (await cloths(page)).find((cloth) => cloth.id === 'h1')?.landed, { timeout: 15_000 }).toBe(true)

  const grassTop = await page.evaluate(() => document.getElementById('grass')!.getBoundingClientRect().top + window.scrollY)
  await expect
    .poll(async () => Math.abs((await cloths(page)).find((cloth) => cloth.id === 'h1')!.bottom - grassTop), { timeout: 15_000 })
    .toBeLessThan(20)
  // The others are still up.
  expect((await cloths(page)).filter((cloth) => cloth.held.left && cloth.held.right).map((cloth) => cloth.id)).toEqual(['h0', 'h2'])
})

const jolt = (page: Page, dx: number, dy: number) =>
  page.evaluate(
    ([x, y]) => (window as unknown as { __laundry: { jolt: (dx: number, dy: number) => void } }).__laundry.jolt(x, y),
    [dx, dy]
  )

/**
 * Centre of a peg in page pixels. Page, not viewport: Playwright may scroll while it waits for a
 * swaying peg to hold still enough to click.
 */
const pegCentre = (page: Page, card: string, side: 'left' | 'right') =>
  page.evaluate(
    ([id, which]) => {
      const box = document.querySelector(`.peg[data-card="${id}"][data-side="${which}"]`)!.getBoundingClientRect()
      return { x: box.left + window.scrollX + box.width / 2, y: box.top + window.scrollY + box.height / 2 }
    },
    [card, side]
  )

/** Reads a value several times over a few seconds and returns its lowest and highest readings. */
async function range(page: Page, read: () => Promise<number>, samples = 20, gapMs = 80) {
  const values: number[] = []
  for (let i = 0; i < samples; i++) {
    values.push(await read())
    await page.waitForTimeout(gapMs)
  }
  return { low: Math.min(...values), high: Math.max(...values) }
}

test('swings the fabric and the rope when the window is jolted, and both come back', async ({ page }) => {
  await openFromDisk(page, builtFile)
  await page.waitForTimeout(1500)
  const clothBefore = (await cloths(page))[1].centre.x
  const pegBefore = (await pegCentre(page, 'h1', 'left')).x

  await jolt(page, -0.4, 0)
  // 0.4 m is about 100 px to the left. How much of that a sample catches depends on when it is
  // taken, so the bounds are loose: the fabric clearly moves, and the rope, tied at both ends, less.
  const cloth = await range(page, async () => (await cloths(page))[1].centre.x, 12, 25)
  expect(cloth.low).toBeLessThan(clothBefore - 15)

  await jolt(page, -0.4, 0)
  const peg = await range(page, async () => (await pegCentre(page, 'h1', 'left')).x, 8, 40)
  expect(peg.low).toBeLessThan(pegBefore - 4)

  await expect.poll(async () => Math.abs((await cloths(page))[1].centre.x - clothBefore), { timeout: 20_000 }).toBeLessThan(15)
  await expect.poll(async () => Math.abs((await pegCentre(page, 'h1', 'left')).x - pegBefore), { timeout: 20_000 }).toBeLessThan(6)
})

test('keeps each peg on the rope while the line moves', async ({ page }) => {
  await openFromDisk(page, builtFile)
  await jolt(page, 0.3, 0.1)

  for (let sample = 0; sample < 6; sample++) {
    await page.waitForTimeout(120)
    // Read both in one call: they are moving, and two calls would see two different moments.
    const { rope, peg } = await page.evaluate(() => {
      const hook = (window as unknown as { __laundry: { ropes: () => Array<Array<{ x: number; y: number }>> } }).__laundry
      const box = document.querySelector('.peg[data-card="h1"][data-side="left"]')!.getBoundingClientRect()
      return {
        rope: hook.ropes()[0],
        peg: { x: box.left + window.scrollX + box.width / 2, y: box.top + window.scrollY + box.height / 2 },
      }
    })
    // The peg's centre is drawn 5 px above the point it grips. Find the rope's height at the peg's x.
    const after = rope.findIndex((point) => point.x >= peg.x)
    const [a, b] = [rope[Math.max(0, after - 1)], rope[after]]
    const ropeY = a.y + ((b.y - a.y) * (peg.x - a.x)) / Math.max(1e-6, b.x - a.x)
    // The peg is placed once per drawn frame and the rope can step again before the next one.
    expect(Math.abs(peg.y + 5 - ropeY)).toBeLessThan(8)
  }
})

test('lets the rope rise where a card is unclipped from it', async ({ page }) => {
  await openFromDisk(page, builtFile)
  await page.waitForTimeout(2500)
  const loaded = await range(page, async () => (await pegCentre(page, 'h1', 'left')).y)

  await page.locator('.peg[data-card="h1"][data-side="left"]').click()
  await page.locator('.peg[data-card="h1"][data-side="right"]').click()
  await page.waitForTimeout(2500)
  const bare = await range(page, async () => (await pegCentre(page, 'h1', 'left')).y)

  // Smaller y is higher on the page.
  expect(bare.high).toBeLessThan(loaded.low - 4)
})

test('pegs everything back up on request', async ({ page }) => {
  await openFromDisk(page, builtFile)
  const pegs = page.locator('.peg[data-card="h0"]')
  await pegs.nth(0).click()
  await pegs.nth(1).click()

  await page.click('#rehang')
  await ready(page)

  expect((await cloths(page)).every((cloth) => cloth.held.left && cloth.held.right && !cloth.landed)).toBe(true)
  await expect(page.locator('.peg--open')).toHaveCount(0)
})

test('keeps the simulation as it is when the window is resized', async ({ page }) => {
  await openFromDisk(page, builtFile)
  await signAs(page, 'Ada', 'First on the line.')
  // One card in the grass and one hanging by a single peg: state a rebuild would undo.
  await page.locator('.peg[data-card="h0"][data-side="left"]').click()
  await page.locator('.peg[data-card="h0"][data-side="right"]').click()
  await page.locator('.peg[data-card="h1"][data-side="left"]').click()
  await expect.poll(async () => (await cloths(page)).find((cloth) => cloth.id === 'h0')?.landed, { timeout: 15_000 }).toBe(true)
  // Mark every cloth-bearing element: a rebuild replaces them, so the marks would vanish.
  await page.evaluate(() => {
    for (const node of document.querySelectorAll('#cards .card, .peg')) (node as HTMLElement).dataset.kept = 'yes'
  })
  const fallenBefore = (await cloths(page)).find((cloth) => cloth.id === 'h0')!

  for (const size of [{ width: 620, height: 700 }, { width: 1500, height: 950 }, { width: 900, height: 900 }]) {
    await page.setViewportSize(size)
    await page.waitForTimeout(400)

    const now = await cloths(page)
    expect(now.map((cloth) => cloth.id)).toEqual(['h0', 'h1', 'h2', 'p0'])
    expect(now.map((cloth) => cloth.held)).toEqual([
      { left: false, right: false },
      { left: false, right: true },
      { left: true, right: true },
      { left: true, right: true },
    ])
    expect(now[0].landed).toBe(true)
    await expect(page.locator('#cards .card[data-kept="yes"]')).toHaveCount(4)
    await expect(page.locator('.peg[data-kept="yes"]')).toHaveCount(8)
    await expect(page.locator('.peg--open')).toHaveCount(3)
    await expect(page.locator('#pass')).toBeVisible()
    // Everything still hanging ends up inside the window.
    await expect
      .poll(async () => (await cloths(page)).filter((cloth) => cloth.held.right).every((cloth) => cloth.centre.x > 0 && cloth.centre.x < size.width), { timeout: 15_000 })
      .toBe(true)
  }

  // Back at a height the grass has not moved from, the fallen card is still lying in it.
  const grassTop = await page.evaluate(() => document.getElementById('grass')!.getBoundingClientRect().top + window.scrollY)
  const fallen = (await cloths(page)).find((cloth) => cloth.id === 'h0')!
  expect(Math.abs(fallen.bottom - grassTop)).toBeLessThan(25)
  expect(fallenBefore.landed).toBe(true)
})

test('slides pegs and cards smoothly along their own rope as the window narrows', async ({ page }) => {
  await openFromDisk(page, builtFile)
  await signAs(page, 'Ada', 'First on the line.')
  const secondRopeTop = await page.evaluate(
    () => (window as unknown as { __laundry: { ropes: () => Array<Array<{ x: number; y: number }>> } }).__laundry.ropes()[1][0].y
  )
  const read = async () => {
    const hanging = await cloths(page)
    return {
      pegs: await Promise.all((['h0', 'h1', 'h2', 'p0'] as const).map((id) => pegCentre(page, id, 'left'))),
      pins: hanging.map((cloth) => cloth.centre),
    }
  }

  let previous = await read()
  for (let width = 1260; width >= 420; width -= 20) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(40)
    const now = await read()
    now.pegs.forEach((peg, index) => {
      // 20 px off the width moves a place by at most that much. A dealt-out layout jumps by hundreds.
      expect(Math.abs(peg.x - previous.pegs[index].x), `peg ${index} at width ${width}`).toBeLessThan(40)
      expect(peg.y, `peg ${index} at width ${width} left its rope`).toBeLessThan(secondRopeTop - 40)
      expect(peg.x).toBeGreaterThan(0)
      expect(peg.x).toBeLessThan(width)
    })
    now.pins.forEach((centre, index) => {
      expect(Math.abs(centre.x - previous.pins[index].x), `cloth ${index} at width ${width}`).toBeLessThan(60)
      expect(centre.y, `cloth ${index} at width ${width} left its rope`).toBeLessThan(secondRopeTop + 40)
    })
    previous = now
  }
})

test('keeps the pegs on the ropes after the window is resized', async ({ page }) => {
  await openFromDisk(page, builtFile)
  await page.setViewportSize({ width: 800, height: 900 })
  await page.waitForTimeout(1500)

  const { ropeEnd, peg, ropeAtPeg } = await page.evaluate(() => {
    const hook = (window as unknown as { __laundry: { ropes: () => Array<Array<{ x: number; y: number }>> } }).__laundry
    const rope = hook.ropes()[0]
    const box = document.querySelector('.peg[data-card="h1"][data-side="left"]')!.getBoundingClientRect()
    const centre = { x: box.left + window.scrollX + box.width / 2, y: box.top + window.scrollY + box.height / 2 }
    const after = rope.findIndex((point) => point.x >= centre.x)
    const [a, b] = [rope[Math.max(0, after - 1)], rope[after]]
    return {
      ropeEnd: rope.at(-1)!.x,
      peg: centre,
      ropeAtPeg: a.y + ((b.y - a.y) * (centre.x - a.x)) / Math.max(1e-6, b.x - a.x),
    }
  })
  expect(ropeEnd).toBeCloseTo(800, 0)
  expect(Math.abs(peg.y + 5 - ropeAtPeg)).toBeLessThan(8)
})

test.describe('with reduced motion asked for', () => {
  test.use({ reducedMotion: 'reduce' })

  test('leaves the cards as HTML until the reader asks for cloth', async ({ page }) => {
    await openFromDisk(page, builtFile)

    expect(await cloths(page)).toEqual([])
    await expect(page.locator('#cards .card')).toHaveCount(3)
    await expect(page.locator('#cards .card.is-cloth')).toHaveCount(0)
    await expect(page.locator('#cards .card').first()).toBeVisible()

    await signAs(page, 'Ada', 'Still here.')
    await ready(page)
    await expect(page.locator('#cards .card')).toHaveText([/This card is HTML/, /Shake the window/, /Unclip a peg/, /Ada/])
    expect(await cloths(page)).toEqual([])

    await page.click('#rehang')
    await expect.poll(async () => (await cloths(page)).length, { timeout: 15_000 }).toBe(4)
  })
})
