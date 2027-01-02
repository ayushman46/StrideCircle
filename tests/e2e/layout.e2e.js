import { expect, test } from './support/fixtures.js'
import { arrive, givePast, heading, link } from './support/steps.js'

/** The page may not scroll sideways, and nothing visible may stick out past its right edge. */
async function fits(page, where) {
  await page.evaluate(() => document.fonts.ready)
  const found = await page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const wide = [...document.querySelectorAll('body *')].filter((node) => {
      const box = node.getBoundingClientRect()
      if (box.width < 2 || box.height < 2 || (box.right <= width + 1 && box.left >= -1)) return false
      for (let up = node.parentElement; up; up = up.parentElement) {
        if (/hidden|clip|auto|scroll/.test(getComputedStyle(up).overflowX)) return false
      }
      return true
    }).map((node) => `${node.tagName.toLowerCase()}.${node.getAttribute('class') ?? ''} ends at ${Math.round(node.getBoundingClientRect().right)}`)
    window.scrollTo(200, window.scrollY)
    const moved = window.scrollX
    window.scrollTo(0, window.scrollY)
    return { moved, extra: document.documentElement.scrollWidth - width, wide: wide.slice(0, 5) }
  })
  expect.soft(found, where).toEqual({ moved: 0, extra: 0, wide: [] })
}

const openAll = (page) => page.evaluate(() => document.querySelectorAll('details').forEach((node) => { node.open = true }))

for (const width of [375, 1280]) {
  test.describe(`${width} px wide`, () => {
    test.use({ viewport: { width, height: 800 } })

    test('signed out, nothing scrolls sideways', async ({ page }) => {
      for (const path of ['/', '/connect', '/connect?error=already_linked', '/privacy', '/terms', '/accuracy', '/plan-check', '/my-runs', '/no-such-page']) {
        await page.goto(path)
        await expect(heading(page)).toBeVisible()
        await openAll(page)
        await fits(page, path)
      }
    })

    test('linked, nothing scrolls sideways', async ({ page, brands }) => {
      givePast(brands)
      await link(page)
      for (const step of ['one', 'two', 'three']) {
        await fits(page, `/welcome question ${step}`)
        await page.getByRole('button', { name: 'Skip', exact: true }).click()
      }
      await page.waitForURL(/\/today$/)
      await page.getByLabel('What does your plan say today?').fill('22.75')
      await expect(page.getByText(/Past the limit/)).toBeVisible()
      await page.getByRole('button', { name: 'Check in', exact: true }).click()
      await page.getByLabel('Sore', { exact: true }).check()
      await openAll(page)
      await fits(page, '/today with a check-in open')

      const { runs } = await (await page.request.get('/api/runs')).json()
      const stopped = runs.find((item) => item.pausedSec > 0)
      for (const path of ['/runs', `/runs/${runs[0].id}`, `/runs/${stopped.id}`, '/race', '/records', '/check-in', '/plan', '/more', '/settings']) {
        await page.goto(path)
        await expect(heading(page)).toBeVisible()
        await openAll(page)
        await fits(page, path)
      }
      await page.goto(`/runs/${runs[0].id}`)
      await page.getByRole('button', { name: 'This was a race' }).click()
      await fits(page, 'the race form')
    })
  })
}

test('on a phone, the bar at the bottom never covers the last thing on the page', async ({ page, brands }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await arrive(page, brands)
  for (const path of ['/today', '/runs', '/race', '/records', '/settings', '/check-in']) {
    await page.goto(path)
    await expect(heading(page)).toBeVisible()
    const gap = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
      const bar = document.querySelector('.tabs').getBoundingClientRect()
      const last = [...document.querySelectorAll('.foot a')].at(-1).getBoundingClientRect()
      return bar.top > window.innerHeight / 2 ? Math.round(bar.top - last.bottom) : 0
    })
    expect.soft(gap, path).toBeGreaterThanOrEqual(0)
  }
})

test('nothing moves under a finger that presses it', async ({ page }) => {
  await page.goto('/plan-check')
  await page.evaluate(() => document.fonts.ready)
  const moved = []
  for (const name of ['Open a file', 'Try an example plan']) {
    const button = page.getByRole('button', { name })
    await button.scrollIntoViewIfNeeded()
    const box = () => button.evaluate((node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height].join() })
    const before = await box()
    await button.hover()
    await page.mouse.down()
    await button.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished)))
    if (await box() !== before) moved.push(name)
    await page.mouse.move(1, 1)
    await page.mouse.up()
  }
  expect(moved).toEqual([])
})

const PLAN = 'Week 1: 5 km, 8 km, 12 km\nWeek 2: 5 km, 8 km, 13 km\nWeek 3: 5 km, 18 km'

// On paper, and with the colours of Windows high contrast, a card is a line around its words.
test('a card with a line around it keeps its words off the line', async ({ page, brands }) => {
  await arrive(page, brands)
  const tight = async () => page.evaluate(() => [...document.querySelectorAll('main :is(.card, .notice, .offer)')].filter((node) => {
    const style = getComputedStyle(node)
    const line = (side) => parseFloat(style[`border${side}Width`]) > 0 || (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0)
    return node.offsetHeight > 0 && line('Left') && line('Right') && parseFloat(style.paddingLeft) < 12
  }).map((node) => node.className))
  for (const path of ['/today', '/check-in', '/plan', '/runs', '/race', '/records', '/settings', '/accuracy', '/connect', '/plan-check']) {
    await page.goto(path)
    await expect(heading(page)).toBeVisible()
    if (path === '/plan-check') {
      await page.getByLabel('Your plan').fill(PLAN)
      await expect(page.locator('summary', { hasText: 'See or change' })).toBeVisible()
    }
    for (const media of [{ media: 'print', forcedColors: 'none' }, { media: 'screen', forcedColors: 'active' }]) {
      await page.emulateMedia(media)
      expect.soft(await tight(), `${path}, ${media.media}`).toEqual([])
    }
    await page.emulateMedia({ media: 'screen', forcedColors: 'none' })
  }
})

test('on a phone, the way out of the sample is as tall as a button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: /sample runner/ }).first().click()
  const leave = page.getByRole('link', { name: 'Leave the sample' })
  await expect(leave).toBeVisible()
  expect((await leave.boundingBox()).height).toBeGreaterThanOrEqual(44)
})
