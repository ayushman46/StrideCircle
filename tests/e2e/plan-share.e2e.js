import { expect, test } from './support/fixtures.js'
import { heading } from './support/steps.js'
import { buildCheck } from '../../src/lib/plancheck.js'
import { linkOf } from '../../src/lib/planshare.js'

// A plan in a link, from the one who sends it to the one who opens it. Nobody has an account, and every plan is invented.
test.use({ siteEnv: { STORE: 'sample' } })

const PLAN = 'Zanzibar club, ask Asha\nWeek 1: Tue 5 km, Thu 45 min, Sun 12 km\nWeek 2: Tue 5 km, Sun 13 km\nWeek 3: Tue 5 km, Sun 18.25 km\nWeek 4: Sun 10 km'
const DATA = '1kw1b5g12w2b5g13w3b5g18.25w4g10x2z'
const LINK = `/plan-check#plan=${DATA}`
const SHARED = 'A plan was shared with you'
const JUMPS = 'One run to look at: week 3, Sunday, 18.25 km.'

const answer = (page) => page.locator('.card.answer h2.voice')
const box = (page) => page.getByLabel('Your plan')
const longest = (page) => page.getByLabel('Your longest run in the past 30 days')
/** The longest run, and that it was in the week before the plan. */
async function ranLast(page, dist) {
  await longest(page).fill(dist)
  await page.getByRole('group', { name: 'How long before the plan was that run?' }).getByLabel('Up to 7 days before').check()
}
/** Who opened a link sees the next long run first, and all the rest after one press. */
const whole = (page) => page.getByRole('button', { name: 'See the whole check' }).click()
const shareCard = (page) => page.locator('.plan-share')
const unfold = async (page) => {
  await shareCard(page).locator('> summary').click()
  await shareCard(page).getByRole('button', { name: 'Share without a day' }).click()
}
const address = (page) => page.evaluate(() => window.location.pathname + window.location.search + window.location.hash)
const plain = async (page) => expect.poll(() => address(page)).toBe('/plan-check')

/** A stand-in for the phone's own list of apps: it notes what it was given, and `answer` says how it ends. */
const canShare = (page, answer = 'sent') => page.addInitScript((how) => {
  window.shares = []
  Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: async (what) => {
    window.shares.push(what)
    if (how !== 'sent') throw new DOMException('no', how)
  } })
}, answer)
const cannotShare = (page) => page.addInitScript(() => { delete Navigator.prototype.share })

async function paste(page, text = PLAN) {
  await page.goto('/plan-check')
  await expect(heading(page)).toHaveText('Check a plan before you run it')
  await box(page).fill(text)
}

for (const size of [{ width: 390, height: 664 }, { width: 320, height: 568 }]) {
  test.describe(`${size.width} px wide`, () => {
    test.use({ viewport: size })

    test(`plan share: a link opens with one question, and gives the answer a paste gives, ${size.width} px`, async ({ page }) => {
      await page.goto(LINK)
      await expect(page.getByRole('heading', { name: SHARED })).toBeVisible()
      await plain(page)
      await expect(page.getByText('4 weeks, 7 runs.')).toBeVisible()
      await expect(box(page)).toBeHidden()
      await expect(longest(page)).not.toBeFocused()
      // The question is on the first screen of an ordinary phone, without moving the page.
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      if (size.width === 390) await expect(longest(page)).toBeInViewport({ ratio: 1 })
      // Nothing of the plan, and no second way to share it, before the one question is answered.
      for (const gone of ['.read-rows', '.plan-share', '.card.answer']) await expect(page.locator(gone), gone).toHaveCount(0)
      // One thing to do here, so the sample is not offered in the header, also once the plan is answered.
      const sample = page.getByRole('banner').getByRole('button', { name: 'Try a sample runner' })
      await expect(sample).toHaveCount(0)
      await ranLast(page, '11')
      await whole(page)
      await expect(answer(page)).toHaveText(JUMPS)
      await expect(sample).toHaveCount(0)
      await expect(shareCard(page)).toHaveCount(1)
      const basis = await page.locator('.answer-basis p').first().innerText()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
      const small = await page.locator('main').locator('button, textarea, input:not([type=checkbox]):not([type=radio])').evaluateAll((nodes) =>
        nodes.map((node) => ({ node, box: node.getBoundingClientRect() })).filter(({ box }) => box.width > 0 && (box.height < 43.5 || box.width < 43.5)).map(({ node }) => node.outerHTML.slice(0, 90)))
      expect(small).toEqual([])

      await page.getByRole('button', { name: 'Show the plan' }).press('Enter')
      await expect(box(page)).toBeFocused()
      await expect(box(page)).toHaveValue('Week 1: Tue 5 km, Sun 12 km\nWeek 2: Tue 5 km, Sun 13 km\nWeek 3: Tue 5 km, Sun 18.25 km\nWeek 4: Sun 10 km')

    // The same address again counts as a reload, and that keeps the plan.
    await page.goto('about:blank')
      await paste(page, PLAN)
      await ranLast(page, '11')
      await expect(answer(page)).toHaveText(JUMPS)
      expect(await page.locator('.answer-basis p').first().innerText()).toBe(basis)
    })
  })
}

test('plan share: the button hands the phone a link with the plan and nothing else', async ({ page }) => {
  await canShare(page)
  await paste(page)
  // The plan can be passed on before the sender has typed a longest run.
  await expect(shareCard(page)).toContainText('Anyone with the link can read the plan.')
  await expect(shareCard(page)).toContainText('2 lines we could not check are left out of the link.')
  await ranLast(page, '11')
  await unfold(page)
  await shareCard(page).getByRole('button', { name: 'Share the plan as a link' }).click()
  const [{ text, url }] = await page.evaluate(() => window.shares)
  expect(url).toBe(`${new URL(page.url()).origin}${LINK}`)
  expect(text).toBe('Our training plan. Open it and type your longest run of the past 30 days. You see which run is a big jump for you. No account.')
  await plain(page)

  // A plan under way is one runner's own.
  await page.getByLabel('Which week starts next?').selectOption({ index: 1 })
  await expect(shareCard(page)).toHaveCount(0)
  // Nor is one with the changes that fit this runner, also when no week is chosen any more.
  const rest = page.locator('.plan-rest')
  await rest.getByLabel('Which week starts next?').selectOption('2')
  await rest.getByLabel('Your longest run in the 30 days before week 1').fill('11')
  await rest.getByRole('group', { name: 'How did week 1 go?' }).getByLabel('As in the plan').check()
  await rest.getByLabel('Well, and nothing hurts').check()
  await rest.getByRole('button', { name: 'Use these changes in my plan' }).click()
  await rest.getByLabel('Which week starts next?').selectOption('')
  await expect(longest(page)).toBeVisible()
  await expect(shareCard(page)).toHaveCount(0)
})

test('plan share: closing the list of apps says nothing, and a browser that refuses gives the link to copy', async ({ page }) => {
  await canShare(page, 'AbortError')
  await paste(page)
  await unfold(page)
  await shareCard(page).getByRole('button', { name: 'Share the plan as a link' }).click()
  await expect.poll(() => page.evaluate(() => window.shares.length)).toBe(1)
  await expect(shareCard(page).getByRole('button', { name: 'Share the plan as a link' })).toBeVisible()
  await expect(shareCard(page).getByRole('alert')).toHaveCount(0)

  await canShare(page, 'NotAllowedError')
  await paste(page)
  await unfold(page)
  await shareCard(page).getByRole('button', { name: 'Share the plan as a link' }).click()
  await expect(shareCard(page).getByRole('alert')).toHaveText('This browser could not share it. Copy the link instead.')
  await expect(shareCard(page).getByRole('button', { name: 'Copy the plan as a link' })).toBeVisible()
})

test('plan share: where a browser cannot share, the link is copied', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium lets a test read the clipboard')
  await cannotShare(page)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await paste(page)
  await unfold(page)
  await shareCard(page).getByRole('button', { name: 'Copy the plan as a link' }).click()
  await expect(shareCard(page).getByText('Copied. Paste it into a message.')).toBeVisible()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied.split('\n').at(-1)).toBe(`${new URL(page.url()).origin}${LINK}`)
  await ranLast(page, '11')
  await page.getByRole('button', { name: 'Copy this check' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/\n\nCheck a plan: http:\/\/[^/]+\/plan-check$/)
})

test('plan share: nothing of the plan reaches the server, and the page looks the same to a preview', async ({ page }) => {
  const head = () => page.evaluate(() => [document.title, ...[...document.querySelectorAll('meta[name], meta[property], link[rel=canonical]')].map((node) => node.outerHTML)])
  await page.goto('/plan-check')
  await expect(heading(page)).toBeVisible()
  const before = await head()

  await page.goto('about:blank')
  const sent = []
  page.on('request', (request) => sent.push(`${request.url().replace(/#.*$/, '')} ${JSON.stringify(request.headers())} ${request.postData() ?? ''}`))
  // What the browser asks for when it opens the link, with no "#" in it.
  const response = await page.goto(LINK)
  await expect(page.getByRole('heading', { name: SHARED })).toBeVisible()
  await ranLast(page, '11')
  await whole(page)
  await expect(answer(page)).toHaveText(JUMPS)
  await plain(page)
  await page.getByRole('link', { name: 'Privacy' }).first().click()
  await expect(heading(page)).not.toHaveText('Check a plan before you run it')
  await page.waitForLoadState('networkidle')
  expect(sent.length).toBeGreaterThan(0)
  for (const request of sent) expect(request).not.toMatch(/18\.25|b5g12|plan=/)
  const html = await response.text()
  expect(html).toContain('<title>Plan check | Stride Circle</title>')
  expect(html).not.toMatch(/18\.25|b5g12/)

  await page.goto('about:blank')
  await page.goto(LINK)
  await expect(page.getByRole('heading', { name: SHARED })).toBeVisible()
  expect(await head()).toEqual(before)
  expect(await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]))).not.toMatch(/18\.25|b5g12/)
})

test('plan share: the plan is still there after a reload, and after Back, until another one takes its place', async ({ page }) => {
  await page.goto(LINK)
  const there = async () => {
    await expect(page.getByText('4 weeks, 7 runs.')).toBeVisible()
    await expect(page.getByText('2 lines of the plan could not be checked and are not here. Ask for the whole plan too.')).toBeVisible()
    await plain(page)
  }
  await there()
  await page.reload()
  await there()
  // Back from a page of ours: what was typed is still there too.
  await ranLast(page, '11')
  await whole(page)
  await page.getByRole('link', { name: 'Privacy' }).first().click()
  await expect(box(page)).toHaveCount(0)
  await page.goBack()
  await there()
  await expect(longest(page)).toHaveValue('11')
  await whole(page)
  await expect(answer(page)).toHaveText(JUMPS)
  // And from somewhere else. What was typed is stored nowhere.
  expect(await page.evaluate(() => JSON.stringify([history.state, { ...localStorage }, { ...sessionStorage }]))).not.toMatch(/longest|"11"/)
  await page.goto('about:blank')
  await page.goBack()
  await there()

  await page.getByRole('button', { name: 'Show the plan' }).click()
  await box(page).fill('Mon 5 km')
  await expect(page.getByRole('heading', { name: SHARED })).toHaveCount(0)
  await page.reload()
  await expect(box(page)).toHaveValue('')
  await expect(page.getByRole('heading', { name: SHARED })).toHaveCount(0)
})

test('plan share: the answer is the one the sender has, also for a last run that is training', async ({ page }) => {
  await canShare(page)
  await paste(page, 'Week 1: Sun 10 km\nWeek 2: Sun 11 km\nWeek 3: Sun 20 km\nWeek 4: Sun City race')
  await ranLast(page, '10')
  const said = async () => [await answer(page).innerText(), await page.locator('.answer-basis p').first().innerText(), await page.getByRole('button', { name: 'Copy the changed plan' }).count()]
  await expect(answer(page)).toHaveText('One run to look at: week 3, Sunday, 20.0 km.')
  const sender = await said()
  await unfold(page)
  await shareCard(page).getByRole('button', { name: 'Share the plan as a link' }).click()
  const [{ url }] = await page.evaluate(() => window.shares)
  await page.goto('about:blank')
  await page.goto(url)
  await expect(page.getByText('1 line of the plan could not be checked and is not here. Ask for the whole plan too.')).toBeVisible()
  await ranLast(page, '10')
  await whole(page)
  await expect(answer(page)).toHaveText('One run to look at: week 3, Sunday, 20.0 km.')
  expect(await said()).toEqual(sender)
})

test('plan share: a kept plan stays until the runner says otherwise', async ({ page }) => {
  const own = 'Week 1: Tue 4 km, Sun 7 km\nWeek 2: Tue 4 km, Sun 7.5 km\nWeek 3: Tue 4 km, Sun 8 km'
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('stride-plan'))?.text)
  await page.goto('/privacy')
  await page.evaluate((text) => localStorage.setItem('stride-plan', JSON.stringify({ v: 1, text, longest: '7', longestUnit: 'km', from: 2, past: { 1: { how: 'done', typed: '' } }, start: '7' })), own)

  await page.goto('about:blank')
  await page.goto(LINK)
  await expect(page.getByText('This browser keeps a plan of yours. Opening the shared one does not delete it.')).toBeVisible()
  await expect(box(page)).toHaveValue(own)
  await plain(page)
  // The question is asked again after a reload, and an answer is not.
  await page.reload()
  await page.getByRole('button', { name: 'Keep my plan' }).click()
  await expect(page.getByRole('heading', { name: SHARED })).toHaveCount(0)
  await expect(page.locator('#main')).toBeFocused()
  await expect(box(page)).toHaveValue(own)
  await page.reload()
  await expect(box(page)).toHaveValue(own)
  await expect(page.getByRole('heading', { name: SHARED })).toHaveCount(0)

  await page.goto('about:blank')
  await page.goto(LINK)
  await page.getByRole('button', { name: 'Open the shared plan' }).click()
  await expect(page.getByText('4 weeks, 7 runs.')).toBeVisible()
  await ranLast(page, '11')
  await whole(page)
  await expect(answer(page)).toHaveText(JUMPS)
  expect(await kept()).toBe(own)
  // Only this press takes its place, and it says so.
  const rest = page.locator('.plan-rest')
  await rest.getByLabel('Which week starts next?').selectOption('2')
  await rest.getByLabel('Your longest run in the 30 days before week 1').fill('11')
  await rest.getByRole('group', { name: 'How did week 1 go?' }).getByLabel('As in the plan').check()
  await rest.getByLabel('Well, and nothing hurts').check()
  await expect(page.getByText('It takes the place of the plan this browser keeps now.')).toBeVisible()
  expect(await kept()).toBe(own)
  await page.getByRole('button', { name: 'Keep this plan in this browser' }).click()
  await expect.poll(kept).toContain('Week 3: Tue 5 km, Sun 18.25 km')
  await page.reload()
  await expect(page.getByRole('heading', { name: SHARED })).toHaveCount(0)
  expect(await kept()).toContain('Week 3: Tue 5 km, Sun 18.25 km')
})

test('plan share: a link opened in a page that is in use asks first', async ({ page }) => {
  await paste(page, 'Week 1: Sun 7 km')
  await page.evaluate((hash) => { window.location.hash = hash }, `plan=${DATA}`)
  await expect(page.getByText('If you open it, it takes the place of what is on this page now.')).toBeVisible()
  await expect(box(page)).toHaveValue('Week 1: Sun 7 km')
  await plain(page)
  await page.getByRole('button', { name: 'Open the shared plan' }).click()
  await expect(page.getByText('4 weeks, 7 runs.')).toBeVisible()
})

test('plan share: a link that is damaged, too long or not ours opens nothing', async ({ page }) => {
  const bad = [DATA.slice(0, -4), '', `1k${'w1a5'.repeat(600)}z`, '7VjbbhoxEP2VaF-JtN67_dYkqC9NpapRX', '<img src=x onerror=alert(1)>', `1k${'w1a5'.repeat(200000)}z`]
  for (const data of bad) {
    await page.goto('about:blank')
    await page.goto(`/plan-check#plan=${data}`)
    await expect(page.locator('.plan-check-page').getByRole('alert')).toHaveText('We could not open this plan. Ask for it again, or paste it.')
    await expect(box(page)).toHaveValue('')
    await plain(page)
  }
  await box(page).fill('Week 1: Sun 7 km')
  await expect(answer(page)).toBeVisible()
})

const TODAY = '2027-01-02T09:00:00'
const PHONES = [{ width: 390, height: 844 }, { width: 320, height: 568 }]
const nextRun = (page) => page.locator('.plan-next')
const open = async (page, text) => {
  await page.clock.setFixedTime(TODAY)
  await page.goto(linkOf(buildCheck({ text }), '').url)
  await expect(page.getByRole('heading', { name: SHARED })).toBeVisible()
}
const fitsThePhone = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
const shot = async (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}-${page.viewportSize().width}.png`, fullPage: true })
const BEFORE = '2027-01-04: 5 km\n2027-01-10: 8 km\n2027-01-17: 9 km\n2027-01-24: 14 km\n2027-01-31: 15 km'
const UNDER_WAY = '2026-12-14: 5 km\n2026-12-20: 8 km\n2026-12-27: 9 km\n2027-01-03: 11 km\n2027-01-10: 16 km'

for (const size of PHONES) {
  test.describe(`next run, ${size.width} px wide`, () => {
    test.use({ viewport: size })

    test(`plan share: the next long run comes first, and all else is one press away, ${size.width} px`, async ({ page }) => {
      await open(page, BEFORE)
      await ranLast(page, '6')
      await expect(nextRun(page).getByRole('heading')).toHaveText('Your next long run: Sunday 10 January.')
      await expect(nextRun(page)).toContainText('Plan: 8.0 km. Your guide: 6.6 km.')
      await expect(nextRun(page)).toContainText('It is past your guide. Tell whoever shared the plan before Sunday 10 January.')
      await expect(nextRun(page)).toContainText('A bigger jump comes later: week 3, 24 January, 14.0 km.')
      for (const later of ['.card.answer', '.plan-cost', '.plan-take', '.read-rows', '.plan-rest']) await expect(page.locator(later), later).toHaveCount(0)
      await expect(nextRun(page).getByRole('button', { name: 'Keep this plan in this browser' })).toBeVisible()
      await fitsThePhone(page)
      await shot(page, 'past')
      const button = page.getByRole('button', { name: 'See the whole check' })
      expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44)
      await button.press('Enter')
      await expect(answer(page)).toHaveText('Look at this run first: week 1, 10 January, 8.0 km.')
      await expect(page.locator('.plan-rest')).toHaveCount(1)
      await expect(page.getByRole('heading', { name: 'What this check is, and is not' })).toBeVisible()
      await page.getByRole('button', { name: 'Hide the whole check' }).click()
      await expect(page.locator('.card.answer')).toHaveCount(0)

      await ranLast(page, '8')
      await expect(nextRun(page)).toContainText('Plan: 8.0 km. Your guide: 8.8 km.')
      await expect(nextRun(page)).toContainText('It fits, if you are well.')
      await expect(nextRun(page)).toContainText('Ill, or something hurts? Then do not go by this page.')
      await expect(nextRun(page).locator('.next-later')).toContainText('14.0 km')
      await shot(page, 'fits')

      await page.getByLabel('I have not run in the past 30 days').check()
      await expect(nextRun(page)).toContainText('We give no distance.')
      await expect(nextRun(page)).toContainText('begin with a short, easy run')
      await expect(nextRun(page)).not.toContainText('Your guide:')
      await shot(page, 'none')
    })

    test(`plan share: a plan under way asks about the weeks behind first, ${size.width} px`, async ({ page }) => {
      await open(page, UNDER_WAY)
      const rest = page.locator('.plan-rest')
      await expect(rest.getByLabel('Which week starts next?')).toHaveValue('3')
      await expect(rest).toContainText('By the dates of the plan, week 3 is next.')
      await expect(nextRun(page)).toHaveCount(0)
      await rest.getByLabel('Your longest run in the 30 days before week 1').fill('8')
      for (const week of [1, 2]) await rest.getByRole('group', { name: `How did week ${week} go?` }).getByLabel('As in the plan').check()
      await expect(nextRun(page)).toHaveCount(0)
      const when = rest.getByRole('group', { name: /How long before week 1/ })
      const well = rest.getByLabel('Well, and nothing hurts')
      await well.check()
      if (await when.count()) await when.first().getByLabel('Up to 7 days before').check()
      await expect(nextRun(page).getByRole('heading')).toHaveText('Your next long run: Sunday 3 January.')
      await expect(nextRun(page)).toContainText('Plan: 11.0 km. Your guide: 9.9 km.')
      await expect(nextRun(page)).toContainText('Tell whoever shared the plan before Sunday 3 January.')
      await expect(rest.getByText('The next two weeks')).toBeHidden()
      await fitsThePhone(page)
      await shot(page, 'underway')
      await rest.getByText('See the whole check of the weeks ahead').click()
      await expect(rest.getByText('The next two weeks')).toBeVisible()

      await rest.getByLabel('Still ill, or something hurts').check()
      await expect(nextRun(page)).toHaveCount(0)
      await expect(page.getByText('No distances while you are ill or something hurts.').first()).toBeVisible()
      await shot(page, 'ill')
    })
  })
}

test('plan share: with no dates it is week 1, in miles too, and the way to another week is there', async ({ page }) => {
  await open(page, 'Week 1: Tue 3 mi, Sun 8 mi\nWeek 2: Sun 8 mi\nWeek 3: Sun 9 mi')
  await ranLast(page, '6')
  await expect(nextRun(page)).toContainText('Your next long run: week 1, Sunday.')
  await expect(nextRun(page)).toContainText('Plan: 8.0 mi. Your guide: 6.6 mi.')
  await expect(nextRun(page)).toContainText('The plan does not say when it starts, so this is its first week, week 1.')
  await page.getByRole('button', { name: /^Already started, or missed some runs/ }).click()
  await expect(page.getByLabel('Which week starts next?')).toBeFocused()
})

test('plan share: whoever pastes a plan sees the page as it was', async ({ page }) => {
  await paste(page, 'Week 1: Tue 5 km, Sun 8 km\nWeek 2: Sun 9 km')
  await ranLast(page, '6')
  await expect(answer(page)).toHaveText('One run to look at: week 1, Sunday, 8.0 km.')
  await expect(nextRun(page)).toHaveCount(0)
})

test('plan share: the sender is asked when week 1 starts, and the link holds that day', async ({ page }) => {
  await page.clock.setFixedTime(TODAY)
  await cannotShare(page)
  await paste(page, 'Week 1: Tue 5 km, Sun 8 km\nWeek 2: Sun 9 km')
  await shareCard(page).locator('> summary').click()
  await expect(shareCard(page).getByRole('button', { name: 'Copy the plan as a link' })).toHaveCount(0)
  await shareCard(page).getByLabel('When does week 1 start?').fill('2027-01-04')
  await shareCard(page).getByRole('button', { name: 'Use this day' }).click()
  await expect(shareCard(page)).toContainText('Week 1 starts on Monday, 4 January 2027.')
  await expect(shareCard(page).getByRole('button', { name: 'Copy the plan as a link' })).toBeVisible()
  await page.goto('about:blank')
  await page.goto('/plan-check#plan=1kb20270104w1b5g8w2g9z')
  await ranLast(page, '8')
  await expect(nextRun(page).getByRole('heading')).toHaveText('Your next long run: Sunday 10 January.')
  // It is kept from here, and comes back on the front page.
  await nextRun(page).getByRole('button', { name: 'Keep this plan in this browser' }).click()
  await expect(nextRun(page)).toContainText('This plan is kept in this browser.')
  await expect(nextRun(page)).toContainText('Your guide: 8.8 km.')
  await shot(page, 'kept')
  await page.goto('/')
  await expect(page.locator('.kept-plan')).toBeVisible()
})

for (const size of PHONES) {
  test.describe(`one run, ${size.width} px wide`, () => {
    test.use({ viewport: size })
    test(`plan share: 180 km is asked about before it counts, ${size.width} px`, async ({ page }) => {
      for (const arrive of [() => open(page, BEFORE), () => paste(page, BEFORE)]) {
        await arrive()
        await longest(page).fill('180')
        await expect(page.getByText('180 km in one run? If it is a week’s total, type the longest single run.')).toBeVisible()
        await expect(nextRun(page)).toHaveCount(0)
        await expect(page.getByText('198.0 km')).toHaveCount(0)
        await fitsThePhone(page)
        await shot(page, 'one')
        await page.getByRole('button', { name: 'Yes, one run' }).click()
        await expect(longest(page)).toBeFocused()
        await expect(page.getByText('180 km in one run?')).toHaveCount(0)
        await page.getByLabel('Up to 7 days before').check()
        await expect(page.locator('.plan-next, .card.answer').first()).toBeVisible()
        // Not again for the same number.
        await longest(page).fill('8')
        await longest(page).fill('180')
        await expect(page.getByRole('button', { name: 'Yes, one run' })).toHaveCount(0)
        await page.goto('about:blank')
      }
      await page.goto('/')
      const box = page.getByLabel('Your longest run in the past 30 days')
      await box.fill('180')
      await expect(page.getByText('180 km in one run?')).toBeVisible()
      await expect(page.getByText('198.0 km')).toHaveCount(0)
      await fitsThePhone(page)
      await page.getByRole('button', { name: 'Yes, one run' }).click()
      await expect(box).toBeFocused()
      await expect(page.getByText('198.0 km').first()).toBeVisible()
    })
  })
}
