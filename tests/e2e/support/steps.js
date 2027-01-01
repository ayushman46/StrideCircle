import { expect } from '@playwright/test'
import { inventedRuns } from './runner.js'

export const ACCOUNT = 'runner-one'

export const givePast = (brands, runs = inventedRuns(), account = ACCOUNT) => brands.state.coros.activities.set(account, runs)

export async function agree(page) {
  await page.getByLabel('I am 18 or over.').check()
  await page.getByLabel(/I agree that Stride Circle stores my runs/).check()
}

/** From the connect page to the brand's sign-in page. */
export async function openBrand(page, brand = 'COROS') {
  await page.goto('/connect')
  await agree(page)
  await page.getByRole('link', { name: new RegExp(`^Link ${brand}`) }).click()
  await expect(page.getByRole('heading', { name: `Fake ${brand}` })).toBeVisible()
}

export async function link(page, brand = 'COROS', lands = /\/welcome$/) {
  await openBrand(page, brand)
  await page.getByRole('button', { name: 'Allow' }).click()
  await page.waitForURL(lands)
}

export async function skipQuestions(page) {
  await page.getByRole('button', { name: 'Skip the rest and open Today' }).click()
  await page.waitForURL(/\/today$/)
}

/** A linked runner with the invented past, on Today. */
export async function arrive(page, brands) {
  givePast(brands)
  await link(page)
  await skipQuestions(page)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('13.2 km')
}

export const heading = (page) => page.getByRole('heading', { level: 1 })
export const nav = (page, name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true })

export async function checkForRuns(page) {
  await page.getByRole('button', { name: 'Check for new runs' }).click()
  await expect(page.getByRole('button', { name: 'Check for new runs' })).toBeEnabled()
}

/**
 * A request with the page's own cookies, past the page itself. For WebKit the proxy gives `__Host-` cookies another name
 * inside the browser (support/door.js). This request does not go through the proxy, so they get their real name back.
 */
export async function getAs(page, path) {
  const jar = await page.context().cookies()
  const cookie = jar.map(({ name, value }) => `${name.replace(/^door-/, '__Host-')}=${value}`).join('; ')
  return page.request.get(path, cookie ? { headers: { cookie } } : {})
}
