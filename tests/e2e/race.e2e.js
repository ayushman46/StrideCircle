import { DAY, HOUR, run } from './support/runner.js'
import { expect, test } from './support/fixtures.js'
import { knownBug } from './support/known-bug.js'
import { arrive, checkForRuns, givePast, heading, link, nav, skipQuestions } from './support/steps.js'

/** A 5 km race three days after the range was given, brought in by a second sync. */
async function raceDay({ page, brands, site, skip }) {
  await arrive(page, brands)
  await skip(3 * DAY)
  brands.state.coros.activities.get('runner-one').push(run(0, 5.02, 3.56, { hr: 178 }, { from: site.nowMs(), hour: '08:00' }))
  await checkForRuns(page)
  await expect(page.getByText('COROS: 1 new run.')).toBeVisible()
  await page.getByRole('link', { name: 'See why' }).click()
}

async function saveTime(page, minutes, seconds) {
  await page.getByLabel('Minutes').fill(minutes)
  await page.getByLabel('Seconds').fill(seconds)
  await page.getByRole('button', { name: 'Save race time' }).click()
}

test('marking a race scores the range we gave before it', async ({ page, brands, site, skip }) => {
  await raceDay({ page, brands, site, skip })
  await page.getByRole('button', { name: 'This was a race' }).click()
  await expect(page.getByLabel('5K', { exact: true })).toBeChecked()
  await saveTime(page, '5', '0')
  await expect(page.getByText('We read that as 5:00, which does not fit the distance.')).toBeVisible()
  await saveTime(page, '23', '30')
  await expect(page.getByRole('heading', { name: 'You raced this' })).toBeVisible()
  await expect(page.getByText('5K, official time 23:30.')).toBeVisible()

  await page.getByRole('link', { name: 'See how our range did' }).click()
  await expect(page.getByText('1 of 1 race landed inside the range.')).toBeVisible()
  await expect(page.getByText('You finished inside it.')).toBeVisible()
  expect(await site.store.accuracySummary()).toEqual({ races: 1, inside: 1, runners: 1 })

  // A slower official time is a miss, and is counted as one.
  await page.getByRole('link', { name: /5K, 21 November 2026/ }).click()
  await page.getByRole('button', { name: 'Change the race time' }).click()
  await saveTime(page, '30', '0')
  await nav(page, 'Race').click()
  await expect(page.getByText('0 of 1 race landed inside the range.')).toBeVisible()
  await expect(page.getByText(/We missed by 5 min/)).toBeVisible()
  expect(await site.store.accuracySummary()).toEqual({ races: 1, inside: 0, runners: 1 })

  await page.getByRole('link', { name: /5K, 21 November 2026/ }).click()
  await page.getByRole('button', { name: 'This was not a race' }).click()
  await expect(page.getByRole('heading', { name: 'Was this a race?' })).toBeVisible()
  await nav(page, 'Race').click()
  await expect(page.getByText('Nothing to compare yet.')).toBeVisible()
  expect(await site.store.accuracySummary()).toEqual({ races: 0, inside: 0, runners: 0 })
})

/** Another invented runner with one race, `sec` seconds long, after a range of 1400 to 1500 seconds. */
async function addRacer(store, index, sec) {
  const user = await store.createUser({ displayName: `Runner ${index}`, isDemo: false })
  const range = { distanceM: 5000, lowSec: 1400, midSec: 1440, highSec: 1500, confidence: 'high', basis: null }
  await store.savePrediction({ ...range, userId: user.id, madeAt: '2026-11-01T08:00:00.000Z' })
  await store.upsertRuns(user.id, [{
    provider: 'coros', providerRunId: `race-${index}`, startAt: '2026-11-08T08:00:00.000Z', utcOffsetMin: 60, name: 'Run', sport: 'run',
    distanceM: 5000, elapsedSec: sec, timerSec: sec, pausedSec: 0, pauseCount: 0, elevationGainM: 0, avgHr: null, maxHr: null,
    startLat: null, startLon: null, efforts: [], splits: [], detail: 'samples', weather: null, sleepMin: null,
  }])
  const [stored] = await store.listRuns(user.id)
  await store.updateRun(user.id, stored.id, { isRace: true, raceDistanceM: 5000, officialTimeSec: sec })
}

test('the public accuracy page stays quiet under 20 races, then counts the race just marked', async ({ page, brands, site, skip, browser }) => {
  for (let i = 0; i < 19; i += 1) await addRacer(site.store, i, i < 15 ? 1450 : 1700)
  // The answer may be cached for five minutes, so the first look is from another browser.
  const visitor = await browser.newContext({ baseURL: site.url })
  const other = await visitor.newPage()
  await other.goto('/accuracy')
  await expect(heading(other)).toHaveText('Not enough races yet')
  await visitor.close()
  await raceDay({ page, brands, site, skip })
  await page.getByRole('button', { name: 'This was a race' }).click()
  await saveTime(page, '23', '30')
  await expect(page.getByRole('heading', { name: 'You raced this' })).toBeVisible()
  await page.goto('/accuracy')
  await expect(heading(page)).toHaveText('16 of 20 races finished inside our range')
})

test('KNOWN BUG: a race is scored against the range the runner was shown before it', async ({ page, brands, site, skip }) => {
  givePast(brands)
  await link(page)
  await page.getByRole('button', { name: 'Skip', exact: true }).click()
  await page.getByLabel('Minutes').fill('20')
  await page.getByLabel('Seconds').fill('0')
  await page.getByLabel('Date').fill('2026-11-08')
  await page.getByRole('button', { name: 'Save and continue' }).click()
  await expect(heading(page)).toHaveText('Any past injuries?')
  await skipQuestions(page)
  await nav(page, 'Race').click()
  await expect(heading(page)).toHaveText(/ in \d\d:\d\d to \d\d:\d\d\.$/)
  const [, low, high] = (await heading(page).innerText()).match(/ in\s(\S+)\sto\s(\S+)\.$/)

  // The same evening the runner races 5 km in 20:20, inside that range.
  expect(low < '20:20' && '20:20' < high, `${low} to ${high}`).toBe(true)
  await skip(9 * HOUR)
  brands.state.coros.activities.get('runner-one').push(run(0, 5.02, 4.1, {}, { from: site.nowMs(), hour: '16:00' }))
  await nav(page, 'Today').click()
  await expect(page.getByRole('button', { name: 'Check for new runs' })).toBeEnabled()
  await checkForRuns(page)
  await expect(page.getByRole('main').getByText('5.0 km').first()).toBeVisible()
  await page.getByRole('link', { name: 'See why' }).click()
  await page.getByRole('button', { name: 'This was a race' }).click()
  await saveTime(page, '20', '20')
  await page.getByRole('link', { name: 'See how our range did' }).click()
  await expect(page.getByText(/We said/)).toBeVisible()
  knownBug('Ranges are saved only after a sync and once a day, so a typed race time changes the page but not the range that is scored')
  await expect(page.getByText(`We said ${low} to ${high}. You finished inside it.`)).toBeVisible()
})

test('two records from different runs are not explained by the stop in one of them', async ({ page, brands }) => {
  await arrive(page, brands)
  await nav(page, 'Records').click()
  await expect(heading(page)).toHaveText('Your best 10 km without stopping is 57:28') // 10 November
  // 55:33 is from 3 November. Adding its 1 min 30 s back gives 57:03, not 57:28.
  await expect(page.getByText('because it left out 1 min 30 s of standing still.')).toHaveCount(0)
})
