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

// Plan check. Nobody is signed in, and the plan stays in the browser.
const PLAN = 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Sun 11 km\nWeek 3: Sun 12 km\nWeek 4: Sun 13 km\nWeek 5: Sun 10 km'
// One distance beside each week: the plan does not say whether it is the longest run or the total.
const BESIDE = 'Week 1: 10 km\nWeek 2: 11 km\nWeek 3: 12 km\nWeek 4: 13 km\nWeek 5: 10 km'
const CARRY_ON = 'Carry on with your plan as it is.'
const NO_DISTANCES = 'No distances while you are ill or something hurts.'
const plan = (page) => page.getByLabel('Your plan')
const rest = (page) => page.locator('.plan-rest')
async function planCheck(page, text = PLAN) {
  await listen(page)
  await page.goto('/plan-check')
  await plan(page).fill(text)
}
/** Week 3 comes next, and every question but how the runner is now has its answer. */
async function underway(page, week2 = 'As in the plan') {
  await rest(page).getByLabel('Which week starts next?').selectOption('3')
  await rest(page).getByLabel('Your longest run in the 30 days before week 1').fill('10')
  await group(page, 'How did week 1 go?').getByLabel(week2).check()
  await group(page, 'How did week 2 go?').getByLabel(week2).check()
}

test('screen reader: a distance we cannot read has an error at its own field in Plan check', async ({ page }) => {
  await planCheck(page)
  await page.locator('summary', { hasText: 'See or change' }).click()
  await page.getByRole('button', { name: /^Change/ }).first().click()
  const dist = page.getByLabel('Distance', { exact: true })
  await dist.fill('abc')
  await expect(page.locator('.plan-check-page').getByRole('alert')).toHaveText('We could not read that distance. Enter a number, such as 8 or 8.5.')
  await expect(dist).toHaveAccessibleDescription('We could not read that distance. Enter a number, such as 8 or 8.5.')
  await dist.fill('8')
  await expect(page.locator('.plan-check-page').getByRole('alert')).toHaveCount(0)
  await expect(dist).toHaveAccessibleDescription('')
})

test('screen reader: what was taken from a calendar file is said', async ({ page }) => {
  await planCheck(page, '')
  const event = (day, name) => `BEGIN:VEVENT\nDTSTART;VALUE=DATE:${day}\nSUMMARY:${name}\nEND:VEVENT\n`
  const text = `BEGIN:VCALENDAR\n${event('20261201', 'Run 8 km')}${event('20261206', 'Run 12 km')}END:VCALENDAR`
  await page.getByLabel('Plan file').setInputFiles({ name: 'plan.ics', mimeType: 'text/calendar', buffer: Buffer.from(text) })
  await expect(plan(page)).toHaveValue(/12 km/)
  await saidOnce(page, await page.locator('.plan-entry [role=status]:not(:empty)').innerText())
})

test('screen reader: keeping a plan is said once, and so is deleting it', async ({ page }) => {
  await planCheck(page)
  await underway(page)
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await rest(page).getByRole('button', { name: 'Keep this plan in this browser' }).press('Enter')
  await saidOnce(page, 'This plan is kept in this browser.')
  await rest(page).getByRole('button', { name: 'Delete it from this browser' }).press('Enter')
  await saidOnce(page, 'Deleted from this browser.')
  expect(await focused(page)).toBe(true)
})

test('screen reader: a copy that the browser refused is said', async ({ page }) => {
  await planCheck(page)
  await page.getByLabel('Your longest run in the past 30 days').fill('10')
  await group(page, 'How long before the plan was that run?').getByLabel('Up to 7 days before').check()
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('refused')) })
  await page.getByRole('button', { name: 'Copy this check' }).click()
  await expect(page.locator('.plan-check-page').getByRole('alert')).toHaveText('We could not copy it for you. Select this text and copy it.')
  await expect(page.getByLabel('We could not copy it for you.')).toHaveValue(/Stride Circle/)
})

test('screen reader: a question about a plan that is under way is said', async ({ page }) => {
  await planCheck(page)
  await underway(page)
  await plan(page).fill(PLAN.replace('Week 5: Sun 10 km', 'Week 5: Sun 6 m run'))
  await expect(page.getByRole('group', { name: 'What does “m” mean in this plan?' })).toBeVisible()
  await saidOnce(page, 'Does “m” mean miles here?')
})

// A live region that comes onto the page together with its words is often not read out.
test('screen reader: an answer that comes back after a question about the plan is said again, once', async ({ page }) => {
  await planCheck(page, BESIDE)
  await group(page, 'What is the distance beside each week?').getByLabel('Longest run').check()
  await underway(page)
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await saidOnce(page, CARRY_ON)
  await group(page, 'What is the distance beside each week?').getByLabel('Week’s total').check()
  await expect(rest(page)).toHaveCount(0)
  await saidOnce(page, 'Weekly totals cannot be checked.')
  await page.evaluate(() => { window.said = [] })
  await group(page, 'What is the distance beside each week?').getByLabel('Longest run').check()
  await expect(rest(page).getByText(CARRY_ON)).toBeVisible()
  await saidOnce(page, CARRY_ON)
  // What changes after that is said by the answer itself, and not a second time.
  await rest(page).getByLabel('Well again, after being ill or hurt').check()
  await saidOnce(page, 'After being ill or hurt, begin with a short, easy run.')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await page.clock.runFor(3000)
  expect(await count(page, CARRY_ON)).toBe(2)
})

test('screen reader: "No distances" that comes back after a question about the plan is said again, once', async ({ page }) => {
  await planCheck(page, BESIDE)
  await group(page, 'What is the distance beside each week?').getByLabel('Longest run').check()
  await underway(page)
  await rest(page).getByLabel('Still ill, or something hurts').check()
  await saidOnce(page, NO_DISTANCES)
  await group(page, 'What is the distance beside each week?').getByLabel('Week’s total').check()
  await expect(rest(page)).toHaveCount(0)
  await page.evaluate(() => { window.said = [] })
  await group(page, 'What is the distance beside each week?').getByLabel('Longest run').check()
  await saidOnce(page, NO_DISTANCES)
  await saidOnce(page, 'stop running and get medical help now')
})

test('screen reader: the answer of Plan check is said again once a stop is over', async ({ page, brands, context }) => {
  await arrive(page, brands)
  await planCheck(page)
  await underway(page)
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await saidOnce(page, CARRY_ON)
  const other = await context.newPage()
  await other.goto('/check-in')
  await group(other, /Chest/).getByLabel('Yes').check()
  await save(other)
  await expect(heading(other)).toHaveText('Check-in saved')
  await page.bringToFront()
  await page.clock.fastForward(300_000)
  await expect(page.locator('.plan-check-page')).toContainText(STOP)
  await saidOnce(page, STOP)
  await other.bringToFront()
  await other.goto('/today')
  await other.getByRole('button', { name: 'A doctor has said I can run again' }).click()
  // Before the yes: the first tab hears of it at once, and may say its answer before this one shows a distance.
  await page.evaluate(() => { window.said = [] })
  await other.getByRole('button', { name: 'Yes, a doctor has said so' }).click()
  await expect(heading(other)).toContainText('km')
  await page.bringToFront()
  await page.clock.fastForward(300_000)
  await expect(rest(page).getByText(CARRY_ON)).toBeVisible()
  await saidOnce(page, CARRY_ON)
})

test('screen reader: pain that says "Do not run" on Today takes every distance off Plan check, and is said once', async ({ page, brands, context }) => {
  await arrive(page, brands)
  await planCheck(page)
  await underway(page)
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await saidOnce(page, CARRY_ON)
  const other = await context.newPage()
  await other.goto('/check-in')
  await group(other, 'Any pain?').getByLabel('Sore').check()
  await group(other, 'Where?').getByLabel('Knee').check()
  await save(other)
  await expect(heading(other)).toBeFocused()
  await page.bringToFront()
  await page.clock.fastForward(300_000)
  await expect(page.locator('.plan-check-page')).toContainText('Do not run until it has settled.')
  await expect(page.locator('.plan-check-page')).not.toContainText(/\d ?km|Carry on/)
  await expect(page.locator('.plan-check-page').getByRole('link', { name: 'Tell us how it is now' })).toBeVisible()
  await saidOnce(page, 'Do not run until it has settled.')
})

test('screen reader: the answer to a plan that is not under way is said again once a stop is over', async ({ page, brands }) => {
  await arrive(page, brands)
  let isStopped = false
  await page.route('**/api/me', async (route) => {
    const answer = await route.fetch()
    const json = await answer.json()
    await route.fulfill({ response: answer, json: isStopped ? { ...json, stop: { headline: STOP, detail: 'Invented words.', checkInIds: ['invented'] } } : json })
  })
  await planCheck(page)
  await page.getByLabel('Your longest run in the past 30 days').fill('10')
  const headline = await page.locator('.plan-result h2.voice').innerText()
  await page.clock.runFor(3000)
  isStopped = true
  await page.clock.fastForward(300_000)
  await expect(page.locator('.plan-check-page')).toContainText(STOP)
  await page.evaluate(() => { window.said = [] })
  isStopped = false
  await page.clock.fastForward(300_000)
  await expect(page.locator('.plan-result h2.voice')).toBeVisible()
  await saidOnce(page, headline.replaceAll('\u00a0', ' ').slice(0, 12))
})

test('screen reader: after an illness, "carry on" is not said without the easy start', async ({ page }) => {
  await planCheck(page)
  await underway(page)
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await saidOnce(page, 'Carry on with your plan as it is.')
  await rest(page).getByLabel('Well again, after being ill or hurt').check()
  await saidOnce(page, 'After being ill or hurt, begin with a short, easy run.')
  await expect(rest(page).getByText('After being ill or hurt, begin with a short, easy run.')).toHaveCount(1)
})

test('screen reader: Plan check says "No distances" and "Start again" once each', async ({ page }) => {
  await planCheck(page)
  await underway(page, 'No runs')
  await rest(page).getByLabel('Still ill, or something hurts').check()
  await saidOnce(page, 'No distances while you are ill or something hurts.')
  await saidOnce(page, 'stop running and get medical help now')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await saidOnce(page, 'Start again with a short, easy run.')
})

test('screen reader: a stop that comes while Plan check is open is said once', async ({ page, brands, context }) => {
  await arrive(page, brands)
  await planCheck(page)
  const other = await context.newPage()
  await other.goto('/check-in')
  await group(other, /Chest/).getByLabel('Yes').check()
  await save(other)
  await expect(heading(other)).toHaveText('Check-in saved')
  await page.bringToFront()
  await page.clock.fastForward(300_000)
  await expect(page.locator('.plan-check-page')).toContainText(STOP)
  await expect(page.locator('.plan-check-page')).not.toContainText(/\d ?km/)
  await saidOnce(page, STOP)
})

test.describe('320 px wide, text at twice the size', () => {
  test.use({ viewport: { width: 320, height: 640 } })
  const cutOff = (input) => input.evaluate((box) => {
    document.documentElement.style.fontSize = '32px'
    return box.scrollWidth - box.clientWidth
  })
  test('a distance of two decimals is not cut off on Today or in Plan check', async ({ page, brands }) => {
    await arrive(page, brands)
    await page.goto('/today')
    const today = page.getByLabel('What does your plan say today?')
    await today.fill('22.75')
    expect(await cutOff(today)).toBe(0)
    await planCheck(page)
    await page.locator('summary', { hasText: 'See or change' }).click()
    await page.getByRole('button', { name: /^Change/ }).first().click()
    for (const name of ['Your longest run in the past 30 days', 'Distance']) {
      const box = page.getByLabel(name, { exact: true })
      await box.fill('22.75')
      expect(await cutOff(box), name).toBe(0)
    }
  })
})

test('screen reader: the numbers of a list of contents are not read out as part of its links', async ({ page }) => {
  for (const path of ['/privacy', '/terms']) {
    await page.goto(path)
    const contents = page.getByRole('navigation', { name: 'On this page' })
    await expect(contents).toBeVisible()
    // Folded away on a phone.
    const fold = contents.locator('summary')
    if (await fold.count()) await fold.click()
    const names = [...(await contents.ariaSnapshot()).matchAll(/link "(.*)"/g)].map(([, name]) => name)
    expect(names.length).toBeGreaterThan(5)
    expect(names).toEqual(await contents.getByRole('link').allTextContents())
  }
})
