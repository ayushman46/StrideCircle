import { gzipSync } from 'node:zlib'
import { makeFit, makeTcx } from '../providers/helpers.js'
import { listen } from './support/asked.js'
import { expect, test } from './support/fixtures.js'
import { heading } from './support/steps.js'

// Plan check, with the past weeks filled in from run files. Every plan, run and file here is invented.
test.use({ siteEnv: { STORE: 'sample' } })

const PLAN = ['Week 1: Tue 5 km, Sun 10 km', 'Week 2: Tue 5 km, Sun 11 km', 'Week 3: Tue 5 km, Sun 12 km', 'Week 4: Tue 5 km, Sun 13 km', 'Week 5: Tue 5 km, Sun 10 km race'].join('\n')
const CSV = `Activity Date,Activity Type,Distance,Distance,Moving Time
"Nov 22, 2026, 8:00:00 AM",Run,9.87,9876.5,3000
"Dec 13, 2026, 8:01:00 AM",Run,4.50,4500,1500
"Dec 20, 2026, 11:30:00 PM",Run,11.05,11059.9,3600
"Dec 26, 2026, 8:00:00 AM",Ride,40.00,40001,5000
"Jun 1, 2026, 8:00:00 AM",Run,21.00,21001,7000
`
const file = (name, content) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) })
const rest = (page) => page.locator('.plan-rest')
const panel = (page) => rest(page).locator('.from-files')
const group = (page, number) => rest(page).locator('.past-week', { has: page.getByRole('group', { name: `How did week ${number} go?` }) })
const inWeek = (page, number) => rest(page).getByLabel(`Your longest run in week ${number}`)
const before = (page) => rest(page).getByLabel('Your longest run in the 30 days before week 1')

async function open(page, { plan = PLAN, from = '4', unit = null } = {}) {
  await page.clock.setFixedTime('2026-12-30T10:00:00+01:00')
  await page.goto('/plan-check')
  await expect(heading(page)).toHaveText('Check a plan before you run it')
  await page.getByLabel('Your plan').fill(plan)
  if (unit) await page.getByLabel(unit).check()
  await rest(page).getByLabel('Which week starts next?').selectOption(from)
  await panel(page).getByRole('button', { name: 'Fill in from run files' }).click()
}
const choose = (page, files) => panel(page).locator('input[type=file]').setInputFiles(files)
const FILES = () => [
  file('sunday.tcx.gz', gzipSync(makeTcx({ start: '2026-12-13T08:00:00Z' }))), file('activities.csv', CSV),
  file('ride.fit', makeFit({ sport: 2 })), file('export.zip', 'PK\u0003\u0004'),
]

/** What was answered before the page was opened is one line until this is pressed. */
const unfoldAnswers = (page) => rest(page).getByRole('button', { name: /^Change the answers of/ }).click()

test('plan check: past weeks are filled in from run files, and nothing is sent or kept', async ({ page, context }) => {
  await open(page)
  const asked = listen(page)
  const cookies = JSON.stringify(await context.cookies())

  await choose(page, FILES())
  await expect(panel(page).getByText('4 runs read. Give the day week 1 started, and we put each run in its week.')).toBeVisible()
  await expect(group(page, 1).getByLabel('Something else')).not.toBeChecked()
  await panel(page).getByLabel('The day week 1 started').fill('2026-12-07')

  // 20 December, 23:30 in UTC, is Monday of week 3 in Madrid. So week 2 has no run, and that stays a question.
  await expect(before(page)).toHaveValue('9.87')
  await expect(inWeek(page, 1)).toHaveValue('4.5')
  await expect(inWeek(page, 3)).toHaveValue('11.05')
  await expect(group(page, 1)).toContainText(/From your files: one run, on Sunday,? 13 December\./)
  await expect(group(page, 2)).toContainText('They may not hold every run, so we ask you.')
  for (const how of ['As in the plan', 'Something else', 'No runs']) await expect(group(page, 2).getByLabel(how)).not.toBeChecked()
  await expect(panel(page)).toContainText('4 runs read. 3 are from the weeks below or the 30 days before week 1. 1 is from another day and was not used.')
  await expect(panel(page)).toContainText('3 runs have no time zone in the file, so we took the day from the clock of this device.')
  await expect(panel(page).locator('.files-skipped li')).toHaveText([/^activities\.csv: 1 activity in this file is not a run/, /^ride\.fit: This is not a run/, /^export\.zip: This zip file could not be opened here/])
  await expect(panel(page).getByRole('status')).toContainText('3 files were left out, or a part of them.')

  await rest(page).getByLabel('Well, and nothing hurts').check()
  await expect(rest(page).getByText('Answer each question above.')).toBeVisible()
  await expect(rest(page).locator('.rest-answer h3')).toHaveCount(0)
  await group(page, 2).getByLabel('No runs').check()
  await expect(rest(page).locator('.rest-answer h3')).toBeVisible()

  // The runner knows better. Files read later do not undo it.
  await inWeek(page, 1).fill('10')
  await expect(group(page, 1)).toContainText('Your files say 4.5 km')
  await choose(page, [file('again.tcx', makeTcx({ start: '2026-12-13T08:00:00Z' })), file('tuesday.tcx', makeTcx({ start: '2026-12-15T08:00:00Z' }))])
  await expect(panel(page)).toContainText('5 runs read.')
  await expect(inWeek(page, 1)).toHaveValue('10')
  await expect(group(page, 2)).toContainText('Your files say 4.5 km')
  await expect(group(page, 2).getByLabel('No runs')).toBeChecked()

  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0)
  expect(JSON.stringify(await context.cookies())).toBe(cookies)
  expect(asked.filter((line) => !/^GET \/assets\/[\w.-]+\.js$/.test(line)), 'only the scripts that read files').toEqual([])
  expect(asked.length).toBeGreaterThan(0)

  // Kept when asked: the distances and the day, and nothing else of the files.
  await rest(page).getByRole('button', { name: 'Keep this plan in this browser' }).click()
  const held = await page.evaluate(() => localStorage.getItem('stride-plan'))
  expect(JSON.parse(held)).toMatchObject({ started: '2026-12-07', start: '9.87', startBy: 'file', startRuns: [[-15, 9876]], past: { 1: { typed: '10' }, 2: { how: 'none' }, 3: { how: 'other', typed: '11.05', file: true, first: 0, runs: [[0, 11059]] } } })
  // Besides the first days of its weeks it names one day: today, on which the runner said which week comes next.
  // So does what we said of the weeks ahead.
  const { since, told, ...others } = JSON.parse(held)
  expect(since).toBe('2026-12-30')
  expect([...new Set(JSON.stringify(told).match(/\d{4}-\d\d-\d\d/g))]).toEqual(['2026-12-30'])
  expect(JSON.stringify(others)).not.toMatch(/tcx|csv|fit|2026-12-(?!07|14|21)|T\d\d:|utc|movingSec/i)
  await page.reload()
  await unfoldAnswers(page)
  await expect(inWeek(page, 3)).toHaveValue('11.05')
  await expect(group(page, 3)).toContainText('Filled in from your files.')
  await expect(group(page, 1)).not.toContainText('files')
})

test('plan check: another day moves the runs, and the files can be taken out again', async ({ page }) => {
  await open(page)
  await panel(page).getByLabel('The day week 1 started').fill('2026-12-07')
  await choose(page, FILES())
  await expect(inWeek(page, 3)).toHaveValue('11.05')
  await panel(page).getByLabel('The day week 1 started').fill('2026-12-08')
  await expect(inWeek(page, 2)).toHaveValue('11.05')
  await expect(inWeek(page, 3)).toHaveCount(0)
  await panel(page).getByLabel('The day week 1 started').fill('2027-02-01')
  await expect(panel(page).getByText('That day is still to come.')).toBeVisible()
  await panel(page).getByLabel('The day week 1 started').fill('2026-12-07')
  await expect(inWeek(page, 1)).toHaveValue('4.5')
  await group(page, 2).getByLabel('As in the plan').check()
  await panel(page).getByRole('button', { name: 'Remove the files' }).click()
  await expect(inWeek(page, 1)).toHaveCount(0)
  await expect(before(page)).toHaveValue('')
  await expect(group(page, 2).getByLabel('As in the plan')).toBeChecked()
  await expect(panel(page).getByRole('button', { name: 'Choose files' })).toBeFocused()
})

test('plan check: a plan with dates gives the day itself, and ill takes every distance away', async ({ page }) => {
  await open(page, { plan: '2026-12-07: 5 km\n2026-12-13: 10 km\n2026-12-20: 11 km\n2026-12-27: 12 km\n2027-01-03: 13 km', from: '4' })
  await expect(panel(page).getByLabel('The day week 1 started')).toHaveValue('2026-12-07')
  await expect(panel(page).getByText('From your plan. Change it if you began on another day.')).toBeVisible()
  await choose(page, FILES())
  await expect(inWeek(page, 3)).toHaveValue('11.05')
  await rest(page).getByLabel('Still ill, or something hurts').check()
  await expect(rest(page).getByText('No distances while you are ill or something hurts.')).toBeVisible()
  await expect(rest(page)).not.toContainText(/\d ?km/)
})

test('plan check: a break up to today, with a plan that was left weeks ago', async ({ page }) => {
  await open(page)
  await panel(page).getByLabel('The day week 1 started').fill('2026-11-16')
  await choose(page, [file('last.tcx', makeTcx({ start: '2026-12-06T08:00:00Z' })), file('week1.tcx', makeTcx({ start: '2026-11-18T08:00:00Z' })), file('week2.tcx', makeTcx({ start: '2026-11-25T08:00:00Z' }))])
  await expect(panel(page).getByText(/^3 runs read\./)).toBeVisible()
  await before(page).fill('5')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await expect(rest(page).getByText(/week 4 should have begun on Monday,? 7 December/)).toBeVisible()
  await expect(rest(page).getByText('Start again with a short, easy run.')).toBeVisible()
  await expect(rest(page).getByText('The next two weeks')).toHaveCount(0)
  // A day that cannot be right for the chosen week gives no answer, and says so.
  await panel(page).getByLabel('The day week 1 started').fill('2026-12-21')
  await expect(rest(page).getByText(/So it cannot be behind you/)).toBeVisible()
  await expect(rest(page).locator('.rest-answer h3')).toHaveCount(0)
})

for (const size of [{ width: 360, height: 640 }, { width: 1280, height: 800 }]) {
  test(`plan check: what is answered while files are read stands, and stays where it was, ${size.width} px wide`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page)
    // Chromium and Firefox hold a page still when something above it grows. Safari may not, so here none does.
    await page.evaluate(() => [...document.styleSheets].find((sheet) => sheet.cssRules.length).insertRule('* { overflow-anchor: none !important }', 0))
    await panel(page).getByLabel('The day week 1 started').fill('2026-12-07')
    let go
    const held = new Promise((resolve) => { go = resolve })
    await page.route(/\/assets\/worker-[\w-]+\.js/, async (route) => {
      await held
      await route.continue()
    })
    await choose(page, FILES())
    await expect(panel(page).getByText('Reading 4 files…')).toBeVisible()
    await before(page).fill('12')
    await group(page, 3).getByLabel('Something else').check()
    await inWeek(page, 3).fill('9')
    await group(page, 1).getByLabel('No runs').check()
    const top = async () => Math.round((await group(page, 1).getByLabel('No runs').boundingBox()).y)
    const was = await top()
    go()
    await expect(panel(page).getByText(/^4 runs read\./)).toBeAttached()
    await expect(group(page, 1)).toContainText('Your files say 4.5 km')
    expect(Math.abs((await top()) - was)).toBeLessThan(3)
    await expect(group(page, 1).getByLabel('No runs')).toBeChecked()
    await expect(inWeek(page, 3)).toHaveValue('9')
    await expect(before(page)).toHaveValue('12')
    // No file has a run in week 2, and what was said of the others is no answer for it.
    for (const how of ['As in the plan', 'Something else', 'No runs']) await expect(group(page, 2).getByLabel(how)).not.toBeChecked()
  })
}

test('plan check: a kept plan in kilometres is turned into miles, and a new file takes nothing away', async ({ page }) => {
  await open(page, { plan: PLAN.replaceAll(' km', ''), unit: 'Kilometres' })
  await panel(page).getByLabel('The day week 1 started').fill('2026-12-07')
  await choose(page, FILES())
  // The answers from the files move the questions. A click on the way there would miss.
  await expect(inWeek(page, 3)).toHaveValue('11.05')
  await group(page, 2).getByLabel('No runs').check()
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await rest(page).getByRole('button', { name: 'Keep this plan in this browser' }).click()
  await page.reload()
  await expect(rest(page).getByText('Weeks 1 to 3 answered.')).toBeVisible()
  await panel(page).getByRole('button', { name: 'Fill in from run files' }).click()
  // With files in the page every answer is in sight again.
  await choose(page, [file('short.tcx', makeTcx({ start: '2026-12-24T08:00:00Z' }))])
  await expect(group(page, 3)).toContainText('From the files you chose before. These say 4.5 km')
  await expect(inWeek(page, 3)).toHaveValue('11.05')
  await page.getByRole('group', { name: 'Are the distances in kilometres or miles?' }).getByLabel('Miles').check()
  await expect(inWeek(page, 3)).toHaveValue('6.87')
  await expect(before(page)).toHaveValue('6.13')
})

test('plan check: a kept plan whose date is changed or emptied never answers for the old weeks', async ({ page }) => {
  const plan = (day) => [5, 6, 7, 8, 9].map((long, i) => `Week ${i + 1}, ${day + i * 7} Dec: Tue 4, Sun ${long + 5}`).slice(0, 4).join('\n')
  await open(page, { plan: plan(1), unit: 'Kilometres' })
  await expect(panel(page).getByLabel('The day week 1 started')).toHaveValue('2026-12-01')
  await before(page).fill('11')
  await choose(page, [file('one.tcx', makeTcx({ start: '2026-12-20T08:00:00Z' }))])
  await expect(panel(page).getByText(/^1 run read\./)).toBeAttached()
  for (const week of [1, 2]) await group(page, week).getByLabel('No runs').check()
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await expect(rest(page).locator('.rest-answer h3')).toBeVisible()
  await rest(page).getByRole('button', { name: 'Keep this plan in this browser' }).click()
  // Two months on, the plan has no year, and the day stays.
  await page.clock.setFixedTime('2027-03-01T10:00:00+01:00')
  await page.reload()
  // By that day it is over. A runner who is behind can still say so.
  await expect(rest(page).getByText('The plan is over, by the day week 1 started.')).toBeVisible()
  await rest(page).getByLabel('Which week starts next?').selectOption('4')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await expect(rest(page).getByText('Start again with a short, easy run.')).toBeVisible()
  await panel(page).getByLabel('The day week 1 started').fill('')
  await expect(rest(page).getByText('One more answer above: the day week 1 started.')).toBeVisible()
  await expect(rest(page).locator('.rest-answer h3')).toHaveCount(0)
  await panel(page).getByLabel('The day week 1 started').fill('2026-12-08')
  await expect(rest(page).getByText('We cleared the answers that were about the old ones.')).toBeVisible()
  await expect(inWeek(page, 3)).toHaveCount(0)
  await expect(before(page)).toHaveValue('')
  await panel(page).getByLabel('The day week 1 started').fill('2026-12-01')
  await expect(inWeek(page, 3)).toHaveValue('4.5')
  await page.getByRole('group', { name: 'Are the distances in kilometres or miles?' }).getByLabel('Miles').check()
  await expect(before(page)).toHaveValue('6.83')
})

test('plan check: the longest run is converted with the unit, unless it was typed before there was one', async ({ page }) => {
  await page.goto('/plan-check')
  const units = page.getByRole('group', { name: 'Are the distances in kilometres or miles?' })
  const longest = page.getByLabel('Your longest run in the past 30 days')
  await page.getByLabel('Your plan').fill(PLAN.replaceAll(' km', ''))
  await expect(page.getByText('One run, in the unit of your plan.')).toBeVisible()
  await longest.fill('10')
  await units.getByLabel('Miles').check()
  await expect(longest).toHaveValue('10')
  await units.getByLabel('Kilometres').check()
  await expect(longest).toHaveValue('10')
  await longest.fill('12')
  await units.getByLabel('Miles').check()
  await expect(longest).toHaveValue('7.45')
  await page.locator('summary', { hasText: 'See or change' }).click()
  await page.getByRole('button', { name: /^Change\s*Week 1, Sunday/ }).click()
  const line = page.getByLabel('Distance', { exact: true })
  await line.fill('8')
  await units.getByLabel('Kilometres').check()
  await expect(longest).toHaveValue('12')
  await expect(line).toHaveValue('12.87')
  await page.getByLabel('Which week starts next?').selectOption('2')
  await before(page).fill('9')
  await group(page, 1).getByLabel('As in the plan').check()
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await page.getByRole('button', { name: 'Keep this plan in this browser' }).click()
  await page.reload()
  await units.getByLabel('Miles').check()
  await page.getByLabel('Which week starts next?').selectOption('')
  await expect(longest).toHaveValue('7.45')
})

test('plan check: files with no run, runs of other days, and no connection', async ({ page, expected }) => {
  expected.console.push(/\/assets\/(read|worker)-/, /dynamically imported module|module script/)
  await open(page)
  const reader = (url) => /\/assets\/(read|worker)-[\w-]+\.js$/.test(url.pathname)
  await page.route(reader, (route) => route.abort())
  await choose(page, FILES())
  await expect(panel(page).getByRole('alert')).toContainText('We could not load the part of this site that reads run files.')
  await page.unroute(reader)
  // A browser may remember that a script could not be had, so the page is opened anew.
  await page.reload()
  await open(page)
  await choose(page, [file('export.zip', 'PK\u0003\u0004')])
  await expect(panel(page).getByText('We found no run in these files.')).toBeVisible()
  await expect(panel(page).getByText('This zip file could not be opened here.')).toBeVisible()
  await panel(page).getByLabel('The day week 1 started').fill('2026-12-07')
  await choose(page, [file('old.tcx', makeTcx({ start: '2025-12-13T08:00:00Z' }))])
  await expect(panel(page).getByText('None of them that could count is from the weeks below or the 30 days before week 1. Check the day week 1 started.')).toBeVisible()
})

test.describe('320 px wide', () => {
  test.use({ viewport: { width: 320, height: 640 } })
  test('plan check: run files fit a small phone', async ({ page }) => {
    await open(page)
    await panel(page).getByLabel('The day week 1 started').fill('2026-12-07')
    await choose(page, [...FILES(), file(`${'a_very_long_name_with_no_break'.repeat(4)}.fit`, 'nothing')])
    await expect(inWeek(page, 3)).toHaveValue('11.05')
    await expect(panel(page).locator('.files-skipped')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  })
})

test('plan check: a long run that the files have before two weeks off is not counted, though it was typed before the start', async ({ page }) => {
  await page.clock.setFixedTime('2027-01-15T10:00:00+01:00')
  await page.goto('/plan-check')
  await page.getByLabel('Your plan').fill('Week 1: Tue 5 km, Sat 12 km\nWeek 2: Tue 5 km, Sat 13 km\nWeek 3: Tue 5 km, Sun 20 km\nWeek 4: Tue 5 km, Sun 21 km\nWeek 5: Tue 5 km, Sun 22 km')
  await page.getByLabel('Your longest run in the past 30 days').fill('18')
  await page.getByLabel('15 to 21 days before').check()
  await page.getByRole('button', { name: 'Keep this plan in this browser' }).first().click()
  const keep = page.locator('div.keep')
  await keep.getByLabel(/start/).fill('2027-01-18')
  await keep.getByRole('button', { name: 'Use this day' }).click()

  await page.clock.setFixedTime('2027-02-01T10:00:00+01:00')
  await page.reload()
  const csv = ['Activity Date,Activity Type,Distance,Distance,Moving Time', ...[['Dec 28, 2026', 18], ['Jan 16, 2027', 12], ['Jan 19, 2027', 5], ['Jan 23, 2027', 12], ['Jan 26, 2027', 5], ['Jan 30, 2027', 13]]
    .map(([day, km]) => `"${day}, 8:00:00 AM",Run,${km}.00,${km * 1000},4000`)].join('\n')
  await panel(page).getByRole('button', { name: 'Fill in from run files' }).click()
  await choose(page, file('activities.csv', csv))
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await expect(before(page)).toHaveValue('18')
  await expect(rest(page)).toContainText(/A longer one, 18\.0\skm on Monday,? 28 December, was before two weeks with no run in your files, so we do not count it\./)
  await expect(rest(page)).not.toContainText('Your own answer counts')
  await expect(rest(page).locator('.rest-answer')).toContainText(/The longest run we count is 13\.0\skm, in week 2\./)
  await expect(rest(page)).toContainText(/Week 3, Sunday: 14\.3\skm, not 20\.0\skm/)
})
