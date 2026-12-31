import { HOUR, run } from './support/runner.js'
import { expect, test } from './support/fixtures.js'
import { arrive, givePast, heading, link, nav, skipQuestions } from './support/steps.js'

// 09:00 UTC on Wednesday the 18th. In Auckland that is Wednesday 22:00, in Honolulu Tuesday 23:00.
for (const [zone, offsetMin, today, run1, run2] of [
  ['Pacific/Auckland', 780, '2026-11-18', { day: 'Wed 18 Nov', at: '2026-11-17T18:00' }, { day: 'Tue 17 Nov', at: '2026-11-17T09:00' }],
  ['Pacific/Honolulu', -600, '2026-11-17', { day: 'Tue 17 Nov', at: '2026-11-18T04:00' }, { day: 'Mon 16 Nov', at: '2026-11-17T04:00' }],
]) {
  test.describe(zone, () => {
    test.use({ timezoneId: zone })

    test('runs, check-ins and dates fall on the runner’s own day', async ({ page, brands, site }) => {
      const at = ({ at: start }, km) => {
        const [date, hour] = start.split('T')
        return run(0, km, 3, { offsetMin }, { from: Date.parse(date), hour })
      }
      givePast(brands, [at(run1, 6), at(run2, 9)])
      await link(page)
      await page.getByRole('button', { name: 'Skip', exact: true }).click()
      await expect(page.getByLabel('Date')).toHaveAttribute('max', today)
      await page.getByLabel('Minutes').fill('24')
      await page.getByLabel('Date').fill(today)
      await page.getByRole('button', { name: 'Save and continue' }).click()
      await expect(heading(page)).toHaveText('Any past injuries?')
      await skipQuestions(page)
      await expect(heading(page)).toHaveText('You already ran 6.0 km today. For one whole run the limit is 9.9 km.')

      await nav(page, 'Runs').click()
      const rows = page.getByRole('main').getByRole('listitem')
      await expect(rows.nth(0)).toContainText(run1.day)
      await expect(rows.nth(1)).toContainText(run2.day)

      await page.goto('/check-in')
      await page.getByLabel('None', { exact: true }).check()
      await page.getByRole('button', { name: 'Save check-in' }).click()
      await expect(page.getByRole('heading', { name: 'Past check-ins' })).toBeVisible()
      await expect(page.getByText(run1.day, { exact: true })).toBeVisible()

      await page.goto('/plan')
      await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(7)
      const [connection] = await site.store.listActiveConnections({ limit: 1 })
      expect((await site.store.getUser(connection.userId)).profile.utcOffsetMin).toBe(offsetMin)
    })
  })
}

test('two tabs: logging out in one leaves nothing of the runner in the other', async ({ page, brands, context, skip, expected }) => {
  // The tab left open asks for its answer again after a few minutes, and is told that nobody is signed in.
  expected.console.push(/status of 401 \(Unauthorized\) \S+\/api\/(?:today|me)$/)
  await arrive(page, brands)
  const second = await context.newPage()
  await second.goto('/settings')
  await second.getByRole('button', { name: 'Log out' }).click()
  await second.waitForURL(/\/$/)
  await second.close()
  await skip(HOUR / 4)
  // By itself, with no reload: the answer is gone from the open tab.
  await page.waitForURL(/\/connect$/)
  await expect(page.getByText('13.2 km')).toHaveCount(0)
  await page.reload()
  await page.waitForURL(/\/connect$/)
  await expect(page.getByText('13.2 km')).toHaveCount(0)
})
