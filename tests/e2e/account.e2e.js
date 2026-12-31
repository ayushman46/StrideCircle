import { readFile } from 'node:fs/promises'
import { expect, test } from './support/fixtures.js'
import { arrive, givePast, heading, link, nav, openBrand } from './support/steps.js'
import { HOUR, run } from './support/runner.js'

const runs = (page) => page.getByRole('main').getByRole('listitem')
const userId = async (page) => (await (await page.request.get('/api/me')).json()).user?.id ?? null

async function unlink(page, choice) {
  await page.goto('/settings')
  await page.getByText('Unlink COROS', { exact: true }).first().click()
  if (choice === 'delete') {
    await page.getByLabel('Delete its runs').check()
    await page.getByRole('button', { name: 'Unlink COROS and delete its runs' }).click()
  } else {
    await page.getByRole('button', { name: 'Unlink COROS', exact: true }).click()
  }
  await expect(page.getByText('No watch is linked.')).toBeVisible()
}

test('unlinking and keeping runs: they stay, the brand is told, and linking again signs back in', async ({ page, brands }) => {
  await arrive(page, brands)
  const id = await userId(page)
  await unlink(page, 'keep')
  expect(brands.state.coros.revoked).toEqual(['runner-one'])
  await nav(page, 'Runs').click()
  await expect(runs(page)).toHaveCount(11)
  await nav(page, 'Today').click()
  await expect(heading(page)).toContainText('13.2 km')
  await expect(page.getByText('No watch is linked.')).toBeVisible()

  await link(page, 'COROS', /\/today$/)
  expect(await userId(page)).toBe(id)
  await nav(page, 'Runs').click()
  await expect(runs(page)).toHaveCount(11)
})

test('unlinking and deleting runs: they are gone, and the same watch still opens the account', async ({ page, brands, site, skip }) => {
  test.setTimeout(60_000) // the page itself waits a quarter of a minute before it checks
  await arrive(page, brands)
  const id = await userId(page)
  await unlink(page, 'delete')
  expect(await site.store.listRuns(id)).toEqual([])
  await nav(page, 'Runs').click()
  await expect(heading(page)).toHaveText('No runs here yet')
  await nav(page, 'Records').click()
  await expect(heading(page)).toHaveText('No records yet')
  await nav(page, 'Today').click()
  await expect(heading(page)).toHaveText('Tell us your longest run from the last 30 days.')

  await page.goto('/settings')
  await page.getByRole('button', { name: 'Log out' }).click()
  await page.waitForURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Is that too far today?')
  await link(page, 'COROS', /\/today$/)
  expect(await userId(page)).toBe(id)

  // COROS answers one poll an hour, so the runs cannot come back yet. Every page says so, with the time in Madrid.
  const why = page.getByRole('main').getByText(/^COROS lets us check once an hour\. Your runs should arrive after 11:0\d\.$/)
  await expect(why.first()).toBeVisible()
  await page.getByRole('button', { name: 'Check for new runs' }).click()
  await expect(page.locator('.sync').getByText(/^COROS lets us check once an hour\. Your runs should arrive after 11:0\d\.\s*$/)).toBeVisible()
  await page.goto('/settings')
  await expect(why).toHaveCount(1)
  await nav(page, 'Runs').click()
  await expect(heading(page)).toHaveText('No runs here yet')
  await expect(why).toHaveCount(1)
  expect(await site.store.listRuns(id)).toEqual([])

  // The runner leaves the page open and does nothing. Once the hour is over it checks by itself.
  await skip(HOUR + 60_000)
  await expect(runs(page)).toHaveCount(11, { timeout: 40_000 })
  await expect(why).toHaveCount(0)
  expect(await site.store.listRuns(id)).toHaveLength(11)
})

test('logging out hides everything, and the same watch logs back in to the same account', async ({ page, brands, context }) => {
  await arrive(page, brands)
  const id = await userId(page)
  await nav(page, 'Records').click()
  await expect(heading(page)).toContainText('without stopping')
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Log out' }).click()
  await page.waitForURL(/\/$/)
  await expect(page.getByRole('link', { name: 'Link your watch' }).first()).toBeVisible()
  expect((await context.cookies()).filter(({ name }) => name === 'sc_session')).toEqual([])

  await page.goBack()
  await page.waitForURL(/\/connect$/)
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  await expect(page.getByLabel('I am 18 or over.')).not.toBeChecked()

  await link(page, 'COROS', /\/today$/)
  expect(await userId(page)).toBe(id)
  await nav(page, 'Runs').click()
  await expect(runs(page)).toHaveCount(11)
})

test('the download holds everything about the runner and no tokens', async ({ page, brands }) => {
  await arrive(page, brands)
  await page.goto('/settings')
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('link', { name: 'Download my data' }).click(),
  ])
  const text = await readFile(await download.path(), 'utf8')
  const data = JSON.parse(text)
  expect(data.runs).toHaveLength(11)
  expect(data.connections).toMatchObject([{ provider: 'coros', providerUserId: 'mcpeu.coros.com:runner-one', status: 'active' }])
  expect(data.consents.map(({ kind }) => kind)).toEqual(['adult', 'storage'])
  expect(data.predictions.length).toBeGreaterThan(0)
  expect(data.visits).toHaveLength(1)
  for (const secret of [...brands.state.coros.access.keys(), ...brands.state.coros.refresh.keys()]) expect(text).not.toContain(secret)
  expect(text).not.toMatch(/token/i)
})

test('deleting the account removes everything and tells the brand', async ({ page, brands, site }) => {
  await arrive(page, brands)
  const id = await userId(page)
  await page.goto('/settings')
  await page.getByText('Delete everything', { exact: true }).first().click()
  const button = page.getByRole('button', { name: 'Delete everything' })
  await expect(button).toBeDisabled()
  await page.getByLabel('Type DELETE to confirm').fill('delete')
  await expect(button).toBeDisabled()
  await page.getByLabel('Type DELETE to confirm').fill('DELETE')
  await button.click()
  await expect(page.getByText('Everything we held about you has been deleted.')).toBeVisible()
  expect(brands.state.coros.revoked).toEqual(['runner-one'])
  expect(await site.store.getUser(id)).toBeNull()
  expect(await site.store.findConnection('coros', 'mcpeu.coros.com:runner-one')).toBeNull()

  await link(page) // lands on the questions, as a new runner
  expect(await userId(page)).not.toBe(id)
})

test('another runner’s run cannot be opened, and their watch cannot be taken over', async ({ page, brands, browser, site, expected }) => {
  await arrive(page, brands)
  const other = await browser.newContext({ baseURL: site.url, ignoreHTTPSErrors: true })
  brands.state.coros.account = 'runner-two'
  givePast(brands, [run(3, 6, 3)], 'runner-two')
  const second = await other.newPage()
  await link(second)
  const id = await userId(second)

  const [theirs] = await site.store.listRuns(id)
  expected.console.push(/status of 404/)
  await page.goto(`/runs/${theirs.id}`)
  await expect(heading(page)).toHaveText('We could not find that run')

  await openBrand(page)
  await page.getByRole('button', { name: 'Allow' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'already linked to a different Stride Circle runner' })).toBeVisible()
  expect(await userId(second)).toBe(id)
  expect(await site.store.listRuns(id)).toHaveLength(1)
  await other.close()
})
