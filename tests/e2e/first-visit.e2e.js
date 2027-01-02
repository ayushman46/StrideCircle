import { expect, test } from './support/fixtures.js'
import { heading } from './support/steps.js'

// What a first visitor meets while the site has only the sample runner.
test.use({ siteEnv: { STORE: 'sample' } })

const pageName = (page) => page.locator('p[role="status"].visually-hidden').first()

async function openSample(page) {
  await page.goto('/')
  await page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first().click()
  await page.waitForURL(/\/today$/)
  // The front page's own heading also has "km" in it, and its plan box the same name. Both can still be there for a moment.
  await expect(heading(page)).not.toContainText('Is that too far today?')
  await expect(heading(page)).toContainText('km')
}

test('first visit: the front page says what works today, and the connect page is named for what it says', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('A free second opinion for runners, beside Runna, Garmin Coach or any other plan.')).toBeVisible()
  const works = page.getByRole('main').locator('section', { has: page.getByRole('heading', { name: 'What works today' }) })
  await expect(works.getByRole('listitem')).toHaveText([
    'The box at the top of this page, for your own runs, on any day. Nothing you type there is saved or sent.',
    'Plan check, for a whole plan of your own. It needs no account.',
    'Your own runs, from files that your watch or running app exported. Your browser reads them, and nothing is sent.',
    'The sample runner, for a look at every answer with made-up runs.',
    'Linking your own watch is not open yet, so there is nothing to sign up for.',
  ])
  await expect(page.getByText('None yet.')).toHaveCount(0)

  await page.goto('/connect')
  await expect(heading(page)).toHaveText('Linking a watch is not open yet')
  await expect(page).toHaveTitle('Linking a watch is not open yet | Stride Circle')
})

test('first visit: a screen reader is told the name of the page after every move, back and forward too', async ({ page }) => {
  await page.goto('/terms')
  await expect(heading(page)).toHaveText('Terms')
  await expect(pageName(page), 'the browser reads the title of a page it loads').toHaveText('')
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click()
  await expect(pageName(page)).toHaveText('Privacy')
  await page.getByRole('contentinfo').getByRole('link', { name: 'Our accuracy' }).click()
  await expect(pageName(page)).toHaveText('Our accuracy')
  await page.goBack()
  await expect(pageName(page)).toHaveText('Privacy')
  await page.goBack()
  await expect(pageName(page)).toHaveText('Terms')
  await page.goForward()
  await expect(pageName(page)).toHaveText('Privacy')
  // The front page has no name of its own in its title, and is still announced.
  await page.getByRole('banner').getByRole('link', { name: 'Stride Circle' }).click()
  await expect(pageName(page)).toHaveText('Stride Circle: a second opinion on your running plan')
  await page.goBack()
  await expect(pageName(page)).toHaveText('Privacy')
})

test('first visit: on a small phone the save button never covers the warning after a yes to chest pain', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 }) // an iPhone with the browser's own bars showing
  await openSample(page)
  await page.goto('/check-in')
  const save = page.getByRole('button', { name: 'Save check-in' })
  await expect(save).toBeVisible()
  expect(await save.evaluate((node) => getComputedStyle(node.parentElement).position), 'pinned while there is room').toBe('sticky')

  await page.getByRole('group').first().getByLabel('Yes', { exact: true }).check()
  const warning = page.locator('.checkin .stop-notice')
  await expect(warning).toContainText('If you save this, we give no running advice until a doctor has said you can run again.')
  const gap = async () => (await save.boundingBox()).y - ((await warning.boundingBox()).y + (await warning.boundingBox()).height)
  expect(await gap(), 'the button stands under the warning').toBeGreaterThanOrEqual(0)

  // A window too low for the form and a pinned button together: the button waits at the end of the form.
  await page.getByRole('group').first().getByLabel('No', { exact: true }).check()
  await page.setViewportSize({ width: 360, height: 640 })
  expect(await save.evaluate((node) => getComputedStyle(node.parentElement).position)).toBe('static')
})

test('first visit: after a sore check-in Today says the instruction in full once, and no warning is lost', async ({ page }) => {
  await openSample(page)
  await page.goto('/check-in')
  await page.getByLabel('Sore', { exact: true }).check()
  await page.getByLabel('Knee', { exact: true }).check()
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(heading(page)).toHaveText('Check-in saved')
  await page.getByRole('link', { name: 'Open Today' }).click()

  const main = page.getByRole('main')
  await expect(heading(page)).toHaveText('Do not run until it has settled.')
  const answer = main.locator('.card.answer')
  await expect(answer).toContainText('If it keeps coming back, see a physiotherapist.')
  // The week's card still gives the instruction and the way to the plan. Only the paragraph that is word for word
  // the one in the answer above is left out.
  const week = main.locator('section', { hasText: 'One thing to do this week' })
  await expect(week.getByRole('heading')).toHaveText('Do not run until it has settled.')
  await expect(week.getByRole('link', { name: 'See a simple 7-day plan' })).toBeVisible()
  await expect(main.getByText('If it keeps coming back, see a physiotherapist.', { exact: false })).toHaveCount(1)
  await expect(main.getByRole('region', { name: 'Pain' })).toContainText('Do not run until it has settled.')
})

test('first visit: a week’s tip that says something of its own is shown in full', async ({ page }) => {
  await openSample(page)
  const week = page.getByRole('main').locator('section', { hasText: 'One thing to do this week' })
  await expect(week.getByRole('heading')).toHaveText('Keep doing what you are doing.')
  await expect(week.locator('p:not(.eyebrow)')).toContainText('Leave hard efforts for later.')
})

test('first visit: with a little pain the drawing shows the short run of the headline, not the limit above it', async ({ page }) => {
  await openSample(page)
  await page.goto('/check-in')
  await page.getByLabel('A little', { exact: true }).check()
  await page.getByLabel('Knee', { exact: true }).check()
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await page.getByRole('link', { name: 'Open Today' }).click()

  await expect(heading(page)).toHaveText(/Keep today short and easy: \d+\.\d\skm or less\./)
  const short = /(\d+\.\d)\skm or less/.exec(await heading(page).textContent())[1]
  const lane = page.getByRole('main').locator('figure.lane')
  await expect(lane.locator('figcaption')).toHaveText(`Short today ${short} km.`)
  await expect(lane).not.toContainText('Limit')
  await expect(page.getByRole('main').locator('.card.answer mark')).toHaveText(`${short} km`)
  // A plan inside the limit but longer than that is drawn as too far, as the words say.
  await page.getByLabel('What does your plan say today?').fill('8')
  await expect(page.getByText('8.0 km is too far today: keep it short and easy.')).toBeVisible()
  await expect(lane).toHaveClass('lane over')
  await expect(lane.locator('figcaption')).toHaveText(`Short today ${short} km. Plan 8.0 km, past that.`)
  // The box that says so has the same colour and sign as the drawing: it is not the calm green of "inside".
  await expect(page.getByRole('main').locator('.plan-result .verdict')).toHaveClass('verdict over')
})

for (const late of ['the answer at the top', 'the answer for the typed plan']) {
  test(`first visit: pain reported with a plan in the box, and ${late} comes late: old and new are never mixed`, async ({ page }) => {
    await openSample(page)
    await page.getByLabel('What does your plan say today?').fill('8')
    await expect(page.getByText(/^Inside the limit/)).toBeVisible()
    const lane = page.getByRole('main').locator('figure.lane')
    await expect(lane.locator('figcaption')).toContainText('Plan 8.0 km, inside the limit.')

    let letGo
    const held = new Promise((resolve) => (letGo = resolve))
    await page.route('**/api/today*', async (route) => {
      const forPlan = new URL(route.request().url()).searchParams.has('plannedKm')
      if (forPlan === (late === 'the answer for the typed plan')) await held
      await route.continue()
    })
    await page.getByRole('button', { name: 'Check in', exact: true }).click()
    await page.getByLabel('A little', { exact: true }).check()
    await page.getByLabel('Knee', { exact: true }).check()
    await page.getByRole('button', { name: 'Save check-in' }).click()

    // Whichever arrives first, the headline and the drawing are of the same day. The answer for the plan names the plan.
    await expect(heading(page)).toHaveText(/a little knee pain\. (Keep today short and easy: \d+\.\d\skm or less|8\.0\skm is too far today: keep it short and easy)\./)
    await expect(lane.locator('figcaption')).toContainText('Short today')
    await expect(page.getByText(/^Inside the limit/)).toHaveCount(0)
    if (late === 'the answer for the typed plan') {
      await expect(page.getByText('Checking that distance')).toBeVisible()
      await expect(lane).toHaveClass('lane')
    }
    letGo()
    await expect(page.locator('.plan-result')).toContainText(/8\.0\skm is too far today: keep it short and easy\./)
    await expect(heading(page)).toHaveText(/Keep today short and easy: \d+\.\d\skm or less\./)
    await expect(lane).toHaveClass('lane over')
  })
}
