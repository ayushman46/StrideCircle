import { expect, test } from './support/fixtures.js'
import { givePast, heading } from './support/steps.js'

/** Presses Tab until `target` has focus, the way a keyboard user gets there. Everything passed must show its focus. */
async function tabTo(page, target, most = 60) {
  for (let i = 0; i < most; i += 1) {
    if (await target.evaluate((node) => node === document.activeElement).catch(() => false)) return
    await page.keyboard.press('Tab')
    const hidden = await page.evaluate(() => {
      const node = document.activeElement
      if (!node || node === document.body) return null
      // The browser draws the ring on its own calendar button, inside the field, where styles cannot be read.
      if (node.type === 'date' && !node.matches(':focus-visible')) return null
      const shows = (item) => {
        const style = getComputedStyle(item)
        return (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none'
      }
      const label = node.closest('label')
      const seen = [node, label, ...(label?.querySelectorAll('*') ?? [])].filter(Boolean).some(shows)
      return seen ? null : `${node.tagName} "${(node.innerText || node.id || '').slice(0, 40)}"`
    })
    expect.soft(hidden, 'this has focus but does not show it').toBeNull()
  }
  throw new Error(`Tab never reached ${target}`)
}

const press = async (page, target, key = 'Enter') => {
  await tabTo(page, target)
  await page.keyboard.press(key)
}

test('the whole main path works with the keyboard alone', async ({ page, brands }) => {
  givePast(brands)
  await page.goto('/')
  await expect(heading(page)).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to the page' })).toBeFocused()
  await press(page, page.getByRole('main').getByRole('link', { name: 'Link your watch' }).first())

  await page.waitForURL(/\/connect$/)
  await press(page, page.getByLabel('I am 18 or over.'), 'Space')
  await press(page, page.getByLabel(/I agree that Stride Circle stores/), 'Space')
  await press(page, page.getByRole('link', { name: 'Link COROS' }))

  await expect(heading(page)).toHaveText('Fake COROS')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.waitForURL(/\/welcome$/)

  await tabTo(page, page.getByLabel('Your longest single run in the past month'))
  await page.keyboard.type('9')
  await page.keyboard.press('Enter')
  await expect(heading(page)).toHaveText('Any recent race?')
  await expect(heading(page)).toBeFocused()
  await press(page, page.getByRole('button', { name: 'Skip', exact: true }))
  await expect(heading(page)).toHaveText('Any past injuries?')
  await press(page, page.getByLabel('Shin', { exact: true }), 'Space')
  await press(page, page.getByRole('button', { name: 'Save and continue' }))
  await expect(heading(page)).toHaveText('Would you like AI wording?')
  await press(page, page.getByRole('button', { name: 'Leave it off and finish' }))

  await page.waitForURL(/\/today$/)
  await expect(heading(page)).toContainText('13.2 km')
  await tabTo(page, page.getByLabel('What does your plan say today?'))
  await page.keyboard.type('12')
  await expect(page.getByText(/Inside the limit/)).toBeVisible()

  await press(page, page.getByRole('button', { name: 'Check in', exact: true }))
  await tabTo(page, page.getByLabel('None', { exact: true }))
  await page.keyboard.press('ArrowRight')
  await expect(page.getByLabel('A niggle', { exact: true })).toBeChecked()
  await press(page, page.getByLabel('Foot', { exact: true }), 'Space')
  await press(page, page.getByRole('button', { name: 'Save check-in' }))
  await expect(page.getByText('Check-in saved.')).toBeVisible()
  expect(await page.evaluate(() => document.activeElement !== document.body), 'focus is kept after saving').toBe(true)

  await page.goto('/runs')
  await press(page, page.getByRole('main').getByRole('link').first())
  await expect(page.getByRole('heading', { name: 'Clock time and watch time' })).toBeVisible()
  await expect(page.locator('#main')).toBeFocused()
  await press(page, page.getByRole('button', { name: 'This was a race' }))
  await tabTo(page, page.getByLabel('Minutes'))
  await page.keyboard.type('49:10')
  await expect(page.getByLabel('Seconds')).toHaveValue('10')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'You raced this' })).toBeVisible()
})
