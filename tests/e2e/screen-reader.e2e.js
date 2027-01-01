import { expect, test } from './support/fixtures.js'
import { arrive, heading } from './support/steps.js'

// What somebody who cannot see the page, or has no mouse, is told and where they are left. Chromium can show what is
// put in a live region and where the focus is. Only a real screen reader can show how it is read out.

const STOP = 'Stop running and get medical help now.'
const group = (page, name) => page.getByRole('group', { name })
const save = (page) => page.getByRole('button', { name: 'Save check-in' }).click()
const focused = (page) => page.evaluate(() => document.activeElement !== document.body && document.activeElement.isConnected)

/** Notes every text that is put in a live region that was already on the page. `said` empties the notes. */
async function listen(page) {
  await page.addInitScript(() => {
    window.said = []
    new MutationObserver((list) => {
      const now = new Map()
      for (const { type, target, addedNodes } of list) {
        const region = (target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement)?.closest('[role=status], [role=alert], [aria-live]')
        const text = type === 'characterData' ? target.data : [...addedNodes].map((node) => node.textContent).join(' ')
        if (region?.isConnected && text.trim()) now.set(region, `${now.get(region) ?? ''} ${text}`.trim())
      }
      window.said.push(...now.values())
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
}
const count = (page, words) => page.evaluate((part) => window.said.filter((text) => text.includes(part)).length, words)
/** An answer is said once the page has stood still for a moment. */
async function saidOnce(page, words) {
  await expect.poll(() => count(page, words), words).toBe(1)
  await page.clock.runFor(3000)
  expect(await count(page, words), `said once: ${words}`).toBe(1)
}

test('screen reader: a sore check-in on Today says "Do not run", once', async ({ page, brands }) => {
  await listen(page)
  await arrive(page, brands)
  await page.getByRole('button', { name: 'Check in', exact: true }).click()
  await group(page, 'Any pain?').getByLabel('Sore').check()
  await group(page, 'Where?').getByLabel('Knee').check()
  await save(page)
  await expect(heading(page)).toHaveText('Do not run until it has settled.')
  await saidOnce(page, 'Do not run until it has settled.')
})

test('screen reader: a sore check-in on its own page says "Do not run", once', async ({ page, brands }) => {
  await listen(page)
  await arrive(page, brands)
  await page.goto('/check-in')
  await group(page, 'Any pain?').getByLabel('Sore').check()
  await group(page, 'Where?').getByLabel('Knee').check()
  await save(page)
  await expect(heading(page)).toBeFocused()
  await saidOnce(page, 'Do not run until it has settled.')
})

test('screen reader: a stop that comes from another tab is said once on every open page', async ({ page, brands, context }) => {
  await arrive(page, brands)
  const open = []
  for (const path of ['/today', '/runs']) {
    const tab = await context.newPage()
    await listen(tab)
    await tab.goto(path)
    await expect(heading(tab)).toBeVisible()
    open.push(tab)
  }
  await page.goto('/check-in')
  await group(page, /Chest pain/).getByLabel('Yes').check()
  await save(page)
  await expect(heading(page)).toHaveText('Check-in saved')

  await open[0].clock.fastForward(5 * 60_000)
  for (const tab of open) {
    await tab.bringToFront()
    await expect(tab.getByText(STOP).first()).toBeVisible()
    await saidOnce(tab, STOP)
  }
  // On a page that opens with the stop it is there to be read, and is not said on top of that.
  await open[1].reload()
  await expect(open[1].getByText(STOP).first()).toBeVisible()
  await open[1].clock.runFor(3000)
  expect(await count(open[1], STOP)).toBe(0)
})

test('keyboard: the focus stays in the form after "Not about that run"', async ({ page, brands }) => {
  await arrive(page, brands)
  await page.goto('/check-in')
  await page.getByRole('button', { name: 'Not about that run' }).press('Enter')
  await expect(group(page, /How hard was the run/)).toHaveCount(0)
  expect(await focused(page)).toBe(true)
})

test('keyboard: the focus stays on the page after a doctor has cleared the runner', async ({ page, brands }) => {
  await arrive(page, brands)
  await page.goto('/check-in')
  await group(page, /Chest pain/).getByLabel('Yes').check()
  await save(page)
  await expect(heading(page)).toHaveText('Check-in saved')
  await page.goto('/today')
  await page.getByRole('button', { name: 'A doctor has said I can run again' }).press('Enter')
  await page.getByRole('button', { name: 'Yes, a doctor has said so' }).press('Enter')
  await expect(heading(page)).toContainText('km')
  expect(await focused(page)).toBe(true)
})

test('keyboard: the last runs of a long list take the focus with them', async ({ page, brands }) => {
  await arrive(page, brands)
  // The list as a long one comes: some runs first, and the rest when asked.
  await page.route('**/api/runs?**', async (route) => {
    const url = new URL(route.request().url())
    const rest = url.searchParams.has('cursor')
    url.searchParams.delete('cursor')
    const answer = await route.fetch({ url: url.href })
    const { runs } = await answer.json()
    await route.fulfill({ response: answer, json: rest ? { runs: runs.slice(5), next: null } : { runs: runs.slice(0, 5), next: 'more' } })
  })
  await page.goto('/runs')
  const rows = page.getByRole('main').locator('.rows a')
  await expect(rows.first()).toBeVisible()
  const before = await rows.count()
  await page.getByRole('button', { name: 'Show more runs' }).press('Enter')
  await expect(page.getByRole('button', { name: 'Show more runs' })).toHaveCount(0)
  await expect(rows.nth(before)).toBeFocused()
})

test('keyboard: the last of many check-ins take the focus with them', async ({ page, brands }) => {
  await arrive(page, brands)
  await page.route('**/api/checkins', async (route) => {
    const answer = await route.fetch()
    const checkIns = Array.from({ length: 11 }, (_, index) => ({ id: `invented-${index}`, at: `2026-11-${17 - index}T09:00:00.000Z`, pain: 0 }))
    await route.fulfill({ response: answer, json: { ...await answer.json(), checkIns } })
  })
  await page.goto('/check-in')
  await page.getByRole('button', { name: 'Show older check-ins' }).press('Enter')
  await expect(page.getByRole('button', { name: 'Show older check-ins' })).toHaveCount(0)
  await expect(page.locator('.past').nth(10)).toBeFocused()
})

test('screen reader: what a check-in still needs is tied to its question', async ({ page, brands }) => {
  await arrive(page, brands)
  await page.goto('/check-in')
  await save(page)
  await expect(group(page, 'Any pain?')).toHaveAccessibleDescription('Pick how it feels first. None is fine.')
  await group(page, 'Any pain?').getByLabel('Sore').check()
  await expect(group(page, 'Any pain?')).toHaveAccessibleDescription('')
  await save(page)
  await expect(group(page, 'Where?')).toHaveAccessibleDescription('Pick where it hurts, so we can tell if it keeps coming back.')
  await expect(group(page, 'Any pain?')).toHaveAccessibleDescription('')
})

test('keyboard: a time box with a mistake in it still shows the focus', async ({ page, brands }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await arrive(page, brands)
  await page.goto('/race')
  await page.getByRole('button', { name: 'Add a race time' }).click()
  await page.getByRole('button', { name: 'Save my race time' }).click()
  const box = page.getByLabel('Minutes')
  await expect(box).toHaveAttribute('aria-invalid', 'true')
  const looks = () => box.evaluate((node) => {
    const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(node)
    return `${outlineStyle === 'none' ? 'no ring' : outlineWidth} ${boxShadow}`
  })
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)) }))
  const before = await looks()
  await box.press('Shift') // a key, so that the focus is a keyboard's
  await expect(box).toBeFocused()
  await expect.poll(looks).not.toBe(before)
})

test('keyboard: in a low window the bar never covers what has the focus in a check-in', async ({ page, brands }) => {
  await arrive(page, brands)
  await page.setViewportSize({ width: 390, height: 460 })
  await page.goto('/check-in')
  await expect(page.getByRole('button', { name: 'Save check-in' })).toBeVisible()
  await expect(page.locator('.past, .aside').first()).toBeVisible()
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Tab')
    const under = () => page.evaluate(() => {
      const node = document.activeElement
      if (!node.closest('main')) return null
      const box = (node.closest('.choice') ?? node).getBoundingClientRect()
      const bar = document.querySelector('.tabs ul').getBoundingClientRect()
      return box.bottom > bar.top + 1 ? `${node.tagName} ${node.labels?.[0]?.innerText ?? node.innerText}: ends at ${Math.round(box.bottom)}, the bar begins at ${Math.round(bar.top)}, scrolled ${Math.round(scrollY)}` : null
    })
    // A browser may take a moment to scroll there. Where it ends up is what counts.
    await expect.soft.poll(under, { timeout: 2000 }).toBeNull()
  }

  // Firefox leaves a control where it is when a part of it can be seen. Here every browser is made to.
  await page.evaluate(() => window.scrollTo(0, 0))
  const gap = await page.evaluate(() => {
    const bar = document.querySelector('.tabs ul').getBoundingClientRect()
    const node = [...document.querySelectorAll('main input, main button, main a')].find((one) => one.getBoundingClientRect().bottom > bar.top + 1)
    node.focus({ preventScroll: true })
    return bar.top - node.getBoundingClientRect().bottom
  })
  expect(gap, 'the focused control ends above the bar').toBeGreaterThanOrEqual(0)
})

for (const colorScheme of ['light', 'dark']) {
  test(`the chosen one of a few side by side has an edge that can be seen, ${colorScheme}`, async ({ page, brands }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await arrive(page, brands)
    await page.goto('/race')
    await expect(page.locator('.segments input:checked + span')).toBeVisible()
    const ratio = await page.evaluate(() => {
      const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      const light = (colour) => {
        ink.fillStyle = colour
        ink.fillRect(0, 0, 1, 1)
        const [r, g, b] = [...ink.getImageData(0, 0, 1, 1).data].map((part) => part / 255).map((part) => (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const pill = getComputedStyle(document.querySelector('.choices.segments')).backgroundColor
      const chosen = getComputedStyle(document.querySelector('.segments input:checked + span'))
      const ring = /^((?:rgb|color|oklab)\([^)]*\)|#\w+) 0px 0px 0px [\d.]+px inset/.exec(chosen.boxShadow)?.[1]
      return Math.max(...[chosen.backgroundColor, ring].filter(Boolean).map((colour) => {
        const [high, low] = [light(colour), light(pill)].sort((a, b) => b - a)
        return (high + 0.05) / (low + 0.05)
      }))
    })
    expect(ratio).toBeGreaterThanOrEqual(3)
  })
}
