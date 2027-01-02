import { DAY, HOUR } from './support/runner.js'
import { expect, test } from './support/fixtures.js'
import { arrive, heading, nav } from './support/steps.js'

const SORE = 'Do not run until it has settled.'
const SEEN = 'Do not run today. Please see a physiotherapist first.'
const STOP = 'Stop running and get medical help now.'
const CALL = 'Call your local emergency number if you have chest pain, trouble breathing or feel faint.'
const ASK = 'Chest pain, trouble breathing or feeling faint?'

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
  await expect(heading(page)).toHaveText(SORE)
  await expect(page.getByLabel('What does your plan say today?')).toHaveCount(0)
  await expect(page.getByRole('figure')).toHaveCount(0)
  // Nothing on the page says how to run today.
  await expect(page.getByRole('main')).not.toContainText(/short and easy|keep it easy/i)

  await page.goto('/plan')
  await expect(heading(page)).toHaveText('A simple plan for the next 7 days')
  await expect(page.getByRole('main')).toContainText('No runs planned.')
  await expect(page.getByRole('main')).toContainText('Do not run until the pain has settled. Then check in without pain.')
  await expect(page.getByText(/Easy run|Longer run|Faster run/)).toHaveCount(0)
  // A rest day says what the week says, and offers no walk in place of the run.
  await expect(page.getByRole('listitem').filter({ hasText: 'Rest' }).first()).toContainText('Do not run.')
  await expect(page.getByRole('main')).not.toContainText(/a walk/)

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

test('on a phone, a save without an answer brings the question back with the focus on it', async ({ page, brands }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await arrive(page, brands)
  await page.goto('/check-in')
  const save = page.getByRole('button', { name: 'Save check-in' })
  const missing = async (question, message, first) => {
    const group = page.getByRole('group', { name: question })
    // Out of sight above, as it is for somebody who answered further down and then pressed the pinned button.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await save.click()
    await expect(group.getByText(message)).toBeInViewport({ ratio: 1 })
    await expect(group.getByText(question)).toBeInViewport({ ratio: 1 })
    await expect(group.getByLabel(first, { exact: true })).toBeFocused()
    await expect(group.getByRole('radio', { checked: true })).toHaveCount(0)
    // The focused answer is not under the pinned button.
    const answer = await group.locator('.choice').first().boundingBox()
    expect(answer.y + answer.height).toBeLessThan((await save.boundingBox()).y)
  }
  await missing('Any pain?', 'Pick how it feels first. None is fine.', 'None')
  await page.getByLabel('Sore', { exact: true }).check()
  await missing('Where?', 'Pick where it hurts, so we can tell if it keeps coming back.', 'Foot')
  // And again, for somebody who presses twice.
  await missing('Where?', 'Pick where it hurts, so we can tell if it keeps coming back.', 'Foot')
})

test('the same sore spot on three days says to see a physiotherapist', async ({ page, brands, skip }) => {
  await arrive(page, brands)
  for (const day of [1, 2, 3]) {
    await page.goto('/check-in')
    await report(page, 'A little', 'Knee')
    await expect(heading(page)).toHaveText('Check-in saved')
    if (day < 3) await skip(DAY)
  }
  await expect(page.getByRole('region', { name: 'Pain' })).toContainText(/physiotherapist/)
  await page.getByRole('link', { name: 'Open Today' }).click()
  await expect(page.getByRole('region', { name: 'Pain' })).toContainText(/physiotherapist/)
  await expect(heading(page)).toHaveText(SEEN)
  await expect(page.getByText('13.2 km').filter({ visible: true })).toHaveCount(0)
  await expect(page.getByRole('main')).not.toContainText(/short and easy/i)
  // The race page keeps its range, and says that it is no reason to race.
  await nav(page, 'Race').click()
  await expect(page.getByRole('main')).toContainText('You reported a little knee pain today. This range is what your runs point to. It does not say that you should race.')
  await page.goto('/plan')
  await expect(page.getByRole('main')).toContainText('No runs planned.')
  await expect(page.getByRole('main')).not.toContainText(/a walk/)
})

test('pain that made me stop, then "None" the same day: today stays without running, and the next day it counts', async ({ page, brands, skip }) => {
  await arrive(page, brands)
  await page.goto('/check-in')
  await report(page, 'Made me stop', 'Knee')
  await expect(page.getByRole('region', { name: 'Pain' })).toContainText('Until then, do not run. If it has gone tomorrow, check in without pain.')
  await skip(HOUR / 4)
  await page.goto('/check-in')
  await report(page, 'None')
  await expect(heading(page)).toHaveText('Check-in saved')
  await expect(page.getByRole('region', { name: 'Pain' })).toContainText(
    'You checked in without pain today. After pain like this, the same day is too soon to count, so do not run today. If it has gone tomorrow, check in without pain again.',
  )
  await page.getByRole('link', { name: 'Open Today' }).click()
  await expect(heading(page)).toHaveText(SEEN)
  await expect(page.getByRole('main')).toContainText('checked in without pain, tomorrow at the earliest.')
  // Nothing under "do not run" says that this is only a guide: that sentence is with the numbers.
  await expect(page.getByText(/This is a guide, not a guarantee/).filter({ visible: true })).toHaveCount(0)
  await page.goto('/plan')
  await expect(page.getByRole('main')).toContainText('Please see a physiotherapist first. You checked in without pain today. After pain like this, the same day is too soon to count, so do not run today.')

  await skip(DAY)
  await page.goto('/check-in')
  await report(page, 'None')
  await page.getByRole('link', { name: 'Open Today' }).click()
  await expect(heading(page)).toHaveText(/^You reported knee pain\.\sKeep today short and easy:\s[\d.]+\skm\sor\sless\.$/)
  await expect(page.getByText(/It knows your runs, not your health\./).filter({ visible: true })).toHaveCount(1)
})

test('pain that made me stop, and then silence: weeks later Today asks how it is, and has the way to say so', async ({ page, brands, skip }) => {
  await arrive(page, brands)
  await page.goto('/check-in')
  await report(page, 'Made me stop', 'Knee')
  await expect(heading(page)).toHaveText('Check-in saved')
  await page.getByRole('link', { name: 'Open Today' }).click()
  // On the day itself an answer would not count yet, so none is asked for.
  await expect(heading(page)).toHaveText(SEEN)
  await expect(page.getByRole('link', { name: 'Tell us how it is now' })).toHaveCount(0)

  await skip(20 * DAY)
  await page.goto('/today')
  await expect(heading(page)).toHaveText('Do not run yet. First tell us how your knee is now.')
  await expect(page.getByText('13.2 km').filter({ visible: true })).toHaveCount(0)
  await expect(page.getByRole('figure')).toHaveCount(0)
  await page.goto('/plan')
  await expect(page.getByRole('main')).toContainText('First tell us how your knee is now.')
  await page.getByRole('link', { name: 'Tell us how it is now' }).click()
  await expect(page).toHaveURL(/\/check-in$/)

  await page.goto('/today')
  await page.getByRole('link', { name: 'Tell us how it is now' }).click()
  await report(page, 'None')
  await page.getByRole('link', { name: 'Open Today' }).click()
  await expect(heading(page)).toHaveText(/^You reported knee pain\.\sKeep today short and easy:\s[\d.]+\skm\sor\sless\.$/)
})

test('sore, and then silence: after a week Today asks how it is, and one answer opens the way back', async ({ page, brands, skip }) => {
  await arrive(page, brands)
  await page.goto('/check-in')
  await report(page, 'Sore', 'Knee')
  // Saved first: a check-in that reaches the site after the skip would be from nine days later.
  await expect(heading(page)).toHaveText('Check-in saved')
  await skip(9 * DAY)
  await page.goto('/today')
  await expect(heading(page)).toHaveText('Do not run yet. First tell us how your knee is now.')
  await page.getByRole('link', { name: 'Tell us how it is now' }).click()
  await report(page, 'A little', 'Knee')
  await page.getByRole('link', { name: 'Open Today' }).click()
  // Still some pain: no distance yet, and the way to answer stays.
  await expect(heading(page)).toHaveText(SORE)
  await page.getByRole('link', { name: 'Tell us how it is now' }).click()
  await report(page, 'None')
  await page.getByRole('link', { name: 'Open Today' }).click()
  await expect(heading(page)).toHaveText(/^You reported knee pain\.\sKeep today short and easy:\s[\d.]+\skm\sor\sless\.$/)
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

test('yes to chest pain, trouble breathing or feeling faint stops every answer until a doctor has cleared the runner', async ({ page, brands }) => {
  await arrive(page, brands)
  // A run explained before the stop, so that the page has reasons to take away.
  await nav(page, 'Runs').click()
  await page.getByRole('link', { name: /Mon,? 16 Nov/ }).click()
  await expect(page.getByRole('heading', { name: /^The reasons? we found$/ })).toBeVisible()
  const runUrl = page.url()

  await page.goto('/check-in')
  // The question stands first and "No" is already chosen: nobody else has to tap it.
  const first = page.getByRole('group').first()
  await expect(first).toContainText(ASK)
  await expect(first.getByLabel('No', { exact: true })).toBeChecked()
  await expect(page.getByLabel('Chest', { exact: true })).toHaveCount(0)
  await first.getByLabel('Yes', { exact: true }).check()
  // What to do is said at once, before anything is saved, and the questions about pain go away.
  await expect(page.getByRole('status').filter({ hasText: STOP })).toContainText(CALL)
  await expect(page.getByRole('group', { name: 'Any pain?' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(heading(page)).toHaveText('Check-in saved')
  const help = page.getByRole('region', { name: 'Medical help' })
  await expect(help.first()).toContainText(STOP)
  await expect(help.first()).toContainText(CALL)
  await expect(page.getByRole('main')).not.toContainText(/physiotherapist/)

  await page.getByRole('link', { name: 'Open Today' }).click()
  await expect(heading(page)).toHaveText(STOP)
  await expect(page.getByLabel('What does your plan say today?')).toHaveCount(0)
  await expect(page.getByText('One thing to do this week')).toHaveCount(0)
  await expect(page.getByRole('main')).not.toContainText(/13\.2 km|physiotherapist|was slower|was faster|likely/)
  await nav(page, 'Race').click()
  await expect(heading(page)).toHaveText(STOP)
  await expect(page.getByRole('heading', { name: /race time/ })).toHaveCount(0)
  await page.goto('/plan')
  await expect(page.getByRole('region', { name: 'Medical help' })).toContainText(STOP)
  await expect(page.getByText(/Easy run|Longer run|Rest, or a walk/)).toHaveCount(0)

  // The run keeps its numbers and loses its reasons.
  await page.goto(runUrl)
  await expect(page.getByRole('region', { name: 'Medical help' })).toContainText(CALL)
  await expect(page.getByRole('heading', { name: /^The reasons? we found$/ })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Clock time and watch time' })).toBeVisible()
  // The pages with no running advice of their own say it shortly, above everything else.
  for (const path of ['/runs', '/records', '/more', '/settings']) {
    await page.goto(path)
    const banner = page.getByRole('region', { name: 'Medical help' })
    await expect(banner).toContainText(STOP)
    await expect(banner).toContainText(CALL)
    await expect(banner.getByRole('link', { name: 'Read more on Today' })).toBeVisible()
  }

  // It cannot be removed with one tap from the list: there, too, the way back is the question about a doctor.
  await page.goto('/check-in')
  const item = page.getByRole('listitem').filter({ hasText: `${ASK.replace('?', '')}: yes.` })
  await expect(item).toContainText('This stops your running answers.')
  await expect(item.getByRole('button', { name: /Remove/ })).toHaveCount(0)
  await item.getByRole('button', { name: 'A doctor has said I can run again' }).click()
  await expect(item).toContainText('Only say yes if a doctor has told you that you can run again.')
  await item.getByRole('button', { name: 'Not now' }).click()

  // Two steps, and the first one can be left.
  await page.goto('/today')
  await page.getByRole('button', { name: 'A doctor has said I can run again' }).click()
  await page.getByRole('button', { name: 'Not now' }).click()
  await expect(heading(page)).toHaveText(STOP)
  await page.getByRole('button', { name: 'A doctor has said I can run again' }).click()
  await page.getByRole('button', { name: 'Yes, a doctor has said so' }).click()
  await expect(heading(page)).toHaveText('Up to 13.2 km is a sensible limit today.')

  // The check-in is still there, marked, and can now be removed like any other.
  await page.goto('/check-in')
  await expect(page.getByRole('region', { name: 'Medical help' })).toHaveCount(0)
  await expect(item).toContainText(/Cleared by a doctor, you told us on \d+ \w+/)
  await item.getByRole('button', { name: /Remove check-in/ }).click()
  await expect(page.getByText('Check-in removed.')).toBeVisible()
  await expect(item).toHaveCount(0)
})

// Tabs of one browser tell each other at once (stop-everywhere.e2e.js). A phone hears nothing, and neither do these.
const deaf = (page) => page.addInitScript(() => { delete window.BroadcastChannel })

test('a second tab that was open before the stop does not go on giving running advice', async ({ page, brands, context }) => {
  await arrive(page, brands)
  const other = await context.newPage()
  await deaf(other)
  await other.goto('/today')
  await expect(heading(other)).toHaveText('Up to 13.2 km is a sensible limit today.')

  await page.goto('/check-in')
  await page.getByRole('group').first().getByLabel('Yes', { exact: true }).check()
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(heading(page)).toHaveText('Check-in saved')

  // A typed distance in the old tab asks the server, and its answer wins over what the tab remembered.
  await other.getByLabel('What does your plan say today?').fill('12')
  await expect(heading(other)).toHaveText(STOP)
  await expect(other.getByText('Checking that distance')).toHaveCount(0)
  await expect(other.getByRole('main')).not.toContainText(/13\.2 km|Inside the limit/)
  await other.close()
})

test('a page left open learns of the stop by itself within a few minutes, with nothing typed or tapped', async ({ page, brands, context }) => {
  await arrive(page, brands)
  const today = await context.newPage()
  await deaf(today)
  await today.goto('/today')
  await expect(heading(today)).toHaveText('Up to 13.2 km is a sensible limit today.')
  const runs = await context.newPage()
  await deaf(runs)
  await runs.goto('/runs')
  await expect(runs.getByRole('region', { name: 'Medical help' })).toHaveCount(0)

  await page.goto('/check-in')
  await page.getByRole('group').first().getByLabel('Yes', { exact: true }).check()
  await page.getByRole('button', { name: 'Save check-in' }).click()
  await expect(heading(page)).toHaveText('Check-in saved')

  // Once: all tabs share this clock, and a second jump would make an answer still on its way look minutes late. So would bringing
  // this tab to the front before it, because a tab that comes into view asks at once.
  await today.clock.fastForward(5 * 60_000)
  await expect(heading(today)).toHaveText(STOP)
  await expect(today.getByRole('main')).not.toContainText('13.2 km')
  await runs.bringToFront()
  await expect(runs.getByRole('region', { name: 'Medical help' })).toContainText(CALL)
})
