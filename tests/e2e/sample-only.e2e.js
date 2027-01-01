import { expect, test } from './support/fixtures.js'
import { getAs, heading, nav } from './support/steps.js'

// The first public version of the site: no database, no watches, only invented runners.
test.use({ siteEnv: { STORE: 'sample' } })

async function openSample(page) {
  await page.goto('/')
  await page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first().click()
  await page.waitForURL(/\/today$/)
  // The landing page's own heading also has "km" in it and can still be on screen for a moment.
  await expect(heading(page)).not.toContainText('Is that too far today?')
  await expect(heading(page)).toContainText('km')
}

test('sample only: the landing page leads with Plan check, offers the sample and says linking is not open', async ({ page }) => {
  const response = await page.goto('/')
  expect(response.headers()['content-security-policy']).toContain("script-src 'self'")
  await expect(heading(page)).toContainText('Is that too far today?')
  await expect(page.getByText('Linking a watch is not open yet.')).toBeVisible()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Link your watch' })).toHaveCount(0)
  // On a small phone the one solid button is in the first screen, before the sample runner.
  await page.setViewportSize({ width: 320, height: 568 })
  const main = page.getByRole('main')
  const lead = main.getByRole('link', { name: 'Check your plan' }).first()
  await expect(lead).toHaveClass('button')
  await expect(lead).toBeInViewport({ ratio: 1 })
  const sample = main.getByRole('button', { name: 'Try a sample runner' }).first()
  await expect(sample).toHaveClass('button tonal')
  expect((await sample.boundingBox()).y).toBeGreaterThan((await lead.boundingBox()).y)
  await page.getByLabel('What does your plan say today?').fill('6')
  await expect(heading(page)).toContainText('6 km')
})

test('sample only: every page opens with answers, by menu and by address', async ({ page, brands, context, browserName }) => {
  await openSample(page)
  await expect(page.getByText('You are looking at a sample runner with made-up runs.')).toBeVisible()
  await page.getByRole('link', { name: 'See why' }).click()
  await expect(page.getByRole('heading', { name: 'Clock time and watch time' })).toBeVisible()
  for (const [name, text] of [['Runs', /You ran/], ['Race', /honestly aim for/], ['Records', /without stopping is/], ['More', 'More']]) {
    await nav(page, name).click()
    await expect(heading(page)).toHaveText(text)
  }
  const { runs } = await (await getAs(page, '/api/runs')).json()
  for (const [path, text] of [
    ['/today', /km/], ['/runs', /You ran/], [`/runs/${runs[0].id}`, /./], ['/race', /honestly aim for/], ['/records', /without stopping is/],
    ['/check-in', 'How does your body feel?'], ['/plan', 'A simple plan for the next 7 days'], ['/settings', 'Settings'],
    ['/welcome', /./], ['/more', 'More'], ['/accuracy', 'Not enough races yet'], ['/privacy', /./], ['/terms', /./],
    ['/', /Is that too far today\?/], ['/no-such-page', 'There is no page here'],
  ]) {
    await page.goto(path)
    await expect(heading(page), path).toHaveText(text)
    expect(new URL(page.url()).pathname).toBe(path)
  }
  const [cookie] = await context.cookies()
  // For WebKit the proxy takes the word Secure off and changes the name, see support/door.js.
  const secure = browserName !== 'webkit'
  expect(cookie).toMatchObject({ name: secure ? '__Host-sc_session' : 'door-sc_session', httpOnly: true, secure, sameSite: 'Lax' })
  expect(brands.state.calls, 'no brand or weather service is called').toEqual([])
})

test('sample only: another server instance shows the same runner, and a check-in works', async ({ page, site }) => {
  await openSample(page)
  const before = await heading(page).innerText()
  await page.getByRole('link', { name: 'See why' }).click()
  await expect(page.getByRole('heading', { name: 'Clock time and watch time' })).toBeVisible()
  const why = await heading(page).innerText()
  site.newInstance()
  await page.reload()
  await expect(heading(page)).toHaveText(why)
  await nav(page, 'Today').click()
  await expect(heading(page)).toHaveText(before)

  await page.goto('/check-in')
  await page.getByLabel('Sore', { exact: true }).check()
  await page.getByLabel('Calf', { exact: true }).check()
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(heading(page)).toHaveText('Check-in saved')
  await page.getByRole('link', { name: 'Open Today' }).click()
  // Sore, in the calf the sample runner already reported once: pain that got worse is to be seen.
  await expect(heading(page)).toHaveText('Do not run today. Please see a physiotherapist first.')

  await page.goto('/settings')
  await page.getByRole('button', { name: 'Leave the sample' }).click()
  await page.waitForURL(/\/$/)
  await expect(page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first()).toBeVisible()
})

test('sample only: a yes to chest pain stops every answer on every server instance, until a doctor has cleared it', async ({ page, site }) => {
  const STOP = 'Stop running and get medical help now.'
  await openSample(page)
  const before = await heading(page).innerText()
  await page.goto('/check-in')
  await page.getByRole('group').first().getByLabel('Yes', { exact: true }).check()
  // Every request from here on is answered by an instance that has never seen this visitor.
  await page.route('**/api/**', async (route) => {
    site.newInstance()
    await route.continue()
  })
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(heading(page)).toHaveText('Check-in saved')
  await expect(page.getByRole('region', { name: 'Medical help' })).toContainText(STOP)
  await expect(page.getByRole('main')).not.toContainText('Keep an eye on')

  await page.getByRole('link', { name: 'Open Today' }).click()
  await expect(heading(page)).toHaveText(STOP)
  await nav(page, 'Race').click()
  await expect(heading(page)).toHaveText(STOP)
  await page.goto('/plan')
  await expect(page.getByRole('region', { name: 'Medical help' })).toContainText(STOP)
  await page.goto('/check-in')
  await expect(page.getByRole('main')).toContainText('This stops your running answers.')
  await page.reload()
  await expect(page.getByRole('region', { name: 'Medical help' }).first()).toContainText(STOP)

  await page.goto('/today')
  await page.getByRole('button', { name: 'A doctor has said I can run again' }).click()
  await page.getByRole('button', { name: 'Yes, a doctor has said so' }).click()
  await expect(heading(page)).toHaveText(before)
  await page.reload()
  await expect(heading(page)).toHaveText(before)
  // Cleared on every instance too, and still in the list for the runner to see and remove.
  await page.goto('/check-in')
  await expect(page.getByRole('main')).toContainText(/Cleared by a doctor, you told us on/)
  await expect(page.getByRole('region', { name: 'Medical help' })).toHaveCount(0)
  await page.goto('/plan')
  await expect(page.getByText(/Easy run/).first()).toBeVisible()
})

test('sample only: the connect page says linking is not open, and no brand can be started', async ({ page, brands }) => {
  await page.goto('/connect')
  await expect(page.getByRole('main').getByText(/linking (a watch )?is not open/i).first()).toBeVisible()
  await expect(page.getByRole('link', { name: /^Link (COROS|Polar|Fitbit|Garmin)/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Link (COROS|Polar|Fitbit|Garmin)/ })).toHaveCount(0)
  for (const brand of ['coros', 'polar', 'fitbit', 'garmin']) {
    const response = await page.request.get(`/api/connect/${brand}/start?adult=1&storage=1`, { maxRedirects: 0 })
    expect(response.headers().location).toBe('/connect?error=not_ready')
  }
  expect(brands.state.calls).toEqual([])
  await page.goto('/today')
  await page.waitForURL(/\/connect$/)
  await page.getByRole('button', { name: 'Try a sample runner' }).click()
  await page.waitForURL(/\/today$/)
})

test('sample only: the connect page does not ask for consent to link a watch that cannot be linked', async ({ page }) => {
  await page.goto('/today')
  await page.waitForURL(/\/connect$/)
  await expect(page.getByRole('button', { name: 'Try a sample runner' })).toBeVisible()
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await expect(page.getByText('Link your watch below to open it.')).toHaveCount(0)
})
