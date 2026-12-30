import { DAY, HOUR, run } from './support/runner.js'
import { expect, test } from './support/fixtures.js'
import { knownBug } from './support/known-bug.js'
import { agree, arrive, checkForRuns, givePast, heading, link, nav, openBrand, skipQuestions } from './support/steps.js'

const alert = (page) => page.getByRole('alert').filter({ hasText: 'Your watch is not linked' })
const isTool = ({ path }) => path === '/mcp'

test('pressing cancel at the brand links nothing and says so, and a second try works', async ({ page, brands, site }) => {
  givePast(brands)
  await openBrand(page)
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(alert(page)).toContainText('You said no on the brand’s page, so nothing was linked.')
  expect(await site.store.listActiveConnections({ limit: 10 })).toEqual([])
  expect((await page.context().cookies()).map(({ name }) => name)).toEqual([])
  await link(page)
})

test('a brand that is down before sign-in', async ({ page, brands, expected }) => {
  expected.server.push(/connect start coros/)
  brands.state.breaks = () => true
  await page.goto('/connect')
  await agree(page)
  await page.getByRole('link', { name: 'Link COROS' }).click()
  await expect(alert(page)).toContainText('The brand did not answer properly.')
  brands.state.breaks = () => false
  await link(page)
})

test('a brand that goes down right after the runner said yes', async ({ page, brands, site, expected }) => {
  expected.server.push(/connect finish coros/)
  await openBrand(page)
  brands.state.breaks = ({ path }) => path === '/oauth2/token'
  await page.getByRole('button', { name: 'Allow' }).click()
  await expect(alert(page)).toContainText('The brand did not answer properly.')
  expect(await site.store.listActiveConnections({ limit: 10 })).toEqual([])
})

test('a brand that is down during a sync keeps the runs we have', async ({ page, brands, skip, expected }) => {
  expected.server.push(/sync coros/)
  await arrive(page, brands)
  await skip(2 * HOUR)
  brands.state.breaks = isTool
  await checkForRuns(page)
  await expect(page.getByText('COROS: We could not reach the watch brand. Try again later.')).toBeVisible()
  await expect(heading(page)).toContainText('13.2 km')
  await nav(page, 'Runs').click()
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(11)
})

test('KNOWN BUG: after a first sync that failed, trying again ten minutes later brings the runs in', async ({ page, brands, skip, expected }) => {
  expected.server.push(/sync coros/)
  givePast(brands)
  await openBrand(page)
  brands.state.breaks = isTool
  await page.getByRole('button', { name: 'Allow' }).click()
  await page.waitForURL(/\/welcome$/)
  await skipQuestions(page)
  await expect(page.getByRole('heading', { name: 'No runs yet' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Check for new runs' })).toBeEnabled()
  brands.state.breaks = () => false
  await skip(HOUR / 6)
  await checkForRuns(page)
  knownBug('A failed sync keeps its claim, so for an hour the answer is "Synced a short while ago" and nothing is fetched')
  await expect(page.getByText('COROS: 11 new runs.')).toBeVisible()
})

test('a token that runs out is renewed again and again without the runner noticing', async ({ page, brands, site, skip }) => {
  brands.state.coros.tokenLifetimeSec = 3600
  await arrive(page, brands)
  for (const day of [1, 2, 3]) {
    await skip(DAY)
    brands.state.coros.activities.get('runner-one').push(run(0, 5 + day / 10, 3, {}, { from: site.nowMs(), hour: '05:00' }))
    await checkForRuns(page)
    await expect(page.getByText('COROS: 1 new run.')).toBeVisible()
  }
  expect(brands.state.coros.refresh.size, 'one live refresh token').toBe(1)
})

/** The brand ended the link while a new run was waiting, and the runner has just linked again. */
async function linkAgain({ page, brands, site, skip }) {
  brands.state.coros.tokenLifetimeSec = 3600
  await arrive(page, brands)
  await skip(DAY)
  brands.state.coros.refuseRefresh = true
  brands.state.coros.activities.get('runner-one').push(run(0, 9, 3, {}, { from: site.nowMs(), hour: '05:00' }))
  await checkForRuns(page)
  await expect(page.getByText('COROS: This link has expired. Connect the watch again.')).toBeVisible()
  await expect(page.getByText('COROS stopped sending runs.')).toBeVisible()
  await expect(heading(page)).toContainText('13.2 km')

  brands.state.coros.refuseRefresh = false
  await page.getByText('COROS stopped sending runs.').getByRole('link', { name: 'Link it again' }).click()
  await expect(page.getByLabel('I am 18 or over.')).toBeChecked()
  await page.getByRole('link', { name: 'Link COROS again' }).click()
  await page.getByRole('button', { name: 'Allow' }).click()
  await page.waitForURL(/\/today$/)
  await expect(page.getByText('COROS stopped sending runs.')).toHaveCount(0)
}

test('a link the brand ended asks to link again, and linking again keeps the runs', async ({ page, brands, site, skip }) => {
  await linkAgain({ page, brands, site, skip })
  await nav(page, 'Runs').click()
  await expect(page.getByText('Wed 11 Nov').or(page.getByText('Tue 10 Nov')).first()).toBeVisible()
  expect(await site.store.listActiveConnections({ limit: 10 })).toHaveLength(1)

  await skip(2 * HOUR)
  await nav(page, 'Today').click()
  await checkForRuns(page)
  await nav(page, 'Runs').click()
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(12)
})

test('KNOWN BUG: linking again after the brand ended the link brings the missed run at once', async ({ page, brands, site, skip }) => {
  await linkAgain({ page, brands, site, skip })
  await nav(page, 'Runs').click()
  await expect(page.getByRole('main').getByRole('listitem').first()).toBeVisible()
  knownBug('Linking again does not clear the claim of the sync that failed, so the sync after linking is skipped as "too soon"')
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(12)
})

test('coming back from the brand after half an hour, or twice, is refused politely', async ({ page, brands, skip }) => {
  givePast(brands)
  await openBrand(page)
  await skip(HOUR / 2)
  await page.getByRole('button', { name: 'Allow' }).click()
  await expect(alert(page)).toContainText('The link took too long')

  let back
  page.on('request', (request) => { if (request.url().includes('/callback')) back = request.url() })
  await link(page)
  await page.goto(back)
  await expect(alert(page)).toContainText('The link took too long or was opened in another browser.')
  await nav(page, 'Today').click()
  await expect(heading(page)).toContainText('13.2 km')
})

test('the connect page does not call a link the brand ended "Linked"', async ({ page, brands, skip }) => {
  brands.state.coros.tokenLifetimeSec = 3600
  await arrive(page, brands)
  await skip(DAY)
  brands.state.coros.refuseRefresh = true
  await checkForRuns(page)
  await expect(page.getByText('COROS stopped sending runs.')).toBeVisible()
  await page.goto('/connect')
  await expect(page.getByRole('link', { name: 'Link COROS again' })).toHaveCount(1)
  await expect(page.getByRole('listitem').filter({ hasText: 'COROS' }).getByText('Linked', { exact: true })).toHaveCount(0)
})

test('no weather and no network: runs still arrive, and the page says when it cannot reach us', async ({ page, brands, site, skip, context, expected }) => {
  expected.console.push(/ERR_INTERNET_DISCONNECTED/)
  await arrive(page, brands)
  await skip(DAY)
  brands.state.breaks = ({ host }) => host.includes('open-meteo')
  brands.state.coros.activities.get('runner-one').push(run(0, 8, 3, {}, { from: site.nowMs(), hour: '05:00' }))
  await checkForRuns(page)
  await expect(page.getByText('COROS: 1 new run.')).toBeVisible()

  await context.setOffline(true)
  await page.getByRole('button', { name: 'Check for new runs' }).click()
  await expect(page.getByText('We could not reach Stride Circle. Check your connection, then try again.')).toBeVisible({ timeout: 10_000 })
  await expect(heading(page)).toContainText('13.2 km')
  await context.setOffline(false)
})

test('60 runs in 90 days: the newest 40 come first, then more, within the brand’s 50 files a day', async ({ page, brands, site, skip }) => {
  givePast(brands, Array.from({ length: 60 }, (_, i) => run(1 + i, 5 + (i % 5) / 10, 3)))
  await link(page)
  const [{ userId }] = await site.store.listActiveConnections({ limit: 1 })
  const stored = async () => (await site.store.listRuns(userId)).length
  expect(await stored()).toBe(40)
  await skipQuestions(page)
  await expect(heading(page)).toContainText('5.9 km')
  await skip(2 * HOUR)
  await checkForRuns(page)
  await expect(page.getByText('COROS: 10 new runs. Some runs are still to come.')).toBeVisible()
  expect(await stored()).toBe(50)
})
