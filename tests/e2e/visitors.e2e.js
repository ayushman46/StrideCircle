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

test('a visitor gets their own limit on the front page, with no account and nothing sent', async ({ page }) => {
  await page.goto('/')
  const tool = page.locator('.hero-tool')
  const longest = page.getByLabel('Your longest run in the past 30 days')
  // Before anything is typed the boxes hold the made-up runner's numbers, and the page says so.
  await expect(longest).toHaveValue('10.4')
  await expect(page.getByLabel('What does your plan say today?')).toHaveValue('14')
  await expect(tool.getByText('A made-up runner’s numbers. Type your own.')).toBeVisible()
  await expect(tool.getByRole('heading', { level: 2 })).toHaveText('Up to 11.4 km is a sensible limit today.')
  await expect(page.getByText('This box cannot know how you feel.')).toBeVisible()
  await expect(page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first()).toBeEnabled() // the account is known

  const sent = []
  page.on('request', (request) => sent.push(`${request.method()} ${request.url()}`))

  await longest.fill('8')
  await expect(tool.getByText('Your own limit. Nothing is saved or sent.')).toBeVisible()
  await expect(tool.getByRole('heading', { level: 2 })).toHaveText('Up to 8.8 km is a sensible limit today.')
  await expect(tool.getByText('14.0 km is a big jump today.')).toBeVisible()
  await page.getByLabel('What does your plan say today?').fill('8,5')
  await expect(heading(page)).toContainText('8.5 km')
  await expect(tool.getByText('Inside the limit: 6% longer than your longest recent run.')).toBeVisible()

  // The day of that run was never asked for, so none is shown, here or behind the drawer.
  await tool.getByText('Show the numbers and cautions').click()
  await expect(tool.getByText('The longest run you told us about was 8.0 km.', { exact: false })).toBeVisible()
  await expect(tool.getByText('This uses the distance you told us, not a recorded run', { exact: false })).toBeVisible()
  await expect(tool.getByText('Date of that run')).toHaveCount(0)
  await expect(tool).not.toContainText(/\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/)

  // What cannot be a distance is said plainly, and then there is no answer: not the made-up runner's either.
  const noAnswer = async () => {
    await expect(tool.getByRole('heading', { level: 2 })).toHaveText('Type your longest run to see how far today.')
    await expect(tool).not.toContainText(/\d+\.\d\s?km|sensible limit|big jump|Inside the limit/)
    await expect(tool.locator('figure')).toHaveCount(0)
  }
  for (const junk of ['ten', '0.2', '99999']) {
    await longest.fill(junk)
    await expect(tool.getByText('Enter a distance from 0.5 to 250 kilometres, such as 8 or 8.5.')).toBeVisible()
    await noAnswer()
  }
  await longest.fill('')
  await noAnswer()
  await expect(tool.getByText('Enter a distance from 0.5 to 250 kilometres')).toHaveCount(0)

  // The same box still has the keyboard, and takes miles in both.
  await expect(longest).toBeFocused()
  await longest.pressSequentially('6.2 miles')
  await page.getByLabel('What does your plan say today?').fill('9 mi')
  await expect(heading(page)).toContainText('9 mi')
  await expect(tool.getByText('6.2 mi is 9.98 km, and 9 mi is 14.48 km. The answer is in kilometres.')).toBeVisible()
  await expect(tool.getByRole('heading', { level: 2 })).toHaveText('Up to 10.9 km is a sensible limit today.')
  await expect(tool.getByText('14.48 km is a big jump today.')).toBeVisible()

  expect(sent, 'requests while typing').toEqual([])
  expect(await page.context().cookies(), 'cookies').toEqual([])
  expect(await page.evaluate(() => [window.localStorage.length, window.sessionStorage.length]), 'browser storage').toEqual([0, 0])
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
  // The row on the More page. A phone also has Settings in its header.
  await page.getByRole('main').getByRole('link', { name: /^Settings/ }).click()
  await expect(page.getByText('This is a sample runner, so no watch is linked.')).toBeVisible()
  await page.getByRole('button', { name: 'Leave the sample' }).click()
  await page.waitForURL(/\/$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Is that too far today?')
  await page.goto('/today')
  await page.waitForURL(/\/connect$/)
  expect(brands.state.calls).toEqual([])
})

test('linking a watch from the sample opens an account of its own', async ({ page, brands }) => {
  givePast(brands)
  await page.goto('/')
  await page.getByRole('button', { name: 'Try a sample runner' }).first().click()
  await page.waitForURL(/\/today$/)
  // Leaving while Today is still arriving cuts its stylesheet off, which Safari's engine reports as an error. The front
  // page's own heading also has "km" in it and can still be there for a moment, so that one has to go first.
  await expect(heading(page)).not.toContainText('Is that too far today?')
  await expect(heading(page)).toContainText('km')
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
