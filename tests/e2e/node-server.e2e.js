import { expect, test } from './support/fixtures.js'
import { arrive, checkForRuns, heading, nav } from './support/steps.js'

// `npm start`: the same site without Vercel.
const usesNode = async (page) => {
  expect(await (await page.request.get('/health')).json()).toEqual({ ok: true }) // Only server/serve.js has this address.
  const response = await page.goto('/')
  expect(response.headers()['content-security-policy']).toContain("script-src 'self'")
}

test.describe('npm start', () => {
  test.use({ siteEnv: { SERVED_BY: 'node' } })

  test('npm start: a runner can link, read every answer, sync again and log out', async ({ page, brands }) => {
    await usesNode(page)
    await arrive(page, brands)
    for (const [name, text] of [['Runs', /You ran/], ['Race', /Your training points to/], ['Records', /without stopping is/]]) {
      await nav(page, name).click()
      await expect(heading(page)).toHaveText(text)
      await page.reload()
      await expect(heading(page)).toHaveText(text)
    }
    await nav(page, 'Today').click()
    await checkForRuns(page)
    await page.goto('/settings')
    await page.getByRole('button', { name: 'Log out' }).click()
    await page.waitForURL(/\/$/)
  })
})

test.describe('npm start with the sample only', () => {
  test.use({ siteEnv: { SERVED_BY: 'node', STORE: 'sample' } })

  test('npm start, sample only: the sample opens and linking is closed', async ({ page }) => {
    await usesNode(page)
    await page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first().click()
    await page.waitForURL(/\/today$/)
    await expect(heading(page)).not.toContainText('Is that too far today?')
    await expect(heading(page)).toContainText('km')
    await page.goto('/connect')
    await expect(heading(page)).toHaveText('Linking a watch is not open yet')
  })
})
