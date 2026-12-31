import { expect, test } from './support/fixtures.js'
import { arrive, nav } from './support/steps.js'

test.use({ siteEnv: { GROQ_API_KEY: 'test-key-not-real' } })

test('AI wording: off until asked for, sends finished facts only, and drops a made-up number', async ({ page, brands, site, expected }) => {
  await arrive(page, brands)
  await nav(page, 'Runs').click()
  await page.getByRole('link', { name: /Mon,? 16 Nov/ }).click()
  await expect(page.getByRole('heading', { name: 'Clock time and watch time' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reword this with AI' })).toHaveCount(0)

  await page.goto('/settings')
  await page.getByRole('button', { name: 'Turn on AI wording' }).click()
  await expect(page.getByRole('heading', { name: 'AI wording is on' })).toBeVisible()
  expect(brands.state.aiCalls).toEqual([])

  brands.state.aiReply = () => 'You were 52 s per km slower than usual. The heat is the most likely reason.'
  await nav(page, 'Runs').click()
  await page.getByRole('link', { name: /Mon,? 16 Nov/ }).click()
  await page.getByRole('button', { name: 'Reword this with AI' }).click()
  await expect(page.getByText('You were 52 s per km slower than usual. The heat is the most likely reason.')).toBeVisible()
  expect(brands.state.aiCalls).toHaveLength(1)
  expect(JSON.stringify(brands.state.aiCalls)).not.toMatch(/runner-one|40\.4|-3\.7|2026|Nov/)

  expect(site.logs, 'a fair answer is not a fault').toEqual([])

  // The owner can see that an answer was dropped, but not what it said.
  expected.server.push(/^\{"where":"ai check","name":"AiError","code":"check_failed"\}$/)
  brands.state.aiReply = () => 'You were 97 seconds slower because of the heat.'
  await page.reload()
  await page.getByRole('button', { name: 'Reword this with AI' }).click()
  await expect(page.getByText('The AI wording did not match our numbers, so we dropped it.')).toBeVisible()
  expect(site.logs).toHaveLength(1)
})
