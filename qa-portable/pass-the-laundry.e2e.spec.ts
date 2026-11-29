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

test('swings the hanging fabric when the window is jolted, and leaves the pegs where they were', async ({ page }) => {
  await openFromDisk(page, builtFile)
  const before = (await cloths(page))[0]
  const pegBefore = await page.locator('.peg').first().boundingBox()

  await page.evaluate(() => (window as unknown as { __laundry: { jolt: (dx: number, dy: number) => void } }).__laundry.jolt(-0.4, 0))
  await page.waitForTimeout(60)
  const during = (await cloths(page))[0]

  // 0.4 m is about 100 px; the fabric goes most of that way, held back at its two pegged corners.
  expect(during.centre.x).toBeLessThan(before.centre.x - 30)
  expect(await page.locator('.peg').first().boundingBox()).toEqual(pegBefore)
  await expect.poll(async () => Math.abs((await cloths(page))[0].centre.x - before.centre.x), { timeout: 15_000 }).toBeLessThan(12)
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

test('keeps every signed card on the line when the window gets narrow', async ({ page }) => {
  await openFromDisk(page, builtFile)
  await signAs(page, 'Ada', 'First on the line.')

  await page.setViewportSize({ width: 620, height: 900 })

  // Two places per rope at this width: the three house cards and Ada's. The page rebuilds a moment
  // after the resize, so wait for the new arrangement instead of reading at once.
  await expect
    .poll(
      async () => {
        const hanging = await cloths(page)
        const inside = hanging.every((cloth) => cloth.centre.x > 0 && cloth.centre.x < 620)
        return inside ? hanging.map((cloth) => cloth.id) : 'some cloth is outside the window'
      },
      { timeout: 15_000 }
    )
    .toEqual(['h0', 'h1', 'h2', 'p0'])
  await expect(page.locator('.peg')).toHaveCount(8)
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
