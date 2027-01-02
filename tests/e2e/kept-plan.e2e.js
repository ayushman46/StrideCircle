import { expect, test } from './support/fixtures.js'
import { makeTcx } from '../providers/helpers.js'
import { heading } from './support/steps.js'

// The card of a kept plan at the top of the front page. Every plan and runner is invented.
const WEEKS = [10, 11, 12, 13, 14, 15, 16, 17, 12, 21]
const PLAN = WEEKS.map((km, i) => `Week ${i + 1}: Tue 5 km, Sun ${km} km`).join('\n')
const MONDAY = '2026-11-30'
const at = (days, time = '10:00') => `${new Date(Date.parse(MONDAY) + days * 86_400_000).toISOString().slice(0, 10)}T${time}:00+01:00`
const done = (weeks) => Object.fromEntries(Array.from({ length: weeks }, (_, i) => [i + 1, { how: 'done', typed: '', unit: 'km' }]))
// What the page said of each week before it was run: the plan stood.
const said = Object.fromEntries(WEEKS.map((dist, i) => [i + 1, { dist, unit: 'km', on: '2026-11-30', next: false }]))
const kept = (more) => JSON.stringify({ v: 1, text: PLAN, longest: '10', longestUnit: 'km', start: '10', startBy: 'own', startUnit: 'km', started: MONDAY, edits: {}, from: 5, past: done(4), told: said, ...more })

const card = (page) => page.locator('.kept-plan')
const week = (page, number) => card(page).getByRole('group', { name: `How did week ${number} go?` })
const feeling = (page) => card(page).getByRole('group', { name: 'How are you now?' })
const answer = (page) => card(page).locator('.kept-answer')
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('stride-plan')))

/** The front page on that day, with this plan in the browser. */
async function open(page, days, more = {}) {
  await page.clock.setFixedTime(at(days))
  await page.goto('/privacy')
  await page.evaluate((plan) => localStorage.setItem('stride-plan', plan), kept(more))
  await page.goto('/')
}

test.describe('kept plan', () => {
  // React for development: it reports every difference from the HTML, and the fixture fails for it.
  test.use({ siteEnv: { STORE: 'sample' }, reactDev: true })

  test('week after week: kept on Plan check, two taps, a reload, and the next week', async ({ page }) => {
    const sent = []
    page.on('request', (request) => sent.push(`${request.url()} ${request.postData() ?? ''}`))
    await page.clock.setFixedTime(at(28))
    await page.goto('/plan-check')
    const rest = page.locator('.plan-rest')
    await page.getByLabel('Your plan', { exact: true }).fill(PLAN)
    await rest.getByLabel('Which week starts next?').selectOption('5')
    await rest.getByLabel('Your longest run in the 30 days before week 1').fill('10')
    for (const number of [1, 2, 3, 4]) await rest.getByRole('group', { name: `How did week ${number} go?` }).getByLabel('As in the plan').check()
    await rest.getByLabel('Well, and nothing hurts').check()
    await rest.getByRole('button', { name: 'Keep this plan in this browser' }).click()

    // The same day: nothing is asked about a week that has only begun.
    await page.goto('/')
    await expect(card(page).getByRole('heading', { name: 'Week 5 of 10' })).toBeVisible()
    await expect(card(page)).toContainText('Planned longest run: 14.0 km.')
    await expect(card(page).getByRole('group')).toHaveCount(1)
    await expect(feeling(page)).toBeVisible()

    // A week later. Nobody said on which day the plan started, so the card offers a way out.
    await page.clock.setFixedTime(at(35))
    await page.goto('/')
    await expect(card(page).getByRole('heading', { name: 'Week 6 of 10' })).toBeVisible()
    await expect(card(page)).toContainText('Planned longest run: 15.0 km.')
    await expect(card(page).getByRole('button', { name: 'Week 5 is not over yet' })).toBeVisible()
    await expect(feeling(page)).toHaveCount(0)
    await week(page, 5).getByLabel('As in the plan').check()
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await expect(answer(page)).toContainText('Week 6 stays as planned.')
    expect(await stored(page)).toMatchObject({ from: 6, past: { 5: { how: 'done' } } })
    expect(JSON.stringify(await stored(page))).not.toMatch(/fine|feeling/)

    // The answer about the week is kept, and how the runner is now is asked again.
    await page.reload()
    await expect(card(page).getByRole('heading', { name: 'Week 6 of 10' })).toBeVisible()
    await expect(week(page, 5)).toHaveCount(0)
    await expect(feeling(page).getByRole('radio', { checked: true })).toHaveCount(0)
    await expect(answer(page)).toBeEmpty()

    await page.clock.setFixedTime(at(42))
    await page.reload()
    await expect(card(page).getByRole('heading', { name: 'Week 7 of 10' })).toBeVisible()
    await week(page, 6).getByLabel('No runs').check()
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await expect(answer(page)).toContainText('Week 7, Sunday: 15.4 km, not 16.0 km.')
    // What to do this week is in sight. How we count is one line.
    await expect(answer(page)).toContainText('You had a week with no run. Begin with a short, easy run')
    await expect(card(page).getByText('The guide for a run is the longest run of the 30 days before it')).toBeHidden()
    await card(page).locator('summary').click()
    await expect(card(page).getByText('The guide for a run is the longest run of the 30 days before it')).toBeVisible()
    // The made-up distance further down would read as the runner's own.
    await expect(heading(page)).toContainText('Your plan says how far.')
    await expect(page.getByText('A made-up runner’s numbers, not from your plan.')).toBeVisible()

    // Plan check says the same, and the change can be used from here.
    const said = (await answer(page).getByRole('heading').innerText()).replace(/\s+/g, ' ').replace(/\.$/, '')
    await card(page).getByRole('link', { name: 'Open the whole plan' }).click()
    await expect(rest.getByLabel('Which week starts next?')).toHaveValue('7')
    await rest.getByLabel('Well, and nothing hurts').check()
    await expect(rest).toContainText(said)
    await page.goto('/')
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await card(page).getByRole('button', { name: 'Use these changes in my plan' }).click()
    await expect(answer(page)).toBeFocused()
    await expect(answer(page)).toContainText('Week 7 stays as planned.')
    await expect(card(page)).toContainText('Planned longest run: 15.4 km.')
    expect((await stored(page)).text).toContain('Week 7: Tue 5 km, Sun 15.4 km')
    expect(sent.join()).not.toMatch(/Sun 1\d|15\.4/)
  })

  test('the week is not over yet, and a week that was finished early', async ({ page }) => {
    await open(page, 35, { started: null })
    await card(page).getByRole('button', { name: 'Week 5 is not over yet' }).click()
    await expect(card(page).getByRole('heading', { name: 'Week 5 of 10' })).toBeFocused()
    expect((await stored(page)).from).toBe(5)
    // Said once a day is enough.
    await page.reload()
    await expect(card(page).getByRole('heading', { name: 'Week 5 of 10' })).toBeVisible()
    await expect(card(page).getByRole('button', { name: /not over yet/ })).toHaveCount(0)
    await page.clock.setFixedTime(at(36))
    await page.reload()
    await expect(card(page).getByRole('heading', { name: 'Week 6 of 10' })).toBeVisible()
    await card(page).getByRole('button', { name: 'Week 5 is not over yet' }).click()
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await card(page).getByRole('button', { name: 'I have finished week 5' }).click()
    await expect(card(page).getByRole('heading', { name: 'Week 6 of 10' })).toBeFocused()
    await expect(week(page, 5)).toBeVisible()
    await expect(answer(page)).toBeEmpty()
  })

  test('several weeks away: each is asked in turn, and none is filled in', async ({ page }) => {
    await open(page, 49)
    await expect(card(page).getByRole('heading', { name: 'Week 8 of 10' })).toBeVisible()
    await expect(week(page, 5)).toBeVisible()
    await expect(week(page, 6)).toHaveCount(0)
    await week(page, 5).getByLabel('As in the plan').check()
    await week(page, 6).getByLabel('Something else').check()
    await expect(week(page, 7)).toHaveCount(0)
    await card(page).getByLabel('Your longest run in week 6').fill('x')
    await expect(card(page).getByRole('alert')).toContainText('Enter a distance')
    await card(page).getByLabel('Your longest run in week 6').fill('9')
    await expect(feeling(page)).toHaveCount(0)
    expect((await stored(page)).past[7]).toBeUndefined()
    // A question left open is asked next time.
    await page.reload()
    await expect(week(page, 7)).toBeVisible()
    await expect(week(page, 6)).toHaveCount(0)
    await week(page, 7).getByLabel('No runs').check()
    // The 9 km can have been on any day of week 6.
    await expect(feeling(page)).toHaveCount(0)
    await card(page).getByLabel('When was your last run?').fill('2027-01-10')
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await expect(answer(page)).toContainText('Week 8, Sunday:')
  })

  test('two weeks ill, then a short, easy week: “As in the plan” is not offered for it, and the planned distance is not counted', async ({ page }) => {
    await open(page, 35, { from: 4, past: done(3) })
    await week(page, 4).getByLabel('No runs').check()
    await week(page, 5).getByLabel('No runs').check()
    await feeling(page).getByLabel('Well again, after being ill or hurt').check()
    await expect(answer(page)).toContainText('Start again with a short, easy run.')
    await page.clock.setFixedTime(at(42))
    await page.reload()
    const six = card(page).getByRole('group', { name: 'What was your longest run in week 6?' })
    await expect(six).toBeVisible()
    await expect(six.getByRole('radio')).toHaveCount(2)
    await expect(card(page).getByLabel('As in the plan')).toHaveCount(0)
    await six.getByLabel('I ran').check()
    await card(page).getByLabel('Your longest run in week 6').fill('5')
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await expect(answer(page)).toContainText('The longest run we count is 5.0 km, in week 6.')
    await expect(answer(page)).toContainText('Week 7, Sunday: 5.5 km, not 16.0 km.')

    // Plan check, a week on: the shorter distance that was given is the one it names.
    await page.clock.setFixedTime(at(49))
    await page.goto('/plan-check')
    const rest = page.locator('.plan-rest')
    await rest.getByLabel('Which week starts next?').selectOption('8')
    const seven = rest.getByRole('group', { name: 'How did week 7 go?' })
    await expect(seven.getByRole('radio')).toHaveCount(4)
    // The runner kept to the plan, and may say so.
    await seven.getByLabel('16.0 km, as in the plan').check()
    await rest.getByLabel('Well, and nothing hurts').check()
    await expect(rest).toContainText('The longest run we count is 16.0 km, in week 7.')
    await seven.getByLabel('5.5 km, as we said').check()
    await rest.getByLabel('Well again, after being ill or hurt').check()
    await expect(rest).toContainText('You can ask that here after your first week back.')
    await rest.getByLabel('Well, and nothing hurts').check()
    await expect(rest).toContainText('The longest run we count is 5.5 km, in week 7.')
    await expect(rest).not.toContainText('after your first week back')
  })

  test('a plan kept before it began: a week later the longest run and its age are there', async ({ page }) => {
    await page.clock.setFixedTime(at(-2))
    await page.goto('/plan-check')
    await page.getByLabel('Your plan', { exact: true }).fill([10, 14, 11, 12].map((km, i) => `Week ${i + 1}: Sun ${km} km`).join('\n'))
    await page.getByLabel('Your longest run in the past 30 days').fill('10')
    const age = page.getByLabel('Up to 7 days before')
    if (await age.count()) await age.check()
    await page.getByRole('button', { name: 'Keep this plan in this browser' }).click()
    await page.clock.setFixedTime(at(7))
    await page.goto('/')
    await card(page).getByRole('button', { name: 'I have finished week 1' }).click()
    await expect(card(page).getByLabel('Your longest run in the 30 days before week 1')).toHaveValue('10')
    await expect(card(page)).toContainText('You told us this on 28 November.')
    await expect(week(page, 1)).toBeVisible()
  })

  const dayField = (place) => place.getByLabel('When does week 1 start?')
  const keepBefore = async (page, plan = PLAN) => {
    await page.clock.setFixedTime('2027-01-02T10:00:00+01:00')
    await page.goto('/plan-check')
    await page.getByLabel('Your plan', { exact: true }).fill(plan)
    await page.getByLabel('Your longest run in the past 30 days').fill('10')
    const age = page.getByLabel('Up to 7 days before')
    if (await age.count()) await age.check()
    await page.getByRole('button', { name: 'Keep this plan in this browser' }).click()
  }

  test('kept before week 1: the day is asked for once, and the card goes by it after 1, 2 and 6 weeks', async ({ page }) => {
    await keepBefore(page)
    const keep = page.locator('div.keep')
    await expect(keep).toBeFocused()
    await keep.getByRole('button', { name: 'Use this day' }).click()
    await expect(keep.getByRole('alert')).toHaveText('Choose the day, with its year.')
    await dayField(keep).fill('2027-01-11')
    await keep.getByRole('button', { name: 'Use this day' }).click()
    await expect(keep).toContainText(/Week 1 starts on Monday,? 11 January 2027\./)
    await expect(dayField(keep)).toHaveCount(0)
    expect((await stored(page)).started).toBe('2027-01-11')

    // The reminder is there at the moment of keeping, and its link goes to the front page.
    await keep.locator('summary', { hasText: 'Put a weekly reminder in your calendar' }).click()
    await expect(keep).toContainText(/9 reminders, one a week at 19:00, from Sunday,? 17 January to Sunday,? 14 March\./)
    const [download] = await Promise.all([page.waitForEvent('download'), keep.getByRole('button', { name: 'Download the reminder' }).click()])
    const chunks = []
    for await (const chunk of await download.createReadStream()) chunks.push(chunk)
    const file = Buffer.concat(chunks).toString()
    expect(file).toContain(`URL:${new URL('/', page.url()).href}\r\n`)
    expect(file).not.toMatch(/\d ?km/)

    // The calendar of the runs knows the same day, and a change there is a change everywhere.
    await page.locator('summary', { hasText: 'Put these runs in your calendar' }).click()
    await expect(page.getByLabel('The day week 1 starts', { exact: true })).toHaveValue('2027-01-11')
    await page.getByLabel('The day week 1 starts', { exact: true }).fill('2027-01-12')
    await expect(keep).toContainText(/Week 1 starts on Tuesday,? 12 January 2027\./)
    await page.getByLabel('The day week 1 starts', { exact: true }).fill('2027-01-11')

    await page.clock.setFixedTime('2027-01-09T10:00:00+01:00')
    await page.goto('/')
    await expect(card(page)).toContainText(/Your plan starts on Monday,? 11 January\./)
    await expect(card(page).getByRole('button', { name: 'I have finished week 1' })).toHaveCount(0)
    await page.clock.setFixedTime('2027-01-16T10:00:00+01:00')
    await page.reload()
    await expect(card(page)).toContainText(/Week 1 started on Monday,? 11 January\./)
    await page.clock.setFixedTime('2027-01-18T10:00:00+01:00')
    await page.reload()
    await expect(card(page).getByRole('heading', { name: 'Week 2 of 10' })).toBeVisible()
    await expect(week(page, 1)).toBeVisible()
    await expect(card(page).getByLabel('Your longest run in the 30 days before week 1')).toHaveValue('10')
    await card(page).getByRole('button', { name: 'Week 1 is not over yet' }).click()
    await expect(card(page).getByRole('heading', { name: 'Your plan: 10 weeks' })).toBeFocused()

    await page.clock.setFixedTime('2027-02-13T10:00:00+01:00')
    await page.reload()
    await expect(card(page).getByRole('heading', { name: 'Week 5 of 10' })).toBeVisible()
    await expect(card(page).getByRole('button', { name: /not over yet/ })).toHaveCount(0)
    await week(page, 1).getByLabel('As in the plan').check()
    await expect(week(page, 2)).toBeVisible()

    // Plan check opens on the same week, whatever was chosen last.
    await page.goto('/plan-check')
    const rest = page.locator('.plan-rest')
    await expect(rest.getByLabel('Which week starts next?')).toHaveValue('5')
    await expect(rest.getByRole('group', { name: /How did week \d go/ })).toHaveCount(3)
  })

  test('kept before week 1 with its start day in words: it is not asked for, and can be changed', async ({ page }) => {
    await keepBefore(page, `Starts Mon 11 Jan\n${PLAN}`)
    const keep = page.locator('div.keep')
    await expect(keep).toContainText(/Week 1 starts on Monday,? 11 January 2027, by your plan\./)
    await expect(dayField(keep)).toHaveCount(0)
    await expect(keep.getByText('Put a weekly reminder in your calendar')).toBeVisible()
    await page.clock.setFixedTime('2027-01-09T10:00:00+01:00')
    await page.goto('/')
    await expect(card(page)).toContainText(/By its dates, your plan starts on Monday,? 11 January\./)
    await card(page).getByRole('button', { name: 'Change the start day' }).click()
    await expect(dayField(card(page))).toHaveValue('2027-01-11')
    await dayField(card(page)).fill('2027-01-18')
    await card(page).getByRole('button', { name: 'Use this day' }).click()
    await expect(card(page)).toContainText(/Your plan starts on Monday,? 18 January\./)
    await page.goto('/plan-check')
    await expect(keep).toContainText(/Week 1 starts on Monday,? 18 January 2027\./)
  })

  test('kept before week 1 with no day: the card says so after 1, 2 and 6 weeks, and takes the day', async ({ page }) => {
    await keepBefore(page)
    await page.getByRole('button', { name: 'I do not know yet' }).click()
    await expect(page.locator('div.keep')).toContainText('We do not know when week 1 starts, so we cannot tell which week it is.')
    await expect(page.getByText('Put a weekly reminder in your calendar')).toHaveCount(0)
    for (const later of ['01-09', '01-16', '02-13']) {
      await page.clock.setFixedTime(`2027-${later}T10:00:00+01:00`)
      await page.goto('/')
      await expect(card(page)).toContainText('We do not know when your plan starts, so we cannot tell which week it is.')
      await expect(card(page).getByRole('button', { name: 'Give the day' })).toBeVisible()
    }
    await card(page).getByRole('button', { name: 'Give the day' }).click()
    await expect(dayField(card(page))).toBeFocused()
    await dayField(card(page)).fill('2027-01-11')
    await card(page).getByRole('button', { name: 'Use this day' }).press('Enter')
    await expect(card(page).getByRole('heading', { name: 'Week 5 of 10' })).toBeFocused()
    await expect(week(page, 1)).toBeVisible()
    expect((await stored(page)).started).toBe('2027-01-11')
  })

  test('no start day: it is asked for where the answer hangs on it, on the card and on Plan check', async ({ page }) => {
    const text = 'Week 1: Sun 18 km\nWeek 2: Sun 8 km\nWeek 3: Sun 8 km\nWeek 4: Sun 8 km\nWeek 5: Sun 8 km\nWeek 6: Mon 18 km, Sun 10 km'
    // Begun on a Sunday: the 18 km are more than 30 days old on the Monday of week 6.
    const plan = { text, longest: '17', start: '17', startWhen: '7', when: '7', started: null, from: 6, past: done(5), told: {}, since: at(34).slice(0, 10) }
    await open(page, 34, plan)
    await feeling(page).getByRole('radio', { name: 'Well, and nothing hurts' }).check()
    await expect(card(page)).toContainText('We need the day week 1 started. Without it we cannot tell how long ago your runs were.')
    await expect(answer(page)).toBeEmpty()
    await expect(feeling(page).getByRole('radio', { name: 'Well, and nothing hurts' })).toBeChecked()

    await page.goto('/plan-check')
    const rest = page.locator('.plan-rest')
    await rest.getByRole('radio', { name: 'Well, and nothing hurts' }).check()
    await expect(rest).toContainText('One more answer: the day week 1 started.')
    await rest.getByLabel('When did week 1 start?').fill('2026-11-29')
    await rest.getByRole('button', { name: 'Use this day' }).click()
    await expect(rest).toContainText('Week 6, Monday: 11.0 km, not 18.0 km')
    await expect(rest.locator('.rest-answer')).toBeFocused()

    await open(page, 34, plan)
    await feeling(page).getByRole('radio', { name: 'Well, and nothing hurts' }).check()
    await card(page).getByRole('button', { name: 'Give the day' }).click()
    await card(page).getByLabel('When did week 1 start?').fill('2026-11-29')
    await card(page).getByRole('button', { name: 'Use this day' }).click()
    await feeling(page).getByRole('radio', { name: 'Well, and nothing hurts' }).check()
    await expect(answer(page)).toContainText('Week 6, Monday: 11.0 km, not 18.0 km')
  })

  test('the last run before the plan is asked for once, where two weeks with no run are possible after the longest', async ({ page }) => {
    const text = 'Week 1: Tue 5 km, Sun 16 km\nWeek 2: Tue 5 km, Sat 18 km\nWeek 3: Sun 19 km'
    await open(page, 7, { text, longest: '18', start: '18', startWhen: '14', when: '14', from: 2, past: { 1: { how: 'other', typed: '3', unit: 'km' } }, told: {} })
    const last = card(page).getByRole('group', { name: 'Before week 1 began, how many days had you not run?' })
    await expect(last.getByRole('radio')).toHaveCount(2)
    await last.getByRole('radio', { name: '8 to 14 days' }).check()
    await feeling(page).getByRole('radio', { name: 'Well, and nothing hurts' }).check()
    await expect(answer(page)).toContainText('Week 2, Saturday: 3.3 km, not 18.0 km')
    await expect(answer(page)).toContainText('You may have had two weeks with no run, so we do not count the runs before them.')
    await page.reload()
    await feeling(page).getByRole('radio', { name: 'Well, and nothing hurts' }).check()
    await expect(last).toHaveCount(0)
    await expect(answer(page)).toContainText('Week 2, Saturday: 3.3 km, not 18.0 km')
    await page.goto('/plan-check')
    await page.locator('.plan-rest').getByRole('radio', { name: 'Well, and nothing hurts' }).check()
    await expect(page.locator('.plan-rest')).toContainText('Week 2, Saturday: 3.3 km, not 18.0 km')
  })

  test('run files and the chosen week: Plan check opens on the week that is next, and gives no answer while they disagree', async ({ page }) => {
    await open(page, 45, { from: 3, past: done(2) })
    await page.goto('/plan-check')
    const rest = page.locator('.plan-rest')
    const choose = rest.getByLabel('Which week starts next?')
    await expect(choose).toHaveValue('7')
    await expect(rest).toContainText('Week 7 is next, by the day week 1 started. Last time it was week 3, and we ask how the weeks since went.')
    await rest.getByRole('button', { name: 'Fill in from run files' }).click()
    const files = [15, 22, 29, 36, 43].map((days) => ({ name: `run-${days}.tcx`, mimeType: 'application/xml', buffer: Buffer.from(makeTcx({ start: `${at(days).slice(0, 10)}T08:00:00Z` })) }))
    await rest.getByLabel('Run files').setInputFiles(files)
    await expect(rest.getByLabel('Your longest run in week 6')).not.toHaveValue('')
    await expect(rest).toContainText('1 run is from week 7, which is not over yet.')
    await rest.getByLabel('Well, and nothing hurts').check()
    await expect(rest.locator('.rest-answer h3')).toBeVisible()
    await expect(rest).not.toContainText('Start again with a short, easy run.')

    await choose.selectOption('3')
    await rest.getByLabel('Well, and nothing hurts').check()
    await expect(rest).toContainText('Your files have runs from weeks 3 to 6, and you chose week 3 as the next one. So we give no answer yet.')
    await expect(rest.locator('.rest-answer h3')).toHaveCount(0)
    await expect(rest).not.toContainText('no run for')
    await rest.getByRole('button', { name: 'Week 7 is next' }).click()
    await expect(choose).toHaveValue('7')
    await expect(choose).toBeFocused()
  })

  test('the next plan: nothing is deleted until it is kept', async ({ page }) => {
    const before = { from: 10, past: done(9) }
    await open(page, 70, before)
    await week(page, 10).getByLabel('As in the plan').check()
    await card(page).getByRole('button', { name: 'Check your next plan' }).click()
    await expect(page.getByLabel('Your plan', { exact: true })).toHaveValue('')
    await expect(page.getByLabel('Your longest run in the past 30 days')).toHaveValue('21')
    expect((await stored(page)).text).toBe(PLAN)
    await page.goBack()
    await expect(card(page).getByRole('heading', { name: 'Your plan is over' })).toBeVisible()

    // The one that is over can still be opened, and the page does not speak of weeks ahead.
    await card(page).getByRole('link', { name: 'Open this plan' }).click()
    await expect(page.getByLabel('Your plan', { exact: true })).toHaveValue(PLAN)
    await expect(page.locator('.plan-rest')).toContainText('There are no weeks left to check.')
    await expect(page.getByRole('heading', { name: 'The weeks ahead of you' })).toHaveCount(0)
    await expect(page.locator('.plan-rest')).not.toContainText('Still missing')
    await page.goBack()

    await card(page).getByRole('button', { name: 'Check your next plan' }).click()
    await page.getByLabel('Your plan', { exact: true }).fill('Week 1: Sun 20 km\nWeek 2: Sun 21 km')
    expect((await stored(page)).text).toBe(PLAN)
    const age = page.getByLabel('Up to 7 days before')
    if (await age.count()) await age.check()
    await expect(page.getByText('It takes the place of the plan this browser keeps now.')).toBeVisible()
    await page.getByRole('button', { name: 'Keep this plan in this browser' }).click()
    expect(await stored(page)).toMatchObject({ text: 'Week 1: Sun 20 km\nWeek 2: Sun 21 km', from: null })
  })

  test('changes of later weeks are named before they are made, said afterwards, and can be undone', async ({ page }) => {
    const text = PLAN.replace('Sun 17 km', 'Sun 22 km')
    await open(page, 35, { text })
    await week(page, 5).getByLabel('As in the plan').check()
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await expect(answer(page)).toContainText('Week 6 stays as planned.')
    await expect(answer(page)).toContainText(/Week 8, Sunday: 17\.6\skm, not 22\.0\skm/)
    await card(page).getByRole('button', { name: 'Use these changes in my plan' }).click()
    await expect(card(page).locator('.kept-undo')).toContainText('Done.')
    expect((await stored(page)).text).not.toContain('Sun 22 km')
    await card(page).getByRole('button', { name: 'Undo' }).click()
    expect((await stored(page)).text).toBe(text)
    await expect(card(page).getByRole('button', { name: 'Use these changes in my plan' })).toBeVisible()

    await page.goto('/plan-check')
    const rest = page.locator('.plan-rest')
    await rest.getByLabel('Well, and nothing hurts').check()
    await rest.getByRole('button', { name: 'Use these changes in my plan' }).click()
    await expect(rest).toContainText('Done.')
    await expect(page.getByLabel('Your plan', { exact: true })).not.toHaveValue(text)
    await rest.getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByLabel('Your plan', { exact: true })).toHaveValue(text)
  })

  test('a wrong start day can be put right after weeks were answered, and a week finished by mistake is undone', async ({ page }) => {
    await open(page, 2, { from: null, past: {} })
    await card(page).getByRole('button', { name: 'I have finished week 1' }).click()
    await expect(card(page).getByRole('heading', { name: 'Week 2 of 10' })).toBeVisible()
    await card(page).getByRole('button', { name: 'Undo' }).click()
    await expect(card(page).getByRole('heading', { name: 'Your plan: 10 weeks' })).toBeFocused()
    expect((await stored(page)).from).toBeNull()

    await open(page, 14, { from: 2, past: done(1) })
    await week(page, 2).getByLabel('As in the plan').check()
    await card(page).getByRole('button', { name: 'Change the start day' }).click()
    const day = card(page).getByLabel('When did week 1 start?')
    await day.fill(at(7).slice(0, 10))
    await card(page).getByRole('button', { name: 'Use this day' }).click()
    await expect(card(page).getByRole('heading', { name: 'Week 2 of 10' })).toBeFocused()
    await card(page).getByRole('button', { name: 'Change the start day' }).click()
    await day.fill(at(21).slice(0, 10))
    await card(page).getByRole('button', { name: 'Use this day' }).click()
    await expect(card(page)).toContainText('Your plan starts on')
    expect((await stored(page)).from).toBeNull()

    await open(page, 14, { from: 2, past: done(1) })
    await page.goto('/plan-check')
    const keep = page.locator('div.keep')
    await keep.getByRole('button', { name: /^Change/ }).click()
    await keep.getByLabel('When did week 1 start?').fill(at(21).slice(0, 10))
    await keep.getByRole('button', { name: 'Use this day' }).click()
    await expect(keep).toContainText('Week 1 starts on')
    await expect(page.getByLabel('Which week starts next?')).toHaveValue('')
  })

  test('ill: no distance of a made-up runner stands under the card', async ({ page }) => {
    await open(page, 35)
    await expect(page.locator('.hero-tool')).toContainText(/sensible limit/)
    await week(page, 5).getByLabel('As in the plan').check()
    await feeling(page).getByLabel('Still ill, or something hurts').check()
    await expect(answer(page)).toContainText('No distances while you are ill')
    await expect(page.locator('.hero-tool')).toBeEmpty()
    await expect(page.getByRole('main')).not.toContainText(/\d\s?km/)
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await expect(page.locator('.hero-tool')).toContainText(/sensible limit/)
  })

  test('a card left open overnight is about the new day, and asks anew how the runner is', async ({ page }) => {
    await page.clock.install({ time: at(34, '22:00') })
    await page.goto('/privacy')
    await page.evaluate((plan) => localStorage.setItem('stride-plan', plan), kept())
    await page.goto('/')
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await expect(answer(page)).toContainText('Week 5 stays as planned.')
    await page.clock.fastForward('10:00:00')
    await expect(card(page).getByRole('heading', { name: 'Week 6 of 10' })).toBeVisible()
    await expect(answer(page)).toHaveCount(1)
    await expect(answer(page)).toBeEmpty()
  })

  test('ill or in pain: no distance in the card, and nothing of it is kept', async ({ page }) => {
    await open(page, 35)
    await week(page, 5).getByLabel('As in the plan').check()
    await feeling(page).getByLabel('Still ill, or something hurts').check()
    await expect(answer(page)).toContainText('No distances while you are ill or something hurts.')
    await expect(card(page)).not.toContainText(/\d\s?km/)
    await expect(card(page).getByRole('button')).toHaveCount(0)
    await feeling(page).getByLabel('Well again, after being ill or hurt').check()
    await expect(answer(page)).toContainText('Start with a short, easy week.')
    await expect(answer(page)).not.toContainText(/\d\s?km/)
    expect(JSON.stringify(await stored(page))).not.toMatch(/bad|well|ill/)
  })

  test('“Still ill” on the card holds on Plan check that day, and back on the card, until something else is said', async ({ page }) => {
    await open(page, 35)
    await week(page, 5).getByLabel('As in the plan').check()
    await feeling(page).getByLabel('Still ill, or something hurts').check()
    await card(page).getByRole('link', { name: 'Open the whole plan' }).click()
    await expect(page.getByRole('heading', { name: 'No distances while you are ill or something hurts.' })).toBeVisible()
    await expect(page.getByRole('main')).not.toContainText(/\d\s?km/)
    await page.goBack()
    await expect(answer(page)).toContainText('No distances while you are ill or something hurts.')
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await card(page).getByRole('link', { name: 'Open the whole plan' }).click()
    await expect(page.getByLabel('Your plan', { exact: true })).toBeVisible()
  })

  test('after the last week: no question about health, and the next plan begins with the longest run', async ({ page }) => {
    await open(page, 70, { from: 10, past: done(9) })
    await expect(card(page).getByRole('heading', { name: 'Your plan is over' })).toBeVisible()
    await week(page, 10).getByLabel('As in the plan').check()
    await expect(feeling(page)).toHaveCount(0)
    await expect(card(page)).toContainText('Your longest run of the past 30 days, by your answers: 21.0 km.')
    await card(page).getByRole('button', { name: 'Check your next plan' }).click()
    await expect(page.getByLabel('Your plan', { exact: true })).toHaveValue('')
    await expect(page.getByLabel('Your longest run in the past 30 days')).toHaveValue('21')
    await page.goto('/')
    await expect(card(page).getByRole('heading', { name: 'Your plan is over' })).toBeVisible()
  })

  test('by keyboard alone, and in words a screen reader gets', async ({ page }) => {
    await open(page, 35)
    await week(page, 5).getByLabel('As in the plan').focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
    await expect(feeling(page).getByLabel('Well, and nothing hurts')).toBeFocused()
    await page.keyboard.press('Space')
    await expect(answer(page)).toContainText('Week 6 stays as planned.')
    await expect(answer(page)).toHaveAttribute('aria-live', 'polite')
    await expect(page.getByRole('region', { name: 'Week 6 of 10' })).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(card(page).getByRole('link', { name: 'Open the whole plan' })).toBeFocused()
  })

  test('storage that is blocked, damaged or full', async ({ page, browser, baseURL }) => {
    for (const bad of ['{"v":1,"text":7}', '{"v":1,', 'x', '']) {
      await page.goto('/privacy')
      await page.evaluate((text) => localStorage.setItem('stride-plan', text), bad)
      await page.goto('/')
      await expect(page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first()).toBeVisible()
      await expect(page.locator('.kept-place > *')).toHaveCount(0)
      await expect.poll(async () => (await page.locator('.hero').boundingBox()).y, bad).toBeLessThan(120)
    }
    await open(page, 35)
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError') } })
    await week(page, 5).getByLabel('As in the plan').check()
    await expect(card(page).getByRole('alert')).toContainText('This browser did not let us keep that.')
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await expect(answer(page)).toContainText('Week 6 stays as planned.')

    const context = await browser.newContext({ baseURL })
    await context.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('no', 'SecurityError') } }))
    const blocked = await context.newPage()
    const errors = []
    blocked.on('pageerror', (error) => errors.push(error.message))
    await blocked.goto('/')
    await expect(blocked.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first()).toBeVisible()
    await expect(blocked.locator('.kept-place')).toHaveCount(0)
    expect(errors).toEqual([])
    await context.close()
  })

  test('two tabs: an older one never writes over a newer answer, and a plan that was deleted or replaced stays so', async ({ page, context }) => {
    const PAIR = 'Week 1: Tue 5 km, Sun 12 km\nWeek 2: Tue 5 km, Sun 13 km\nWeek 3: Tue 5 km, Sun 14 km'
    const other = await context.newPage()
    await other.clock.setFixedTime(at(8))
    await open(page, 8, { text: PAIR, longest: '11', start: '11', from: 2, past: done(1) })
    await page.goto('/plan-check')
    const rest = page.locator('.plan-rest')
    await rest.getByLabel('Well, and nothing hurts').check()
    await expect(page.locator('div.keep')).toContainText('This plan is kept')
    const first = await stored(page)

    // Only to look at it writes nothing.
    await other.goto('/plan-check')
    await expect(other.locator('div.keep')).toContainText('This plan is kept')
    expect(await stored(page)).toEqual(first)

    // The other tab puts week 1 right, and this one shows it.
    await other.locator('.plan-rest').getByRole('group', { name: 'How did week 1 go?' }).getByLabel('Something else').check()
    await other.locator('.plan-rest').getByLabel(/longest run in week 1/i).fill('5')
    await other.locator('.plan-rest').getByLabel('Your longest run in the 30 days before week 1').fill('5')
    const right = await stored(other)
    expect(right.past[1]).toMatchObject({ how: 'other', typed: '5' })
    await expect(page.getByText('Your plan was changed in another tab.')).toBeVisible()
    await expect(rest.getByLabel(/longest run in week 1/i)).toHaveValue('5')

    // The next day, and a look at the older tab.
    await page.clock.setFixedTime(at(9))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(rest).toBeVisible()
    expect(await stored(page)).toEqual(right)
    await page.goto('/')
    await feeling(page).getByLabel('Well, and nothing hurts').check()
    await expect(answer(page)).toContainText(/Week 2, Sunday: 5\.5\skm, not 13\.0\skm/)

    // Deleted there: gone here too, also once this tab is used.
    await page.goto('/plan-check')
    await expect(rest).toBeVisible()
    await other.getByRole('button', { name: 'Delete it from this browser' }).first().click()
    await expect(page.getByText('Your plan was deleted in another tab')).toBeVisible()
    await expect(page.getByLabel('Your plan', { exact: true })).toHaveValue('')
    await page.getByLabel('Your plan', { exact: true }).fill('Week 1: Sun 7 km\nWeek 2: Sun 7 km')
    await page.getByLabel('Your longest run in the past 30 days').fill('7')
    const age = page.getByLabel('Up to 7 days before')
    await expect(age.or(page.getByRole('button', { name: 'Keep this plan in this browser' })).first()).toBeVisible()
    if (await age.count()) await age.check()
    await expect(page.getByRole('button', { name: 'Keep this plan in this browser' })).toBeVisible()
    expect(await stored(page)).toBeNull()

    // What is typed here and not kept is not taken away by a plan that is kept there, and the button says what it does.
    await other.getByLabel('Your plan', { exact: true }).fill(PLAN)
    await other.getByLabel('Your longest run in the past 30 days').fill('10')
    await other.getByLabel('Up to 7 days before').check()
    await other.getByRole('button', { name: 'Keep this plan in this browser' }).click()
    await expect(page.getByText('It takes the place of the plan this browser keeps now.')).toBeVisible()
    await expect(page.getByLabel('Your plan', { exact: true })).toHaveValue('Week 1: Sun 7 km\nWeek 2: Sun 7 km')
    expect((await stored(page)).text).toBe(PLAN)
  })

  test('two tabs: a write that the other tab was not told of is not written over either', async ({ page }) => {
    // The same tab writes here, so that no storage event comes.
    const newer = kept({ from: 5, past: { ...done(3), 4: { how: 'other', typed: '6', unit: 'km' } } })
    for (const path of ['/plan-check', '/']) {
      await open(page, 28)
      await page.goto(path)
      const well = page.getByLabel('Well, and nothing hurts')
      await expect(well).toBeVisible()
      await page.evaluate((plan) => localStorage.setItem('stride-plan', plan), newer)
      await well.check({ force: true, noWaitAfter: true }).catch(() => {})
      await expect(page.getByText('Your plan was changed in another tab.')).toBeVisible()
      expect(await stored(page)).toMatchObject({ past: { 4: { how: 'other', typed: '6' } } })
    }
  })

  test('the card of a plan that has not begun says what the first check says', async ({ page }) => {
    const PAST = 'Week 1: Tue 5 km, Sun 12 km\nWeek 2: Tue 5 km, Sun 13 km'
    for (const day of [-3, 2]) {
      await open(page, day, { text: PAST, longest: '8', when: '7', start: '', startBy: null, from: null, past: {}, told: {} })
      await expect(card(page)).toContainText(/Week 1, Sunday: 8\.8\skm, not 12\.0\skm/)
      await expect(card(page)).not.toContainText('Planned longest run')
    }
    await open(page, 2, { text: PAST, longest: '', noRecent: true, start: '', startBy: null, from: null, past: {}, told: {} })
    await expect(card(page)).toContainText('nothing to compare it with')
    await expect(card(page)).not.toContainText(/\d\s?km/)
  })

  test('another tab, and a plan that was deleted there', async ({ page, context }) => {
    await open(page, 35)
    await expect(week(page, 5)).toBeVisible()
    const other = await context.newPage()
    await other.goto('/privacy')
    await other.evaluate((plan) => localStorage.setItem('stride-plan', plan), kept({ from: 6, past: done(5) }))
    await expect(feeling(page)).toBeVisible()
    await expect(week(page, 5)).toHaveCount(0)
    await other.evaluate(() => localStorage.removeItem('stride-plan'))
    await expect(card(page)).toHaveCount(0)
  })

  test('a stranger fetches nothing for it', async ({ page }) => {
    const files = []
    page.on('request', (request) => files.push(request.url()))
    await page.goto('/')
    await expect(page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first()).toBeVisible()
    expect(files.filter((url) => /KeptPlan|PlanRest|kept-plan/.test(url))).toEqual([])
    await expect(page.locator('.kept-place')).toHaveCount(0)
  })

  test('the room for the card stands before any script of the page has run', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, 35)
    await expect(card(page)).toBeVisible()
    let release
    const held = new Promise((resolve) => { release = resolve })
    await page.route(/\/assets\/index-[\w-]+\.js$/, async (route) => { await held; await route.continue() })
    await page.goto('/', { waitUntil: 'commit' })
    await expect(page.locator('html')).toHaveClass('has-kept kept-ask')
    await expect.poll(() => page.locator('.hero').evaluate((hero) => hero.getBoundingClientRect().top)).toBeGreaterThan(400)
    release()
    await expect(card(page)).toBeVisible()
  })

  for (const [name, size] of [['a small phone', { width: 320, height: 640 }], ['a phone', { width: 390, height: 844 }], ['a desk', { width: 1280, height: 800 }]]) {
    test(`nothing moves once the page is taken over, and nothing is cut: ${name}`, async ({ page }) => {
      await page.setViewportSize(size)
      for (const more of [{}, { from: 6, past: done(5) }, { started: null }, { told: undefined }, { told: { ...said, 5: { dist: 9, unit: 'km', on: '2026-11-30', next: false } } }, { from: null, past: {}, when: '7', started: null }, { from: null, past: {}, when: '7', started: at(40).slice(0, 10) }, { from: 10, past: done(9), started: at(-35).slice(0, 10) }, { from: 11, past: done(10), started: at(-35).slice(0, 10) }, { from: null, past: {}, when: '7', started: at(33).slice(0, 10) }]) {
        await open(page, 35, more)
        await expect(card(page)).toBeVisible()
        // The page as it arrives on a slow line, and the card well after the page.
        let release
        const held = new Promise((resolve) => { release = resolve })
        await page.route(/\/assets\/KeptPlan-[\w-]+\.js$/, async (route) => { await held; await route.continue() })
        await page.reload()
        await expect(page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first()).toBeVisible()
        const top = () => page.locator('.hero').evaluate((hero) => hero.getBoundingClientRect().top + window.scrollY)
        const before = await top()
        expect(before).toBeGreaterThan(200)
        release()
        await expect(card(page)).toBeVisible()
        // The page moves by no more than a twentieth of the window, and the card has no empty half.
        expect(Math.abs(await top() - before) / Math.max(size.width, size.height), JSON.stringify(more)).toBeLessThan(0.05)
        const empty = await card(page).evaluate((box) => {
          const end = Math.max(...[...box.children].map((one) => one.getBoundingClientRect().bottom))
          return box.getBoundingClientRect().bottom - end
        })
        expect(empty, JSON.stringify(more)).toBeLessThan(90)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width)
        const small = await card(page).locator('.choice, button, a').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 43.5).map((one) => one.textContent))
        expect(small).toEqual([])
        await page.unroute(/\/assets\/KeptPlan-[\w-]+\.js$/)
      }
    })
  }

  test('somebody who is typing when the scripts arrive keeps their place', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, 35)
    await expect(card(page)).toBeVisible()
    let release
    const held = new Promise((resolve) => { release = resolve })
    await page.route(/\/assets\/index-[\w-]+\.js$/, async (route) => { await held; await route.continue() })
    await page.goto('/', { waitUntil: 'commit' })
    const box = page.getByLabel('What does your plan say today?')
    await box.fill('8')
    // The page slides in and its fonts arrive: what is measured starts after both.
    await page.waitForFunction(() => {
      const fonts = [...document.fonts].map((font) => font.status)
      return fonts.includes('loaded') && !fonts.includes('loading') && document.getAnimations().every((one) => one.playState !== 'running')
    })
    const before = (await box.boundingBox()).y
    release()
    await expect(card(page)).toBeAttached()
    await expect(heading(page)).toContainText('8 km')
    expect(Math.abs((await box.boundingBox()).y - before)).toBeLessThan(3)
  })
})

test.describe('kept plan, signed in', () => {
  test.use({ siteEnv: { STORE: 'sample' } })

  test('a runner who was told to stop sees no distance of the card, and neither before the account is known', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('main').getByRole('button', { name: 'Try a sample runner' }).first().click()
    await page.waitForURL(/\/today$/)
    await expect(heading(page)).toContainText('km')
    await page.evaluate((plan) => localStorage.setItem('stride-plan', plan), kept({ started: new Date(await page.evaluate(() => Date.now()) - 28 * 86_400_000).toISOString().slice(0, 10) }))
    await page.goto('/')
    await expect(card(page)).toContainText('Planned longest run:')
    await page.goto('/check-in')
    await page.getByRole('group').first().getByLabel('Yes', { exact: true }).check()
    await page.getByRole('button', { name: 'Save check-in' }).click()
    await expect(heading(page)).toHaveText('Check-in saved')
    await page.addInitScript(() => {
      window.seen = []
      new MutationObserver(() => { if (document.querySelector('.kept-plan')) window.seen.push(document.querySelector('.kept-plan').textContent) }).observe(document, { childList: true, subtree: true })
    })
    await page.goto('/')
    await expect(page.getByRole('region', { name: 'Medical help' })).toBeVisible()
    await expect(page.locator('.kept-place')).toHaveCount(0)
    expect(await page.evaluate(() => window.seen)).toEqual([])
  })
})

test.describe('kept plan, on Plan check', () => {
  test.use({ siteEnv: { STORE: 'sample' } })
  const DATED = ['Week 1 (7 Dec 2026): Tue 5 km, Sun 10 km', ...[11, 12, 13, 14, 15, 16].map((km, i) => `Week ${i + 2}: Tue 5 km, Sun ${km} km`), 'Week 8: Tue 5 km, Sun 10 km race'].join('\n')
  const dated = { text: DATED, when: '7', startWhen: '7', started: null }
  const fine = (page) => page.locator('.plan-rest').getByLabel('Well, and nothing hurts')
  const headline = (page) => page.locator('.rest-answer h3')

  test('“Use this plan” keeps the day the plan began, so a break after it is seen', async ({ page }) => {
    await open(page, 34, dated)
    await page.goto('/plan-check')
    await fine(page).check()
    await page.getByText('Away for a while, or a new race day?').click()
    await page.getByLabel('My race is later now').check()
    await page.getByLabel('1 week', { exact: true }).check()
    await page.getByRole('button', { name: 'Use this plan' }).click()
    await expect(page.getByText('The new plan is in the box now.')).toBeVisible()
    await expect(page.getByLabel('Your plan', { exact: true })).not.toHaveValue(/2026/)
    await page.clock.setFixedTime(at(56))
    await page.reload()
    // It opens on the week of the day. The runner did not get that far.
    await expect(page.getByLabel('Which week starts next?')).toHaveValue('8')
    await page.getByLabel('Which week starts next?').selectOption('5')
    await fine(page).check()
    await expect(headline(page)).toHaveText('Start again with a short, easy run.')
  })

  test('a page left open overnight takes the new day and forgets how the runner was', async ({ page }) => {
    await page.clock.install({ time: at(34, '22:00') })
    await page.goto('/privacy')
    await page.evaluate((plan) => localStorage.setItem('stride-plan', plan), kept(dated))
    await page.goto('/plan-check')
    await fine(page).check()
    await expect(headline(page)).toBeVisible()
    await page.clock.fastForward('10:00:00')
    await expect(fine(page)).not.toBeChecked()
    await expect(headline(page)).toHaveCount(0)
  })

  test('a plan with our changes in it is not offered as a link after a reload either', async ({ page }) => {
    await open(page, 34, { ...dated, text: DATED.replace('Sun 14', 'Sun 18') })
    await page.goto('/plan-check')
    await fine(page).check()
    await page.getByRole('button', { name: 'Use these changes in my plan' }).click()
    await page.getByLabel('Which week starts next?').selectOption('')
    await page.reload()
    await expect(page.getByLabel('Your plan', { exact: true })).toHaveValue(/Week 5/)
    await expect(page.getByRole('heading', { name: 'Share this plan' })).toHaveCount(0)
  })

  test('changes kept by an older version stay with their lines, or the page says that they do not count', async ({ page }) => {
    const text = 'Week 1: Tue 5 km, Thu strength, Sun 10 km\nWeek 2: Tue 6 km, Sun 11 km'
    await open(page, 0, { text, from: null, past: {}, edits: { '1.1.1': { dist: '4.5', unit: 'km', early: false } } })
    await page.goto('/plan-check')
    const gone = page.getByRole('heading', { name: 'Changes of yours that do not count now' })
    await expect(page.getByRole('heading', { name: '5 runs read' })).toBeVisible()
    await expect(gone).toHaveCount(0)
    await page.goto('/')
    await expect(card(page)).toContainText('Your plan: 2 weeks')
    await expect(card(page)).not.toContainText('do not count now')
    await page.goto('/privacy')
    await page.evaluate((plan) => localStorage.setItem('stride-plan', plan), kept({ text: `${text} (or 12 km)`, from: null, past: {}, edits: { '1.1.1': { dist: '4.5', unit: 'km', early: false } } }))
    await page.goto('/')
    await expect(card(page)).toContainText('Changes you made to this plan do not count now.')
    await page.goto('/plan-check')
    await expect(gone).toBeVisible()
    // It is still there after a reload, until it was read.
    await page.reload()
    await expect(gone).toBeVisible()
    await page.getByRole('button', { name: 'I have read this' }).click()
    await expect(gone).toHaveCount(0)
    expect((await stored(page)).edits).toEqual({})
    await page.goto('/')
    await expect(card(page)).toContainText('Your plan: 2 weeks')
    await expect(card(page)).not.toContainText('do not count now')
  })

  test('a record changed by hand leaves both pages standing', async ({ page }) => {
    for (const edit of [{ week: { a: 1 } }, { pos: { a: 1 } }, { week: 1e7 }]) {
      await open(page, 34, { ...dated, edits: { '1.0.0': edit } })
      await expect(card(page)).toContainText('Planned longest run')
      await page.goto('/plan-check')
      await expect(page.getByLabel('Which week starts next?')).toBeVisible()
    }
  })
})
