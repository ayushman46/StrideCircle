import { expect, test } from './support/fixtures.js'
import { arrive, givePast, heading, link, nav } from './support/steps.js'

const PRIVATE = ['/welcome', '/today', '/runs', '/runs/8b5f2f0e-0000-4000-8000-000000000000', '/check-in', '/race', '/records', '/plan', '/more', '/settings']

test('signed out: private pages lead to the connect page and show nothing', async ({ page }) => {
  for (const path of PRIVATE) {
    await page.goto(path)
    await page.waitForURL(/\/connect$/)
    await expect(page.getByText('You are not signed in, and that page shows your own runs.')).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  }
})

test('signed out: the API answers 401 to every private address', async ({ page }) => {
  for (const path of ['today', 'runs', 'records', 'race', 'plan', 'checkins', 'export']) {
    const response = await page.request.get(`/api/${path}`)
    expect(response.status(), path).toBe(401)
  }
})

test('public pages open without an account', async ({ page }) => {
  for (const [path, title] of [
    ['/', /Is that too far today\?/], ['/privacy', /./], ['/terms', /./], ['/accuracy', 'Not enough races yet'],
    ['/connect', 'Link your watch'], ['/no-such-page', 'There is no page here'],
  ]) {
    await page.goto(path)
    await expect(heading(page)).toHaveText(title)
  }
  await page.goto('/')
  await page.getByLabel('What does your plan say today?').fill('6')
  await expect(heading(page)).toContainText('6 km')
  await expect(page.getByText(/Inside the limit/)).toBeVisible()
})

test('the sample runner opens every page without a watch, and leaves again', async ({ page, brands }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Try a sample runner' }).first().click()
  await page.waitForURL(/\/today$/)
  await expect(page.getByText('You are looking at a sample runner with made-up runs.')).toBeVisible()
  await expect(heading(page)).toContainText(/km/)
  await page.getByRole('link', { name: 'See why' }).click()
  await expect(page.getByRole('heading', { name: 'Clock time and watch time' })).toBeVisible()
  for (const [name, text] of [['Runs', /You ran/], ['Race', /honestly aim for/], ['Records', /without stopping is/], ['More', 'More']]) {
    await nav(page, name).click()
    await expect(heading(page)).toHaveText(text)
  }
  await page.getByRole('link', { name: /^Settings/ }).click()
  await expect(page.getByText('This is a sample runner, so no watch is linked.')).toBeVisible()
  await page.getByRole('button', { name: 'Leave the sample' }).click()
  await page.waitForURL(/\/$/)
  await page.goto('/today')
  await page.waitForURL(/\/connect$/)
  expect(brands.state.calls).toEqual([])
})

test('linking a watch from the sample opens an account of its own', async ({ page, brands }) => {
  givePast(brands)
  await page.goto('/')
  await page.getByRole('button', { name: 'Try a sample runner' }).first().click()
  await page.waitForURL(/\/today$/)
  await link(page)
  await page.goto('/runs')
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(11)
  await page.goto('/settings')
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
})

test('a session that ended somewhere else sends the page to the connect page', async ({ page, brands, context, expected }) => {
  expected.console.push(/status of 401/)
  await arrive(page, brands)
  await context.clearCookies()
  await nav(page, 'Records').click()
  await page.waitForURL(/\/connect$/)
  await expect(page.getByLabel('I am 18 or over.')).not.toBeChecked()
  await expect(page.getByText('13.2 km')).toHaveCount(0)
})
