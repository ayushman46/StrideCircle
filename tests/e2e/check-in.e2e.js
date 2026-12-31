import { DAY, HOUR } from './support/runner.js'
import { expect, test } from './support/fixtures.js'
import { arrive, heading, nav } from './support/steps.js'

const REST = 'Rest today, or keep any run short and easy.'

async function report(page, pain, area) {
  await page.getByLabel(pain, { exact: true }).check()
  if (area) await page.getByLabel(area, { exact: true }).check()
  await page.getByRole('button', { name: 'Save check-in' }).click()
}

test('pain in a check-in turns the distance into rest, and removing it brings the distance back', async ({ page, brands }) => {
  await arrive(page, brands)
  await page.getByRole('button', { name: 'Check in', exact: true }).click()

  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(page.getByText('Pick how it feels first. None is fine.')).toBeVisible()
  await page.getByLabel('Sore', { exact: true }).check()
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(page.getByText('Pick where it hurts, so we can tell if it keeps coming back.')).toBeVisible()
  await page.getByLabel('Calf', { exact: true }).check()
  await page.getByLabel('Left', { exact: true }).check()
  await page.getByLabel('8', { exact: true }).check()
  await page.getByRole('button', { name: 'Save check-in' }).click()

  await expect(page.getByText('Check-in saved.')).toBeVisible()
  await expect(heading(page)).toHaveText(REST)
  await expect(page.getByLabel('What does your plan say today?')).toHaveCount(0)
  await expect(page.getByRole('figure')).toHaveCount(0)

  await page.getByRole('link', { name: 'See a simple 7-day plan' }).click()
  await expect(heading(page)).toHaveText('A simple plan for the next 7 days')
  await expect(page.getByText('Longer run')).toHaveCount(0)
  await expect(page.getByText('Faster run')).toHaveCount(0)

  await nav(page, 'Runs').click()
  await page.getByRole('link', { name: /Mon,? 16 Nov/ }).click()
  await expect(page.getByText('Pain: sore, calf. Effort: 8 out of 10.')).toBeVisible()

  await page.getByRole('link', { name: 'Check in page' }).click()
  await expect(page.getByText('Pain: sore, calf, left side, effort 8 out of 10')).toBeVisible()
  await page.getByRole('button', { name: /Remove check-in/ }).click()
  await expect(page.getByText('Check-in removed.')).toBeVisible()
  await nav(page, 'Today').click()
  await expect(heading(page)).toHaveText('Up to 13.2 km is a sensible limit today.')
})

test('the same sore spot on three days says to see a physiotherapist', async ({ page, brands, skip }) => {
  await arrive(page, brands)
  for (const day of [1, 2, 3]) {
    await page.goto('/check-in')
    await report(page, 'A niggle', 'Knee')
    await expect(heading(page)).toHaveText('Check-in saved')
    if (day < 3) await skip(DAY)
  }
  await expect(page.getByRole('region', { name: 'Pain' })).toContainText(/physiotherapist/)
  await page.getByRole('link', { name: 'Open Today' }).click()
  await expect(page.getByRole('region', { name: 'Pain' })).toContainText(/physiotherapist/)
  await expect(heading(page)).toHaveText(REST)
  await expect(page.getByText('13.2 km').filter({ visible: true })).toHaveCount(0)
})

test('a check-in without pain keeps the distance and is not asked for twice', async ({ page, brands, skip }) => {
  await arrive(page, brands)
  await skip(HOUR / 4)
  await page.getByRole('button', { name: 'Check in', exact: true }).click()
  await report(page, 'None')
  await expect(page.getByText('Check-in saved.')).toBeVisible()
  await expect(heading(page)).toHaveText('Up to 13.2 km is a sensible limit today.')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Your last run' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Check in', exact: true })).toHaveCount(0)
})

test('Chest stops every answer about running until the runner says a doctor has cleared them', async ({ page, brands }) => {
  const STOP = 'Stop running and get medical help now.'
  await arrive(page, brands)
  await page.goto('/check-in')
  await expect(page.getByText('For chest pain, trouble breathing or feeling faint, stop and get medical help now.')).toBeVisible()
  await page.getByLabel('A niggle', { exact: true }).check()
  await page.getByLabel('Chest', { exact: true }).check()
  await expect(page.getByRole('status').filter({ hasText: STOP })).toContainText('call your local emergency number')
  await expect(page.getByRole('group', { name: 'Which side?' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(heading(page)).toHaveText('Check-in saved')
  const help = page.getByRole('region', { name: 'Medical help' })
  await expect(help).toContainText(STOP)
  await expect(help).not.toContainText(/physiotherapist/)

  await page.getByRole('link', { name: 'Open Today' }).click()
  await expect(heading(page)).toHaveText(STOP)
  await expect(page.getByLabel('What does your plan say today?')).toHaveCount(0)
  await expect(page.getByText('One thing to do this week')).toHaveCount(0)
  await expect(page.getByRole('main')).not.toContainText(/13\.2 km|physiotherapist/)
  await nav(page, 'Race').click()
  await expect(heading(page)).toHaveText(STOP)
  await expect(page.getByRole('heading', { name: /race time/ })).toHaveCount(0)
  await page.goto('/plan')
  await expect(page.getByRole('region', { name: 'Medical help' })).toContainText(STOP)
  await expect(page.getByText(/Easy run|Longer run|Rest, or a walk/)).toHaveCount(0)

  // The way back takes two steps, and the first one can be left.
  await page.goto('/today')
  await page.getByRole('button', { name: 'A doctor has said I can run again' }).click()
  await page.getByRole('button', { name: 'Not now' }).click()
  await expect(heading(page)).toHaveText(STOP)
  await page.getByRole('button', { name: 'A doctor has said I can run again' }).click()
  await page.getByRole('button', { name: 'Remove it' }).click()
  await expect(heading(page)).toHaveText('Up to 13.2 km is a sensible limit today.')
})
