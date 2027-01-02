import { expect, test } from './support/fixtures.js'
import { run } from './support/runner.js'
import { givePast, heading, link, skipQuestions } from './support/steps.js'

test('three longer runs in a week: the limit stays at the last of them, and the page says why and judges a plan by it', async ({ page, brands }) => {
  givePast(brands, [run(2, 12.1, 3), run(4, 11, 3), run(6, 10, 3)])
  await link(page)
  await skipQuestions(page)
  await expect(heading(page)).toHaveText(/^You took a big step in the last 7\sdays\. Keep today easy, and well inside 12\.[01]\skm\.$/)
  await expect(page.getByRole('main')).toContainText(/so we keep the limit at 12\.[01]\skm for now: that is our own caution, not a finding of the study\./)
  await page.getByLabel('What does your plan say today?').fill('13')
  await expect(page.getByRole('main')).toContainText(/is too far today: keep it shorter and easy\./)
  await expect(page.getByRole('main')).toContainText(/past the limit/)
})
