import { readFile } from 'node:fs/promises'
import { expect, test } from './support/fixtures.js'

// The runs of a plan as a calendar file, as a visitor with no account makes it. Every plan here is invented.
test.use({ siteEnv: { STORE: 'sample' }, viewport: { width: 320, height: 640 } })

const PLAN = 'Week 1: Tue 5 km, Sun 12 km\nWeek 2: Tue 6 km, Thu 6 x 400 m, Sun 18 km\nWeek 3: Tue 5 km, Sun half marathon race'
const part = (page) => page.locator('.plan-calendar')
const button = (page) => part(page).getByRole('button', { name: 'Download these runs' })
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/** The longest run, and that it was in the week before the plan. */
async function ranLast(page, dist) {
  await page.getByLabel('Your longest run in the past 30 days').fill(dist)
  const when = page.getByRole('group', { name: 'How long before the plan was that run?' })
  if (await when.count()) await when.getByLabel('Up to 7 days before').check()
}
/** The runs for the calendar are one tap away, beside the other ways to take the plan along. */
const unfold = (page) => part(page).locator('> summary').click()

async function open(page, plan = PLAN) {
  await page.clock.setFixedTime('2027-01-02T10:00:00+01:00')
  await page.goto('/plan-check')
  await page.getByLabel('Your plan').fill(plan)
}

async function download(page) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(page).press('Enter')])
  return { name: file.suggestedFilename(), text: (await readFile(await file.path(), 'utf8')).replaceAll('\r\n ', '') }
}
const titles = (text) => [...text.matchAll(/^SUMMARY:(.*)\r$/gm)].map((one) => one[1])
const uids = (text) => [...text.matchAll(/^UID:(.*)\r$/gm)].map((one) => one[1])

test('plan calendar: a plan that says when it starts needs no day typed, and one that says it in two ways does', async ({ page }) => {
  await open(page, `Half marathon plan. Starts Mon 4 Jan\n${PLAN}`)
  await ranLast(page, '11')
  await unfold(page)
  await expect(part(page)).toContainText(/from\sTuesday,?\s5\sJanuary\s2027\sto\sSunday,?\s24\sJanuary\s2027\./)
  await expect(button(page)).toBeVisible()
  await page.getByLabel('Your plan').fill(`Half marathon plan. Start date: 4/1/2027\n${PLAN}`)
  await expect(part(page).getByLabel('The day week 1 starts')).toHaveValue('')
  await expect(button(page)).toHaveCount(0)
})

test('plan calendar: a plan with its start and the day of its race needs no day typed', async ({ page }) => {
  await open(page, `Hi Sam, here is your plan! Starts Mon 4 Jan. Any questions just shout.\n${PLAN.replace('Sun half', 'strength\nSun 24 Jan: half')}\nGood luck, Coach`)
  await ranLast(page, '11')
  await unfold(page)
  await expect(part(page)).toContainText(/from\sTuesday,?\s5\sJanuary\s2027\sto\sSunday,?\s24\sJanuary\s2027\./)
  await expect(page.getByText('Hi Sam, here is your plan!', { exact: true })).toHaveCount(0)
})

test('plan calendar: the plan with its changes or as written, made in the browser, and read back by the page', async ({ page }) => {
  await open(page)
  await expect(part(page)).toHaveCount(0)
  await ranLast(page, '11')
  await expect(button(page)).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'What next' })).toHaveCount(1)
  await unfold(page)
  // No dates in the plan: nothing is offered before the day is known, and a day that cannot be is said.
  await expect(button(page)).toHaveCount(0)
  await part(page).getByLabel('The day week 1 starts').fill('2037-01-04')
  await expect(part(page).getByRole('alert')).toHaveText('That is more than two years away. Check the year.')
  // A start further ahead than the answer about the longest run allows.
  await part(page).getByLabel('The day week 1 starts').fill('2027-01-18')
  await expect(part(page)).toContainText(/start\sis\s16\sdays\saway,\sand\syou\ssaid\sthat\syour\slongest\srun\swas\sup\sto\s7\sdays\sbefore\sit\./)
  await part(page).getByLabel('The day week 1 starts').fill('2027-01-04')
  await expect(part(page)).not.toContainText(/start\sis\s\d/)
  await expect(part(page)).toContainText(/6\sruns,\sone\sall-day\sevent\seach,\sfrom\sTuesday,?\s5\sJanuary\s2027\sto\sSunday,?\s24\sJanuary\s2027\./)
  await expect(part(page)).toContainText('with the changes above: 1 is shorter than your plan says.')
  await expect(part(page)).toContainText('Not in the file: 1 part of your plan')
  await expect(part(page).getByText('Week 2, Thursday: Repeats with no total distance.')).toBeVisible()
  await expect(part(page)).toContainText('If your calendar is shared, others can see it.')
  await expect(part(page)).toContainText('Google, Apple and Outlook do not say which.')
  expect(await wide(page)).toBe(0)

  const asked = []
  page.on('request', (request) => { if (!request.url().startsWith('blob:')) asked.push(request.url()) })
  const changed = await download(page)
  await expect(part(page).getByRole('status')).toHaveText('File made. Import it into your calendar.')
  await expect(button(page)).toBeFocused()
  expect(changed.name).toBe('plan-runs-with-changes.ics')
  expect(titles(changed.text)).toEqual(['Run 5 km', 'Run 12 km', 'Run 6 km', 'Run 13.2 km', 'Run 5 km', 'Race 21.1 km'])
  expect(changed.text).toContain('\r\nDTSTART;VALUE=DATE:20270105\r\nDTEND;VALUE=DATE:20270106\r\n')

  await part(page).getByLabel('As written').check()
  await expect(part(page)).toContainText('These are the runs of your plan as written. 2 of them go past the guide')
  await expect(part(page).getByRole('status')).toHaveText('')
  const written = await download(page)
  expect(written.name).toBe('plan-runs-as-written.ics')
  expect(titles(written.text)[3]).toBe('Run 18 km')
  expect(uids(written.text)).toEqual(uids(changed.text))
  expect(asked).toEqual([])
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])

  // The page opens its own file, and a plan with dates is not asked for a day.
  await page.getByLabel('Plan file').setInputFiles({ name: changed.name, mimeType: 'text/calendar', buffer: Buffer.from(changed.text) })
  await expect(page.getByText('6 events read from the calendar file.')).toBeVisible()
  await expect(page.locator('.plan-result').getByRole('heading', { name: '6 runs read' })).toBeVisible()
  // Another plan: how long before it that run was is asked again.
  await ranLast(page, '11')
  await unfold(page)
  await expect(part(page).getByLabel(/The day week/)).toHaveCount(0)
  await expect(part(page)).toContainText(/6\sruns,\sone\sall-day\sevent\seach,\sfrom\sTuesday,?\s5\sJanuary\s2027/)
  expect(uids((await download(page)).text)).not.toEqual(uids(changed.text))
})

test('plan calendar: under way there is one place for the runs and the reminder, and none when something hurts', async ({ page }) => {
  await open(page, 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: Tue 5 km, Sun 12 km\nWeek 4: Tue 5 km, Sun 13 km')
  const rest = page.locator('.plan-rest')
  await rest.getByLabel('Which week starts next?').selectOption('2')
  await rest.getByLabel('Your longest run in the 30 days before week 1').fill('10')
  await rest.getByRole('group', { name: 'How did week 1 go?' }).getByLabel('As in the plan').check()
  await expect(part(page)).toHaveCount(0)
  await rest.getByLabel('Well, and nothing hurts').check()
  await rest.getByRole('button', { name: 'Keep this plan in this browser' }).click()
  await expect(rest.locator('.plan-take').getByRole('heading')).toHaveText(['Take the plan with you', 'A reminder each week'])
  await unfold(page)
  await part(page).getByLabel('The day week 2 starts').fill('2027-01-04')
  await expect(part(page)).toContainText(/6\sruns,\sone\sall-day\sevent\seach,\sfrom\sTuesday,?\s5\sJanuary\s2027\sto\sSunday,?\s24\sJanuary\s2027\.\sThese\sare\sthe\sruns\sof\syour\splan\sas\swritten\./)
  const first = await download(page)
  expect(await wide(page)).toBe(0)

  // Kept with the plan, and so is the day: after a reload the runs have the same names.
  await page.reload()
  await rest.getByLabel('Well, and nothing hurts').check()
  await unfold(page)
  await expect(part(page).getByLabel('The day week 2 starts')).toHaveValue('2027-01-04')
  await expect(page.locator('.keep').getByRole('button', { name: 'Download the reminder' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Download the reminder' })).toHaveCount(1)
  expect(uids((await download(page)).text)).toEqual(uids(first.text))

  // The week of coming back from an illness is short and easy: the reminder stays, and there is no file with distances.
  await rest.getByLabel('Well again, after being ill or hurt').check()
  await expect(rest.getByRole('button', { name: 'Download the reminder' })).toBeVisible()
  await expect(button(page)).toHaveCount(0)
  await rest.getByLabel('Still ill, or something hurts').check()
  await expect(part(page)).toHaveCount(0)
  await expect(button(page)).toHaveCount(0)
})

test('plan calendar: a hard session after a week off is named and not in the file, and after a break there is no file', async ({ page }) => {
  await open(page, 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: Tue 5 km, Thu 6 km tempo, Sun 10 km\nWeek 4: Tue 5 km')
  const rest = page.locator('.plan-rest')
  await rest.getByLabel('Which week starts next?').selectOption('3')
  await rest.getByLabel('Your longest run in the 30 days before week 1').fill('10')
  await rest.getByRole('group', { name: 'How did week 1 go?' }).getByLabel('As in the plan').check()
  await rest.getByRole('group', { name: 'How did week 2 go?' }).getByLabel('No runs').check()
  await rest.getByLabel('Well, and nothing hurts').check()
  await unfold(page)
  await part(page).getByLabel('The day week 3 starts').fill('2027-01-04')
  await expect(part(page).getByText('Week 3, Thursday: A hard session, after a week with no run. Leave it for later.')).toBeVisible()
  expect(titles((await download(page)).text)).toEqual(['Run 5 km', 'Run 10 km', 'Run 5 km'])

  await rest.getByRole('group', { name: 'How did week 1 go?' }).getByLabel('No runs').check()
  await expect(button(page)).toHaveCount(0)
  await page.getByLabel('Which week starts next?').selectOption('')
  await expect(button(page)).toHaveCount(0)
  await ranLast(page, '11')
  await expect(part(page)).toHaveCount(1)
  await page.getByLabel('I have not run in the past 30 days').check()
  await expect(part(page)).toHaveCount(0)
})

test('plan calendar: the invented example is not offered for a calendar', async ({ page }) => {
  await open(page, '')
  await page.getByRole('button', { name: 'Try an example plan' }).click()
  await expect(page.locator('.plan-result h2.voice')).toContainText('Look at this run first')
  await expect(part(page)).toHaveCount(0)
})

test('plan calendar: a week away is in the file only once the new plan is in the box', async ({ page }) => {
  await open(page, 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: Tue 5 km, Sun 12 km\nWeek 4: Tue 8 km tempo, Wed 5 km, Sun 13 km')
  const rest = page.locator('.plan-rest')
  await rest.getByLabel('Which week starts next?').selectOption('2')
  await rest.getByLabel('Your longest run in the 30 days before week 1').fill('10')
  await rest.getByRole('group', { name: 'How did week 1 go?' }).getByLabel('As in the plan').check()
  await rest.getByLabel('Well, and nothing hurts').check()
  await unfold(page)
  await part(page).getByLabel('The day week 2 starts').fill('2027-01-04')

  const ahead = rest.locator('.drawer', { hasText: 'Away for a while, or a new race day?' })
  await ahead.locator('> summary').click()
  await ahead.getByLabel('I will be away and not run').check()
  await ahead.getByLabel('First week away').selectOption('3')
  await ahead.getByLabel('1 week', { exact: true }).check()
  await expect(part(page)).toContainText(/7\sruns,\sone\sall-day\sevent\seach/)
  await expect(part(page)).toContainText('Weeks away or a new race day are in this file only once the new plan is in the box above.')

  await ahead.getByRole('button', { name: 'Use this plan' }).click()
  await expect(part(page)).toContainText(/4\sruns,\sone\sall-day\sevent\seach/)
  await expect(part(page)).toContainText('From the line: Week 4: Tue hard session for later')
  const { text } = await download(page)
  expect([...text.matchAll(/DTSTART;VALUE=DATE:(\d+)/g)].map((one) => one[1])).toEqual(['20270105', '20270110', '20270120', '20270124'])
  expect(await wide(page)).toBe(0)
})
