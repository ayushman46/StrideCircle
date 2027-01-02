import { expect, test } from './support/fixtures.js'
import { heading } from './support/steps.js'

// A yes to chest pain reaches every page of this browser, also when our server cannot be asked. Sample runners only.
test.use({ siteEnv: { STORE: 'sample' } })

const STOP = 'Stop running and get medical help now.'
const WAIT = 'No distances until we can check your account.'
const PLAN = 'Week 1: 5 km, 8 km, 10 km\nWeek 2: 5 km, 8 km, 18 km'
const LIMIT = /^Up to [\d.]+\skm is a sensible limit today\.$/
const DISTANCE = /\d\s?km/
const help = (page) => page.getByRole('region', { name: 'Medical help' })

async function openSample(page) {
  await page.goto('/')
  await page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first().click()
  await page.waitForURL(/\/today$/)
  await expect(heading(page)).toHaveText(LIMIT)
}
async function sayYes(page) {
  await page.goto('/check-in')
  await page.getByRole('group').first().getByLabel('Yes', { exact: true }).check()
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(heading(page)).toHaveText('Check-in saved')
}
const noAccount = (context) => context.route('**/api/me', (route) => route.abort())

test('a second yes a few seconds after a doctor cleared the first stops everything again', async ({ page }) => {
  await openSample(page)
  await sayYes(page)
  await page.goto('/today')
  await page.getByRole('button', { name: 'A doctor has said I can run again' }).click()
  await page.getByRole('button', { name: 'Yes, a doctor has said so' }).click()
  await expect(heading(page)).toHaveText(LIMIT)
  await sayYes(page)
  await expect(help(page)).toContainText(STOP)
  await page.goto('/today')
  await expect(heading(page)).toHaveText(STOP)
})

test('a stopped runner gets no distance on Plan check or the front page while the account cannot be reached', async ({ page, context, expected }) => {
  expected.console.push(/Failed to load resource/)
  await openSample(page)
  await sayYes(page)
  // A plan kept in this browser would otherwise be checked at once.
  await page.evaluate((text) => localStorage.setItem('stride-plan', JSON.stringify({ v: 1, text, longest: '10' })), PLAN)
  await noAccount(context)
  for (const path of ['/plan-check', '/']) {
    await page.goto(path)
    await expect(page.getByText(WAIT), path).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('main'), path).not.toContainText(DISTANCE)
  }
  await page.goto('/plan-check')
  await expect(page.getByText(WAIT)).toBeVisible({ timeout: 15_000 })
  await context.unroute('**/api/me')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(help(page)).toContainText(STOP)
})

test('a slow account: Plan check waits for a browser that has had a runner', async ({ page, context }) => {
  await openSample(page)
  let letGo
  const held = new Promise((resolve) => (letGo = resolve))
  await context.route('**/api/me', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/plan-check')
  await expect(page.getByText('Checking your account.')).toBeVisible()
  await expect(page.getByLabel('Your plan')).toHaveCount(0)
  letGo()
  await expect(page.getByLabel('Your plan')).toBeVisible()
})

test('a runner who is told not to run on Today gets no distance from a plan while that answer is slow or fails', async ({ page, context, expected }) => {
  await openSample(page)
  await page.evaluate((text) => localStorage.setItem('stride-plan', JSON.stringify({ v: 1, text, longest: '10' })), PLAN)
  let letGo
  const held = new Promise((resolve) => (letGo = resolve))
  await context.route('**/api/today*', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/plan-check')
  await expect(page.getByText('Checking your account.')).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(DISTANCE)
  letGo()
  await expect(page.getByRole('main')).toContainText('18.0 km')
  // The card of the kept plan on the front page goes by the same answer.
  expected.console.push(/Failed to load resource/)
  await context.unroute('**/api/today*')
  await context.route('**/api/today*', (route) => route.abort())
  await page.goto('/')
  await expect(page.locator('.kept-place')).toContainText(WAIT, { timeout: 15_000 })
  await expect(page.locator('.kept-place')).not.toContainText(DISTANCE)
})

// A plan under way: then the kept plan, the weeks from here, a change further ahead and a shared plan all have something to say.
const UNDER_WAY = { v: 1, text: `${PLAN}\nWeek 3: 5 km, 8 km, 12 km\nWeek 4: 5 km, 8 km, 14 km`, longest: '10', longestUnit: 'km', from: 2, past: { 1: { how: 'done', typed: '', unit: 'km' } } }
const hurt = async ({ context, site }) => {
  const saved = await context.request.post('/api/checkins', { data: { unwell: false, pain: 3, area: 'knee' }, headers: { 'sec-fetch-site': 'same-origin', origin: new URL(site.url).origin } })
  expect(saved.status()).toBe(201)
}
const SHARED = '/plan-check#plan=1kw1c5f8g10w2c5f8g18z'
for (const [who, prepare] of [
  ['stopped', ({ page }) => sayYes(page)],
  ['stopped, with the account out of reach', async ({ page, context }) => {
    await sayYes(page)
    await noAccount(context)
  }],
  ['told to rest', hurt],
  ['told to rest, with only Today out of reach', async ({ context, site }) => {
    await hurt({ context, site })
    await context.route('**/api/today*', (route) => route.fulfill({ status: 503, json: { error: { code: 'down', message: 'Try again later.' } } }))
  }],
  // The sample runner has recent runs, so the answer for one without any is made here: nothing to run until the pain has gone.
  ['told to wait until the pain has gone', ({ context }) => context.route('**/api/today*', async (route) => {
    const json = await (await route.fetch()).json()
    Object.assign(json.safe, { status: 'needs_input', headline: 'You reported foot pain. Start short once it has gone.', detail: 'Wait until it has gone.', rest: false, wait: true, limitKm: null, shortKm: null, longestKm: null, numbers: [] })
    await route.fulfill({ json })
  })],
]) {
  test(`no distance from a kept, a shared or a changed plan: a runner ${who}`, async ({ page, context, site, expected }) => {
    expected.console.push(/Failed to load resource/)
    await page.goto('/')
    await page.evaluate((plan) => localStorage.setItem('stride-plan', JSON.stringify(plan)), UNDER_WAY)
    // It does name distances for a visitor, so its silence below means something.
    await page.goto('/')
    await expect(page.locator('.kept-place')).toContainText(DISTANCE)
    await openSample(page)
    await prepare({ page, context, site })
    for (const path of ['/plan-check', SHARED, '/']) {
      await page.goto('/privacy')
      await page.goto(path)
      const part = page.locator(path === '/' ? '.kept-place, .hero-tool' : 'main')
      await expect(part.filter({ hasText: /No distances until|medical help|Do not run|once it has gone/ }).first(), path).toBeVisible({ timeout: 15_000 })
      await page.clock.runFor(2000)
      expect((await page.locator(path === '/' ? '.kept-place' : 'main').allInnerTexts()).join(' '), path).not.toMatch(DISTANCE)
    }
    // The page for a runner's own files: read or not, no answer.
    await page.goto('/my-runs')
    await expect(page.getByRole('main').filter({ hasText: /No distances until|medical help|Do not run|once it has gone/ })).toBeVisible({ timeout: 15_000 })
    const sample = page.getByRole('button', { name: 'Try it with invented runs' })
    if ((await sample.count()) > 0) {
      await sample.click()
      await page.getByLabel('Well, and nothing hurts').check()
      await page.clock.runFor(2000)
    }
    await expect(page.getByRole('main')).not.toContainText(/sensible limit|big step|Limit/)
  })
}

test('a visitor who was never signed in is not held up, and neither is the next person after a runner left', async ({ page, context, expected }) => {
  expected.console.push(/Failed to load resource/)
  const works = async () => {
    await page.goto('/plan-check')
    await page.getByLabel('Your plan').fill(PLAN)
    await page.getByLabel('Your longest run in the past 30 days').fill('10')
    await expect(page.getByRole('main')).toContainText('18.0 km')
    await page.goto('/')
    await expect(page.locator('.hero-tool h2')).toHaveText('Up to 11.4 km is a sensible limit today.')
  }
  await noAccount(context)
  await works()
  expect(await page.evaluate(() => localStorage.length)).toBe(0)

  await context.unroute('**/api/me')
  await openSample(page)
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['stride-signed-in'])
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Leave the sample' }).click()
  await page.waitForURL(/\/$/)
  await expect(page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first()).toBeVisible()
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
  await noAccount(context)
  await works()
})

test('the other open tabs drop their distances as soon as the yes is saved, with nobody touching them', async ({ page, context }) => {
  await openSample(page)
  const tabs = []
  for (const path of ['/today', '/plan', '/plan-check']) {
    const tab = await context.newPage()
    await tab.goto(path)
    await expect(heading(tab)).toBeVisible()
    await expect(help(tab)).toHaveCount(0)
    tabs.push(tab)
  }
  await sayYes(page)
  for (const tab of tabs) {
    await expect(tab.getByRole('main')).toContainText(STOP)
    // The distance of a run already done stays on Today.
    await expect(tab.getByRole('main')).not.toContainText(/sensible limit|Inside the limit|No run here goes past|Your plan/)
  }
})

test('a tab that comes back into view asks again at once, for a yes said on another device', async ({ page, context }) => {
  await openSample(page)
  await page.goto('/plan')
  await expect(page.getByRole('main')).toContainText(DISTANCE)
  // Not through the page, so no tab is told.
  const saved = await context.request.post('/api/checkins', { data: { unwell: true, pain: 0 }, headers: { 'sec-fetch-site': 'same-origin', origin: new URL(page.url()).origin } })
  expect(saved.status()).toBe(201)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
  await expect(page.getByRole('main')).toContainText(STOP)
  await expect(page.getByRole('main')).not.toContainText(DISTANCE)
})

test('the first questions say nothing of safe, and a stopped runner is told there too', async ({ page }) => {
  await openSample(page)
  await page.goto('/welcome')
  await expect(page.getByText('This sets your limit for today.')).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(/\bsafe\b/i)
  await sayYes(page)
  await page.goto('/welcome')
  await expect(help(page)).toContainText(STOP)
})

test('a little pain holds the limit of Today down: Plan check, the card of a kept plan and /my-runs say so and stay under it', async ({ page }) => {
  await openSample(page)
  const text = 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: Tue 5 km, Sun 12 km'
  await page.evaluate((kept) => localStorage.setItem('stride-plan', JSON.stringify(kept)), { v: 1, text, longest: '10', longestUnit: 'km', when: '7', start: '10', startBy: 'own', startUnit: 'km', startWhen: '7', from: 2, past: { 1: { how: 'done', typed: '', unit: 'km' } } })
  const km = await page.evaluate(async () => {
    await fetch('/api/checkins', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unwell: false, pain: 1, area: 'knee', side: 'left' }) })
    return (await (await fetch('/api/today')).json()).safe.painKm
  })
  expect(km).toBeGreaterThan(0)
  const line = 'Today says: You reported a little left knee pain'
  const limit = `no run over ${km.toFixed(1)} km`
  // What is past the limit stands there only as what the plan had, or as what was run.
  const over = async (place) => [...(await place.innerText()).replace(/, not [\d.]+\s?km/g, '').matchAll(/([\d.]+)\s?km/g)].map(([, figure]) => Number(figure)).filter((figure) => figure > km)

  await page.goto('/plan-check')
  const rest = page.locator('.plan-rest')
  await rest.getByLabel('Well, and nothing hurts').check()
  await expect(rest).toContainText(line)
  await expect(rest.locator('.rest-answer')).toContainText(limit)
  await expect(rest.getByRole('link', { name: 'See Today' })).toHaveAttribute('href', '/today')
  await expect(rest.getByText(/Week 3, /)).toHaveCount(0)
  expect(await over(rest.locator('.found').first())).toEqual([])
  await expect(rest.getByRole('button', { name: /calendar file/ })).toHaveCount(0)
  // The plan as it is written, before a week is chosen.
  await rest.getByLabel('Which week starts next?').selectOption('')
  await expect(page.locator('.plan-result')).toContainText(line)
  await expect(page.getByRole('button', { name: 'Copy the changed plan' })).toHaveCount(0)

  await page.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem('stride-plan'))
    localStorage.setItem('stride-plan', JSON.stringify({ ...kept, from: 2, past: { 1: { how: 'done', typed: '', unit: 'km' } }, still: null }))
  })
  await page.goto('/')
  const card = page.locator('.kept-plan')
  const stay = card.getByRole('button', { name: /Not over yet/ })
  if (await stay.count()) await stay.click()
  await card.getByLabel('Well, and nothing hurts').check()
  await expect(card).toContainText(line)
  await expect(card.locator('.kept-answer')).toContainText(limit)
  await expect(card).not.toContainText('Planned longest run')
  expect(await over(card.locator('.kept-answer'))).toEqual([])

  await page.goto('/my-runs')
  await page.getByRole('button', { name: 'Try it with invented runs' }).click()
  await page.getByLabel('Well, and nothing hurts').check()
  await expect(page.getByText(line).first()).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('is a sensible limit')
})
