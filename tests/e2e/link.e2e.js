import { DAY, HOUR, run } from './support/runner.js'
import { expect, test } from './support/fixtures.js'
import { arrive, checkForRuns, givePast, heading, link, nav } from './support/steps.js'

test('linking COROS: consent, first sync, the four questions, then every answer', async ({ page, brands, site }) => {
  givePast(brands)
  await page.goto('/connect')
  await expect(page.getByRole('button', { name: 'Link COROS' })).toBeDisabled()
  await page.getByLabel('I am 18 or over.').check()
  await expect(page.getByRole('button', { name: 'Link COROS' })).toBeDisabled()
  await link(page)

  await expect(heading(page)).toHaveText('How far have you run lately?')
  await page.getByLabel('Your longest single run in the past month').fill('11')
  await page.getByRole('button', { name: 'Save and continue' }).click()

  await expect(heading(page)).toHaveText('Any recent race?')
  await page.getByLabel('Minutes').fill('24')
  await page.getByLabel('Seconds').fill('10')
  await page.getByLabel('Date').fill('2026-10-25')
  await page.getByRole('button', { name: 'Save and continue' }).click()

  await expect(heading(page)).toHaveText('Any past injuries?')
  // A statement about health, with nothing to answer, and no Chest among the past injuries.
  await expect(page.getByText(/If you have a heart condition, or have been told to be careful with exercise, ask a doctor before running\s+harder\./)).toBeVisible()
  await expect(page.getByLabel('Chest')).toHaveCount(0)
  await page.getByLabel('Calf').check()
  await page.getByRole('button', { name: 'Save and continue' }).click()

  await expect(heading(page)).toHaveText('Would you like AI wording?')
  await page.getByRole('button', { name: 'Leave it off and finish' }).click()

  await page.waitForURL(/\/today$/)
  await expect(heading(page)).toHaveText('Up to 13.2 km is a sensible limit today.')
  await expect(page.getByText('You told us about a past injury.')).toBeVisible()
  await page.getByLabel('What does your plan say today?').fill('16')
  await expect(page.getByText('16.0 km is a big jump today.')).toBeVisible()
  await expect(page.getByText('Past the limit: 33% longer than your longest recent run.')).toBeVisible()

  await nav(page, 'Runs').click()
  await expect(heading(page)).toHaveText('You ran 8 times in the past 30 days')
  // Eleven runs. The bike ride is left out.
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(11)
  await expect(page.getByText('stopped for 1 min 30 s')).toHaveCount(1)

  await page.getByRole('link', { name: /Mon,? 16 Nov/ }).click()
  await expect(heading(page)).toContainText('slower')
  await expect(page.getByText(/Possible: heat\./)).toBeVisible()
  await expect(page.getByText('Monday 16 November, 07:30.', { exact: false })).toBeVisible()
  await expect(page.getByText('8.0 km, 0 m of climbing, average heart rate 150, 29 °C')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Kilometre by kilometre' })).toBeVisible()

  await nav(page, 'Race').click()
  await expect(heading(page)).toContainText('Your training points to a 5 km race in')
  await page.getByLabel('Half', { exact: true }).check()
  await expect(heading(page)).toContainText('a half marathon')

  await nav(page, 'Records').click()
  await expect(heading(page)).toContainText('without stopping is')
  const tenKm = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: '10 km' }) })
  await expect(tenKm).toContainText('The watch time leaves out 1 min 30 s of stopping.')
  await expect(tenKm).toContainText('57:28') // 12 km at 2.9 m/s, never stopped
  await expect(tenKm).toContainText('55:33') // what the watch says of the 10 km run at 3 m/s

  const [user] = await site.store.listActiveConnections({ limit: 10 })
  const consents = await site.store.listConsents(user.userId)
  expect(consents.map(({ kind, granted }) => [kind, granted])).toEqual([['adult', true], ['storage', true]])
  expect(brands.state.aiCalls).toEqual([])
  expect(brands.state.weatherCalls.every(({ latitude, longitude }) => latitude === '40.4' && longitude === '-3.7')).toBe(true)
})

test('a second sync brings in the new run and moves the limit', async ({ page, brands, site, skip }) => {
  await arrive(page, brands)
  await checkForRuns(page)
  await expect(page.getByText('COROS: Synced a short while ago. Try again later.')).toBeVisible()

  await skip(DAY)
  brands.state.coros.activities.get('runner-one').push(run(0, 14, 2.9, {}, { from: site.nowMs(), hour: '05:00' }))
  const files = brands.state.coros.files
  await checkForRuns(page)
  await expect(page.getByText('COROS: 1 new run.')).toBeVisible()
  await expect(heading(page)).toContainText('You already ran 14.0 km today. For one whole run the limit is 15.4 km.')
  expect(brands.state.coros.files - files, 'only the new file is downloaded').toBe(1)

  await skip(2 * HOUR)
  await checkForRuns(page)
  await expect(page.getByText('COROS: no new runs.')).toBeVisible()
})

test('coming back a day later checks for runs without being asked', async ({ page, brands, site, skip }) => {
  await arrive(page, brands)
  await skip(DAY)
  brands.state.coros.activities.get('runner-one').push(run(0, 9, 3, {}, { from: site.nowMs(), hour: '05:00' }))
  await page.reload()
  await expect(page.getByText('COROS: 1 new run.')).toBeVisible()
  await expect(page.getByRole('main').getByText('9.0 km').first()).toBeVisible()
})
