import { FAR_RACE_PLAN } from '../support/plans.js'
import { expect, test } from './support/fixtures.js'

// Weeks away or a race on another day, in a plan that is under way. The plan is invented.
test.use({ siteEnv: { STORE: 'sample' } })

const rest = (page) => page.locator('.plan-rest')
const part = (page) => rest(page).locator('.drawer', { hasText: 'Away for a while, or a new race day?' })
const opener = (page) => part(page).locator('> summary')
const box = (page) => page.getByLabel('Your plan')

/** A half marathon plan, run as written up to week 6. */
async function underway(page, feeling = 'Well, and nothing hurts') {
  await page.goto('/plan-check')
  await box(page).fill(FAR_RACE_PLAN)
  await rest(page).getByLabel('Which week starts next?').selectOption('6')
  for (const week of [1, 2, 3, 4, 5]) await rest(page).getByRole('group', { name: `How did week ${week} go?` }).getByLabel('As in the plan').check()
  const start = rest(page).getByLabel('Your longest run in the 30 days before week 1')
  if (await start.count()) await start.fill('11')
  await rest(page).getByLabel(feeling).check()
  await expect(rest(page).locator('.rest-answer h3')).toBeVisible()
}

test('plan ahead: one closed line, and a race two weeks later with the keyboard only', async ({ page }) => {
  await underway(page)
  await expect(part(page)).toHaveCount(1)
  await expect(part(page).getByText('What will change?')).toBeHidden()
  await opener(page).focus()
  await page.keyboard.press('Enter')
  await part(page).getByLabel('My race is later now').focus()
  await page.keyboard.press('Space')
  await part(page).getByLabel('2 weeks').focus()
  await page.keyboard.press('Space')
  await expect(part(page).getByRole('heading', { name: '2 more weeks before the race.' })).toBeVisible()
  await expect(part(page).getByText('Weeks 5 and 6 of your plan are done twice.')).toBeVisible()
  await expect(part(page).getByText('Week 10, Sunday: 18.7 km in place of 20.0 km.')).toBeVisible()
  await expect(part(page).getByText('is our own simple choice, not a finding.')).toBeVisible()

  // Nothing changes before the runner says so. Then the same answers stand, and nothing has to be shorter.
  await expect(box(page)).toHaveValue(/Week 10: Tue 5 km easy/)
  await part(page).getByRole('button', { name: 'Use this plan' }).press('Enter')
  await expect(box(page)).toHaveValue(/Week 12: Tue 5 km, Sun race 21\.1 km$/)
  await expect(page.getByText('The new plan is in the box now.')).toBeVisible()
  await expect(rest(page).locator('.rest-answer')).toBeFocused()
  await expect(rest(page).locator('.rest-answer h3')).toHaveText(/^No training run ahead has to change/)
  await expect(rest(page).getByLabel('Which week starts next?')).toHaveValue('6')
  await expect(part(page).getByText('What will change?')).toBeHidden()
})

test('plan ahead: two weeks away give no distance after them, and too big a change gives no weeks', async ({ page }) => {
  await underway(page)
  await opener(page).click()
  await part(page).getByLabel('I will be away and not run').check()
  await part(page).getByLabel('First week away').selectOption('7')
  await part(page).getByLabel('2 weeks').check()
  await expect(part(page).getByRole('heading', { name: 'No distances for the weeks after 2 weeks away.' })).toBeVisible()
  await expect(part(page).getByText('Week 8, left out: 6.0 km, 8.0 km, 20.0 km.')).toBeVisible()
  await expect(part(page).locator('.ahead-week')).toHaveCount(1)
  await expect(part(page).getByRole('button', { name: 'Use this plan' })).toHaveCount(0)

  await part(page).getByLabel('My race is sooner now').check()
  await expect(part(page).locator('.ahead-answer')).toBeEmpty()
  await part(page).getByLabel('4 weeks').check()
  await expect(part(page).getByRole('heading', { name: 'This is too big a change for this plan.' })).toBeVisible()
  await expect(part(page)).not.toContainText(/\d ?km/)
})

test('plan ahead: not there for a runner who is ill or hurt, and gone when that changes', async ({ page }) => {
  await underway(page)
  await expect(part(page)).toHaveCount(1)
  await rest(page).getByLabel('Still ill, or something hurts').check()
  await expect(part(page)).toHaveCount(0)
})

test('plan ahead: a plan that was fitted to this runner is not offered as a link for others', async ({ page }) => {
  await underway(page)
  await box(page).fill(['Week 1: Sun 10 km', 'Week 2: Sun 11 km', 'Week 3: Sun 12 km', 'Week 4: Sun 13 km', 'Week 5: Sun race 14 km'].join('\n'))
  await expect(page.locator('summary', { hasText: 'Share this plan' })).toBeVisible()
  await rest(page).getByLabel('Which week starts next?').selectOption('3')
  for (const week of [1, 2]) await rest(page).getByRole('group', { name: `How did week ${week} go?` }).getByLabel('As in the plan').check()
  await rest(page).getByLabel('Your longest run in the 30 days before week 1').fill('10')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await opener(page).click()
  await part(page).getByLabel('My race is later now').check()
  await part(page).getByLabel('1 week', { exact: true }).check()
  await part(page).getByRole('button', { name: 'Use this plan' }).click()
  await expect(box(page)).toHaveValue(/Week 6: Sun race 14 km$/)
  await rest(page).getByLabel('Which week starts next?').selectOption('')
  await expect(page.getByLabel('Your longest run in the past 30 days')).toBeVisible()
  await expect(page.locator('summary', { hasText: 'Share this plan' })).toHaveCount(0)
})

test('plan ahead: nothing typed or chosen is sent or stored', async ({ page }) => {
  const sent = []
  await underway(page)
  page.on('request', (request) => sent.push(request.url()))
  await opener(page).click()
  await part(page).getByLabel('My race is later now').check()
  await part(page).getByLabel('1 week', { exact: true }).check()
  await expect(part(page).locator('.ahead-week')).toHaveCount(6)
  expect(sent).toEqual([])
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
})

test.describe('320 px wide', () => {
  test.use({ viewport: { width: 320, height: 640 } })
  test('plan ahead: nothing scrolls sideways, and everything to press is big enough', async ({ page }) => {
    await underway(page)
    await opener(page).click()
    await part(page).getByLabel('My race is later now').check()
    await part(page).getByLabel('4 weeks').check()
    await expect(part(page).locator('.ahead-week')).toHaveCount(9)
    for (const size of ['100%', '200%']) {
      await page.evaluate((value) => document.documentElement.style.setProperty('font-size', value), size)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    }
    const small = await part(page).locator('summary, label.choice, select, button').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 43.5).map((one) => one.textContent))
    expect(small).toEqual([])
  })
})
