import { expect, test } from './support/fixtures.js'
import { heading } from './support/steps.js'

// The front page stands in the HTML for a visitor without a session, on a site with only the sample runner
// (vite.config.js, drawnFront). Everybody else, and every other address, gets the empty page that the scripts fill.
const QUESTION = 'Is that too far today?'
const NOT_OPEN = 'Linking a watch is not open yet.'
const EXAMPLE = /km<\/mark>.{0,40}is a sensible limit today|Up to/
const DATED = /This comes from your 5\skm race, 27:32 on \d{1,2} [A-Z][a-z]{2}\./

/** The HTML as the server sends it, with the cookies of this browser. */
const htmlOf = async (page, path = '/') => (await page.request.get(path)).text()
const isEmpty = (html) => html.includes('<div id="root"></div>') && !html.includes('<h1')

/** Holds the site's main script back until the returned function is called: the page as it is before any script. */
async function holdScripts(page) {
  let release
  const held = new Promise((resolve) => { release = resolve })
  await page.route(/\/assets\/index-[\w-]+\.js$/, async (route) => {
    await held
    await route.continue()
  })
  return release
}

/** Everything the page moved by itself, as the browser counts it. Only Chromium counts. */
const watchShifts = (page) => page.addInitScript(() => {
  window.shifted = 0
  if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.shifted += entry.value
  }).observe({ type: 'layout-shift', buffered: true })
})

async function openSample(page) {
  await page.goto('/')
  await page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first().click()
  await page.waitForURL(/\/today$/)
  await expect(heading(page)).toContainText('km')
  await expect(heading(page)).not.toContainText(QUESTION)
}

for (const [host, served] of [['Vercel', {}], ['npm start', { SERVED_BY: 'node' }]]) {
  test.describe(`front page in the HTML, ${host}`, () => {
    test.use({ siteEnv: { STORE: 'sample', ...served } })

    test(`${host}: a stranger gets the front page's words in the HTML, and every other address the empty page`, async ({ page, browser, baseURL }) => {
      const html = await htmlOf(page)
      for (const text of [`${QUESTION}</span></h1>`, NOT_OPEN, 'What works today', 'Try a sample runner']) expect(html).toContain(text)
      expect(html).not.toMatch(/<script(?![^>]*\bsrc=)|<style|\sstyle=/)
      for (const path of ['/privacy', '/connect', '/accuracy', '/terms', '/today', '/runs/1', '/no-such-page']) {
        expect(isEmpty(await htmlOf(page, path)), path).toBe(true)
      }

      // Without scripts at all: the page as a search engine or a link preview reads it, drawn with its styles.
      const plain = await browser.newContext({ javaScriptEnabled: false, baseURL })
      const reader = await plain.newPage()
      const blocked = []
      reader.on('console', (message) => blocked.push(message.text()))
      const response = await reader.goto('/')
      expect(response.headers()['content-security-policy']).toContain("style-src 'self'")
      await expect(reader.getByRole('heading', { level: 1 })).toHaveText(`Your plan says 14 km. ${QUESTION}`)
      await expect(reader.getByText(NOT_OPEN)).toBeVisible()
      await expect(reader.getByLabel('What does your plan say today?')).toHaveValue('14')
      // In the footer, because a phone's header has no room for it.
      await expect(reader.getByRole('contentinfo').getByRole('link', { name: 'Privacy' })).toBeVisible()
      await expect(reader).toHaveTitle('Stride Circle: a second opinion on your running plan')
      // Its own stylesheet is there: the two boxes stand side by side, which only landing.css says.
      const [first, second] = await reader.locator('.tool-fields .field-box').evaluateAll((boxes) => boxes.map((box) => box.getBoundingClientRect().top))
      // Within a pixel: the page is still sliding in, so the two are not read at the very same moment of it.
      expect(Math.abs(first - second), 'side by side').toBeLessThan(1)
      expect(blocked.filter((text) => /Content Security Policy|Refused/i.test(text))).toEqual([])
      await plain.close()
    })

    test(`${host}: a shared link to Plan check shows Plan check, and the page goes on with the same title and one address`, async ({ page }) => {
      const canonical = () => page.locator('link[rel="canonical"]').evaluateAll((links) => links.map((link) => link.getAttribute('href')))
      for (const path of ['/plan-check', '/plan-check/']) {
        const html = await htmlOf(page, path)
        expect(isEmpty(html), path).toBe(true)
        expect(html).toContain('<title>Plan check | Stride Circle</title>')
        expect(html).toContain('<meta property="og:title" content="Check a plan before you run it" />')
        expect(html).toContain('<meta property="og:url" content="https://stride.example/plan-check" />')
      }
      const picture = await page.request.get('/social-plan-check.png')
      expect(picture.headers()['content-type']).toBe('image/png')
      await page.goto('/plan-check')
      await expect(heading(page)).toHaveText('Check a plan before you run it')
      await expect(page).toHaveTitle('Plan check | Stride Circle')
      expect(await canonical()).toEqual(['https://stride.example/plan-check'])
      await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click()
      await expect(page).toHaveTitle('Privacy | Stride Circle')
      expect(await canonical()).toEqual(['https://stride.example/privacy'])
      // A page that no search engine should list has no such link, also when the file came with one.
      await page.goto('/plan-check')
      await expect(heading(page)).toHaveText('Check a plan before you run it')
      await page.evaluate(() => {
        window.history.pushState({}, '', '/no-such-page')
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
      await expect(page).toHaveTitle('Page not found | Stride Circle')
      expect(await canonical()).toEqual([])
    })

    test(`${host}: a number typed before the scripts are ready is kept, and the answer follows it`, async ({ page }) => {
      const release = await holdScripts(page)
      // As on a slow phone: the page's own script comes well after the first one. React used to draw the page anew when
      // the account answered in between, and the number was gone.
      await page.route(/\/assets\/Landing-[\w-]+\.js$/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 900))
        await route.continue()
      })
      await page.goto('/', { waitUntil: 'commit' })
      await page.getByLabel('What does your plan say today?').fill('8')
      await page.getByLabel('Your longest run in the past 30 days').fill('20')
      await expect(heading(page)).toContainText('14 km') // no script has run yet
      await page.evaluate(() => { window.firstBox = document.querySelector('.hero-tool input') })
      release()
      await expect(heading(page)).toContainText('8 km')
      expect(await page.evaluate(() => document.querySelector('.hero-tool input') === window.firstBox), 'still the same page').toBe(true)
      await expect(page.getByLabel('What does your plan say today?')).toHaveValue('8')
      await expect(page.getByLabel('Your longest run in the past 30 days')).toHaveValue('20')
      await expect(page.getByText('Your own limit. Nothing is saved or sent.')).toBeVisible()
      await expect(page.locator('.hero-tool h2')).toHaveText('Up to 22.0 km is a sensible limit today.')
      // And a box nobody touched keeps the example.
      await page.reload()
      await expect(page.getByText(DATED)).toBeVisible()
      await expect(page.getByLabel('Your longest run in the past 30 days')).toHaveValue('10.4')
      await expect(page.getByText('A made-up runner’s numbers. Type your own.')).toBeVisible()
    })

    test(`${host}: a sample runner who is signed in gets the empty page, and the way to Today`, async ({ page }) => {
      await openSample(page)
      expect(isEmpty(await htmlOf(page))).toBe(true)
      await page.goto('/')
      await expect(page.getByRole('main').getByRole('link', { name: 'Open Today' }).first()).toBeVisible()
      await expect(page.getByRole('button', { name: 'Try a sample runner' })).toHaveCount(0)
      await expect(page.getByText(NOT_OPEN)).toHaveCount(0)
      await expect(page.locator('.hero-tool h2')).toHaveText('Up to 11.4 km is a sensible limit today.')
      // Leaving the sample ends the session, and the next visit to "/" gets the page in the HTML again.
      await page.goto('/settings')
      await page.getByRole('button', { name: 'Leave the sample' }).click()
      await page.waitForURL(/\/$/)
      await expect(page.getByText(NOT_OPEN)).toBeVisible()
      expect(await htmlOf(page)).toContain(NOT_OPEN)
    })

    test(`${host}: a runner who was told to stop is never shown a distance on the front page`, async ({ page }) => {
      await openSample(page)
      await page.goto('/check-in')
      await page.getByRole('group').first().getByLabel('Yes', { exact: true }).check()
      await page.getByRole('button', { name: 'Save check-in' }).click()
      await expect(heading(page)).toHaveText('Check-in saved')

      const html = await htmlOf(page)
      expect(isEmpty(html)).toBe(true)
      expect(html).not.toMatch(EXAMPLE)
      // The account's answer is held back until this test lets it go. Meanwhile no distance and no time may be on show:
      // not in the title, not in the tool and not in the examples under it.
      await page.addInitScript(() => {
        window.shownExample = []
        new MutationObserver(() => {
          for (const part of document.querySelectorAll('h1, .hero-tool, .plan-example, .examples')) {
            if (getComputedStyle(part).visibility === 'hidden') continue
            if (/\d\s?km|\d:\d\d|sensible limit|Longest lately/.test(part.textContent)) window.shownExample.push(part.textContent.slice(0, 80))
          }
        }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true })
      })
      let letGo
      const held = new Promise((resolve) => (letGo = resolve))
      await page.route('**/api/me', async (route) => {
        await held
        await route.continue()
      })
      await page.goto('/')
      await expect(heading(page)).toContainText(QUESTION)
      await expect(heading(page)).toContainText('Your plan says how far.')
      await expect(page.locator('.hero-tool')).toBeHidden()
      await expect(page.locator('.plan-example')).toBeHidden()
      await expect(page.locator('.examples')).toBeHidden()
      letGo()
      await expect(page.getByRole('region', { name: 'Medical help' })).toContainText('Stop running and get medical help now.')
      await expect(page.locator('.hero-tool')).toBeVisible()
      await expect(page.locator('.hero-tool')).not.toContainText('sensible limit')
      await expect(page.locator('.plan-example, .examples')).toHaveCount(0)
      expect(await page.evaluate(() => window.shownExample)).toEqual([])
    })
  })
}

test.describe('React takes the front page over', () => {
  // React as it is for development: it reports every word and attribute that differs from the HTML.
  test.use({ siteEnv: { STORE: 'sample' }, reactDev: true })

  const VISITORS = [
    { name: 'Kiritimati, German, dark', timezoneId: 'Pacific/Kiritimati', locale: 'de-DE', colorScheme: 'dark' },
    { name: 'Los Angeles, Arabic, light', timezoneId: 'America/Los_Angeles', locale: 'ar-EG', colorScheme: 'light' },
    { name: 'Kolkata, Japanese, less motion', timezoneId: 'Asia/Kolkata', locale: 'ja-JP', reducedMotion: 'reduce' },
    { name: 'London, on a phone', timezoneId: 'Europe/London', viewport: { width: 390, height: 844 }, hasTouch: true },
  ]

  for (const { name, ...visitor } of VISITORS) {
    test.describe(name, () => {
      test.use(visitor)

      // The fixture fails a test for any warning or error in the console.
      test(`without a word: ${name}`, async ({ page }) => {
        const release = await holdScripts(page)
        await watchShifts(page)
        await page.goto('/', { waitUntil: 'commit' })
        await expect(heading(page)).toContainText(QUESTION)
        const main = page.getByRole('main')
        // A button cannot answer before the scripts are there, so none is offered. The stylesheet hides them, so from here on it has
        // arrived too, and what is read next is what a visitor sees.
        await expect(main.locator('button').first()).toBeHidden()
        const before = await main.innerText()
        expect(before).not.toMatch(/\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/)
        await expect(page.getByText(NOT_OPEN)).toBeVisible()
        // The words are painted before the two web fonts arrive, and the letters shift a little when they do. That is
        // not React's doing, so what is measured starts after it. It must stay far below what a visitor would notice.
        // Not `document.fonts.ready`: in Firefox and Safari that waits for the scripts, which are held back here.
        await page.waitForFunction(() => {
          const fonts = [...document.fonts].map((font) => font.status)
          return fonts.includes('loaded') && !fonts.includes('loading')
        })
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
        expect(await page.evaluate(() => window.shifted), 'the fonts moved little').toBeLessThan(0.05)
        await page.evaluate(() => (window.shifted = 0))
        release()
        // The visitor's own day arrives with React: the one sentence in view that names a day.
        await expect(page.getByText(DATED)).toBeVisible()
        await expect(main.getByRole('button', { name: 'Try a sample runner' })).toHaveCount(2)
        const after = await main.innerText()
        const words = (text) => text.replace(/\s+/g, ' ').trim()
        expect(words(after.replace(/ on \d{1,2} [A-Z][a-z]{2}\b/g, '').replaceAll('Try a sample runner', ''))).toBe(words(before))
        expect(await page.evaluate(() => window.shifted), 'nothing in view moved').toBe(0)
        // It works: a number moves the answer.
        await page.getByLabel('What does your plan say today?').fill('9')
        await expect(heading(page)).toContainText('9 km')
      })
    })
  }

  test('without a word when the account answers late, and nothing moves when it does', async ({ page }) => {
    let asked = 0
    let answer
    const answered = new Promise((resolve) => { answer = resolve })
    await page.route('**/api/me', async (route) => {
      asked += 1
      await answered
      await route.continue()
    })
    const providers = []
    page.on('request', (request) => { if (request.url().includes('/api/providers')) providers.push(request.url()) })
    await watchShifts(page)
    await page.goto('/')
    await expect(page.getByText(DATED)).toBeVisible()
    await expect.poll(() => asked, 'the account is still asked').toBeGreaterThan(0)
    const main = page.getByRole('main')
    await expect(main.getByRole('button', { name: 'Try a sample runner' }).first()).toBeVisible()
    await expect(page.getByText(NOT_OPEN)).toBeVisible()
    // The drawing measures its stage and its words once the fonts are in, and writes px where the HTML had a share.
    // That belongs to the first drawing of the page, not to the answer, so it comes before the comparison.
    await page.evaluate(() => document.fonts.ready)
    await expect(page.locator('.lane-flag').first()).toHaveAttribute('x', /^[\d.]+$/)
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    // The two fonts move the letters a little when they arrive late, as above. What is measured is the account's answer.
    await page.evaluate(() => (window.shifted = 0))
    const before = await page.locator('#root').innerHTML()
    answer()
    await page.waitForResponse('**/api/me')
    await page.waitForTimeout(300)
    expect(await page.locator('#root').innerHTML()).toBe(before)
    expect(await page.evaluate(() => window.shifted)).toBe(0)
    expect(providers, 'the list of watches is not asked for where no watch can be linked').toEqual([])
    await main.getByRole('button', { name: 'Try a sample runner' }).first().click()
    await page.waitForURL(/\/today$/)
  })

  test('and keeps what the HTML says when the account cannot be reached or fails', async ({ page, expected }) => {
    expected.console.push(/Failed to load resource/)
    let mode = 'offline'
    await page.route('**/api/me', (route) => (mode === 'offline' ? route.abort('internetdisconnected') : route.fulfill({ status: 500, json: { error: { code: 'server_error', message: 'x' } } })))
    for (mode of ['offline', 'failing']) {
      await page.goto('/')
      await expect(page.getByText(DATED)).toBeVisible()
      // The account is asked three times before it gives up, a second and then two apart.
      await page.clock.runFor(5000)
      const main = page.getByRole('main')
      await expect(main.getByRole('button', { name: 'Try a sample runner' }).first()).toBeVisible()
      await expect(page.getByText(NOT_OPEN)).toBeVisible()
      await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
      await page.getByLabel('What does your plan say today?').fill('7')
      await expect(heading(page)).toContainText('7 km')
    }
  })

  test('with cookies off, and from the address the Settings page sends somebody to after a delete', async ({ browser, baseURL, page }) => {
    // The fixture's page first: a delete leads to "/?deleted=1", which gets the same HTML and then says so.
    await page.goto('/privacy')
    await page.evaluate(() => { window.location.href = '/?deleted=1' })
    await expect(page.getByText('Everything we held about you has been deleted.')).toBeVisible()
    await expect(page.getByText(DATED)).toBeVisible()

    const context = await browser.newContext({ baseURL })
    const problems = []
    context.on('console', (message) => { if (['error', 'warning'].includes(message.type())) problems.push(message.text()) })
    context.on('weberror', (error) => problems.push(error.error().message))
    // No cookie is ever kept: every answer's Set-Cookie is dropped.
    await context.route('**/*', async (route) => {
      const response = await route.fetch()
      const headers = Object.fromEntries(Object.entries(response.headers()).filter(([name]) => name !== 'set-cookie'))
      await route.fulfill({ response, headers })
    })
    const visitor = await context.newPage()
    await visitor.goto('/')
    await expect(visitor.getByText(DATED)).toBeVisible()
    await expect(visitor.getByText(NOT_OPEN)).toBeVisible()
    expect(await context.cookies()).toEqual([])
    expect(problems).toEqual([])
    await context.close()
  })
})
