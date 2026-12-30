import { HOUR, run, START } from './support/runner.js'
import { expect, test } from './support/fixtures.js'
import { arrive, checkForRuns, heading, link, nav, skipQuestions } from './support/steps.js'

const upload = (brands, item, uploadedAt) => {
  const { exercises, account } = brands.state.polar
  exercises.set(account, [...(exercises.get(account) ?? []), { ...item, id: `P${item.id.slice(-10)}`, uploadedAt }])
}

test('Polar: no past runs, so one typed distance gives the first answer, then uploads arrive', async ({ page, brands, site, skip }) => {
  upload(brands, run(3, 10, 3), START - 3 * 24 * HOUR) // from before linking, so Polar will not send it
  await link(page, 'Polar')
  await skipQuestions(page)
  await expect(heading(page)).toHaveText('Tell us your longest run from the last 30 days.')
  await page.getByLabel('Your longest single run in the past month').fill('10')
  await page.getByRole('button', { name: 'Save my longest run' }).click()
  await expect(heading(page)).toHaveText('Up to 11.0 km is a sensible limit today.')

  await skip(4 * HOUR)
  upload(brands, run(0, 6, 3, { pauses: [[600, 660]] }, { from: site.nowMs(), hour: '11:00' }), site.nowMs())
  await checkForRuns(page)
  await expect(page.getByText('Polar: 1 new run.')).toBeVisible()
  await expect(heading(page)).toContainText('You already ran 6.0 km today.')
  await page.getByRole('link', { name: 'See why' }).click()
  await expect(page.getByText('You were stopped for 1 min, in 1 stop.')).toBeVisible()

  await page.goto('/settings')
  await page.getByText('Unlink Polar', { exact: true }).first().click()
  await page.getByRole('button', { name: 'Unlink Polar', exact: true }).click()
  await expect(page.getByText('No watch is linked.')).toBeVisible()
  expect(brands.state.polar.removed).toEqual([brands.state.polar.account])
})

test('the same run from two brands is shown once', async ({ page, brands, site, skip }) => {
  await arrive(page, brands)
  await link(page, 'Polar', /\/today$/)
  await expect(heading(page)).toContainText('13.2 km')
  await skip(4 * HOUR)
  const today = run(0, 7, 3, {}, { from: site.nowMs(), hour: '11:00' })
  brands.state.coros.activities.get('runner-one').push(today)
  upload(brands, { ...today, startAt: today.startAt.replace(':00Z', ':20Z'), km: 7.05 }, site.nowMs())
  await checkForRuns(page)
  await expect(page.getByText('Polar: 1 new run.')).toBeVisible()
  await expect(page.getByText('COROS: 1 new run.')).toBeVisible()
  await nav(page, 'Runs').click()
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(12)
})
