import { readFile } from 'node:fs/promises'
import { expect, test } from './support/fixtures.js'
import { heading } from './support/steps.js'

// The plan check, as a visitor with no account uses it. Every plan here is invented.
test.use({ siteEnv: { STORE: 'sample' } })

const PLAN = [
  'Week 1: Tue 5 km, Thu 6 km, Sun 12 km',
  'Week 2: Tue 5 km, Thu 45 min easy, Sun 13 km',
  'Week 3: Tue 6 km, Thu 7 km, Sun 18 km',
  'Week 4: Tue 6 km, Thu 7 km, Sun 19 km',
  'Week 5: Tue 5 km',
].join('\n')

const answer = (page) => page.locator('.plan-result h2.voice')
const box = (page) => page.getByLabel('Your plan')
const longest = (page) => page.getByLabel('Your longest run in the past 30 days')
const when = (page) => page.getByRole('group', { name: 'How long before the plan was that run?' })
/** The longest run, and that it was in the week before the plan. */
async function ranLast(page, dist) {
  await longest(page).fill(dist)
  await when(page).getByLabel('Up to 7 days before').check()
}

/** Opens the lines that were read without a doubt. They are one line until then. */
const openLines = (page) => page.locator('summary', { hasText: 'See or change' }).click()

/** Whether whatever holds the focus shows it: on itself, or on the box around it. */
const showsFocus = (target) => target.evaluate((node) => {
  const style = getComputedStyle(node)
  const around = getComputedStyle(node.closest('.field-box') ?? node)
  return style.outlineStyle !== 'none' || style.boxShadow !== 'none' || around.outlineStyle !== 'none' || around.boxShadow !== 'none'
})

async function open(page) {
  await page.goto('/plan-check')
  await expect(heading(page)).toHaveText('Check a plan before you run it')
}

/** The paste event with `text` in it, on whatever holds the focus. Firefox takes no `clipboardData` here, only `data` and `dataType`. */
const pasteInto = (page, pasted) => page.evaluate((text) => {
  const clipboardData = new DataTransfer()
  clipboardData.setData('text/plain', text)
  document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, data: text, dataType: 'text/plain', bubbles: true, cancelable: true }))
}, pasted)

test('plan check: paste a plan, see the run to look at first, and put a line right', async ({ page }) => {
  await open(page)
  await expect(page).toHaveTitle('Plan check | Stride Circle')
  // A real paste: the text arrives through the clipboard event, as it does from an app or a spreadsheet.
  await box(page).focus()
  await pasteInto(page, PLAN)
  if ((await box(page).inputValue()) === '') await box(page).fill(PLAN)
  await expect(answer(page)).toHaveText('One more number: your longest run in the past 30 days.')
  await ranLast(page, '11')
  await expect(answer(page)).toHaveText('One run to look at: week 3, Sunday, 18.0 km.')
  const result = page.locator('.plan-result')
  await expect(result.getByText('Your longest in the 30 days before it: 13.0 km. That is 38% more.')).toBeVisible()
  await expect(result.getByText('Week 3, Sunday: 14.3 km in place of 18.0 km.')).toBeVisible()
  await expect(result.locator('.week-bar')).toHaveCount(5)
  await expect(result.locator('.week-bar.past')).toHaveCount(1)
  await expect(result.getByText('Not checked. A time, not a distance.')).toBeVisible()
  await expect(result.getByRole('heading', { name: '12 runs read, 1 line not checked' })).toBeVisible()

  await expect(result.getByRole('button', { name: 'Change Week 3, Sunday, 18.0 km' })).toBeHidden()
  await openLines(page)

  // The runner knows better: week 3 was 14 km. The answer follows at once.
  await result.getByRole('button', { name: 'Change Week 3, Sunday, 18.0 km' }).click()
  await result.getByLabel('Distance').fill('14')
  await expect(answer(page)).toHaveText('One run to look at: week 4, Sunday, 19.0 km.')
  await expect(result.getByText('Changed by you')).toBeVisible()
  // And the line that had only a time gets its distance.
  await result.getByRole('button', { name: /^Add a distance/ }).click()
  await result.locator('.read-row.unread').getByLabel('Distance').fill('8')
  await expect(result.getByRole('heading', { name: '13 runs read' })).toBeVisible()
  // Leaving the last long run out leaves nothing past the guide.
  await result.getByRole('button', { name: 'Change Week 4, Sunday, 19.0 km' }).click()
  await result.getByLabel('Leave this line out').last().check()
  await expect(answer(page)).toHaveText('No run in this plan jumps past the guide.')
})

test('plan check: a plan in miles is answered in miles, and bare numbers ask for the unit once', async ({ page }) => {
  await open(page)
  await box(page).fill('Week 1: 3 mi, 5 mi, 8 mi\nWeek 2: 3 mi, 5 mi, 10 miles\nWeek 3: 4 mi')
  await ranLast(page, '8')
  await expect(answer(page)).toHaveText('One run to look at: week 2, 10.0 mi.')
  const result = page.locator('.plan-result')
  await expect(result.getByText('Your longest in the 30 days before it: 8.0 mi. That is 25% more.')).toBeVisible()
  await expect(result.getByText('Week 2: 8.8 mi in place of 10.0 mi.')).toBeVisible()
  await expect(result.getByText(/\d km/)).toHaveCount(0)

  await box(page).fill('Week 1: 3, 5, 8\nWeek 2: 3, 5, 10\nWeek 3: 4')
  await expect(answer(page)).toHaveText('Are the distances in kilometres or miles?')
  await page.getByLabel('Miles').check()
  // Another plan: the day of the run is counted from its own first week.
  await when(page).getByLabel('Up to 7 days before').check()
  await expect(answer(page)).toHaveText('One run to look at: week 2, 10.0 mi.')
  await expect(result.getByText('Week 2: 8.8 mi in place of 10.0 mi.')).toBeVisible()
  // The 8 was typed in miles.
  await page.getByLabel('Kilometres').check()
  await expect(longest(page)).toHaveValue('12.87')
  await ranLast(page, '8')
  await expect(result.getByText('Week 2: 8.8 km in place of 10.0 km.')).toBeVisible()
})

test('plan check: the example plan is labelled as invented, and the check can be copied', async ({ page, context, browserName }) => {
  await open(page)
  await page.getByRole('button', { name: 'Try an example plan' }).click()
  await expect(page.getByText('An invented plan and an invented runner. Paste your own plan over it.')).toBeVisible()
  await expect(answer(page)).toHaveText('Look at this run first: week 6, Sunday, 18.0 km.')
  await expect(page.locator('.week-bar')).toHaveCount(10)

  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.getByRole('button', { name: 'Copy this check' }).click()
  if (browserName === 'chromium') {
    await expect(page.getByText('Copied. Paste it into a message to your coach.')).toBeVisible()
    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied.split('\n').slice(0, 3)).toEqual(['Plan check, from Stride Circle', '', 'Look at this run first: week 6, Sunday, 18.0 km.'])
    // Every line about the runs past the guide is in the copied text, word for word.
    const lines = await page.locator('.first-jump p, .band li, .plan-cost li').allInnerTexts()
    expect(lines.length).toBeGreaterThan(4)
    for (const line of lines) expect(copied).toContain(line.replace(/\u00a0/g, ' '))
    expect(copied).toContain('Week 6, Sunday: 16.5 km in place of 18.0 km.')
    expect(copied).toContain('It found a link, not a cause')
  }

  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(box(page)).toHaveValue('')
  await expect(longest(page)).toHaveValue('')
  await expect(page.getByText('An invented plan and an invented runner.')).toHaveCount(0)
})

test('plan check: one distance beside each week is asked about, never guessed', async ({ page }) => {
  await open(page)
  await box(page).fill('Week 1: 16 km\nWeek 2: 17 km\nWeek 3: 24 km\nWeek 4: 12 km')
  await longest(page).fill('15')
  await expect(answer(page)).toHaveText('Is that the longest run of each week, or its total?')
  await page.getByLabel('Longest run', { exact: true }).check()
  await when(page).getByLabel('Up to 7 days before').check()
  await expect(answer(page)).toHaveText('One run to look at: week 3, 24.0 km.')
  await page.getByLabel('Week’s total').check()
  await expect(answer(page)).toHaveText('Weekly totals cannot be checked.')
  await expect(page.locator('.week-bar')).toHaveCount(0)
})

test('plan check: open a file, and take the changed plan away', async ({ page, context, browserName }) => {
  await open(page)
  const file = (name, mimeType, text) => page.locator('input[type=file]').setInputFiles({ name, mimeType, buffer: Buffer.from(text) })
  await longest(page).fill('11')
  await file('plan.pdf', 'application/pdf', '%PDF-1.7')
  const refused = page.getByText('This is a PDF. Open it, select the plan, copy it and paste it here.')
  await expect(refused).toBeVisible()
  await file('plan.csv', 'text/csv', 'Week,Tue,Sun\n1,5 km,12 km\n2,5 km,18 km\n3,5 km,12 km\n')
  await expect(refused).toHaveCount(0)
  await when(page).getByLabel('Up to 7 days before').check()
  await expect(answer(page)).toHaveText('One run to look at: week 2, Sunday, 18.0 km.')
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.getByRole('button', { name: 'Copy the changed plan' }).click()
    await expect(page.getByText('Copied. It is your own text, with only these distances changed.')).toBeVisible()
    const changed = await page.evaluate(() => navigator.clipboard.readText())
    expect(changed).toBe('Week,Tue,Sun\n1,5 km,12 km\n2,5 km,13.2 km\n3,5 km,12 km\n')
    await box(page).fill(changed)
    await expect(answer(page)).toHaveText('No run in this plan jumps past the guide.')
  }
  await file('plan.ics', 'text/calendar', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20270104\nSUMMARY:Easy 5 km\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20270105\nSUMMARY:Dentist\nEND:VEVENT\nEND:VCALENDAR')
  await expect(page.getByText('1 event read from the calendar file. 1 was left out')).toBeVisible()
  await expect(page.locator('.read-row')).toHaveCount(1)
})

test('plan check: with the keyboard only', async ({ page }) => {
  await open(page)
  await box(page).focus()
  await page.keyboard.type('Mon 5 km')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Sun 9 km')
  // On from the plan: a file, the example button, Clear, then the longest run.
  for (const name of ['Open a file', 'Try an example plan', 'Clear']) {
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name })).toBeFocused()
  }
  await page.keyboard.press('Tab')
  await expect(longest(page)).toBeFocused()
  await page.keyboard.type('6')
  await expect(answer(page)).toHaveText('The result comes after one more answer: how long before the plan was your longest run?')
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('I have not run in the past 30 days')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(when(page).getByLabel('Up to 7 days before')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(answer(page)).toHaveText('No run before the last one jumps past the guide. The last run does.')

  // The lines stand behind one line, which opens with a key.
  await page.locator('summary', { hasText: 'See or change all 2 runs' }).focus()
  await page.keyboard.press('Enter')
  // The button of the second row. Its name changes to Close while the row is open.
  const change = page.locator('.read-row > .link-button').nth(1)
  await expect(change).toHaveAccessibleName('Change Week 1, Sunday, 9.0 km')
  await change.focus()
  await page.keyboard.press('Enter')
  await expect(change).toHaveAttribute('aria-expanded', 'true')
  for (const label of ['Week', 'Day', 'Distance']) {
    await page.keyboard.press('Tab')
    await expect(page.locator('.read-edit').getByLabel(label)).toBeFocused()
    expect(await showsFocus(page.locator('.read-edit').getByLabel(label)), `${label} shows the focus`).toBe(true)
  }
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('6.5')
  await expect(answer(page)).toHaveText('No run in this plan jumps past the guide.')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(page.locator('.read-edit').getByLabel('This is a race')).toBeChecked()
  // Whatever holds the focus shows it.
  for (const target of [box(page), longest(page), change, page.getByRole('button', { name: 'Copy this check' }), page.locator('.read-edit select')]) {
    await target.focus()
    const shown = await showsFocus(target)
    expect(shown, await target.evaluate((node) => node.outerHTML.slice(0, 80))).toBe(true)
  }
})

test.describe('320 px wide', () => {
  test.use({ viewport: { width: 320, height: 640 } })

  test('plan check: nothing scrolls sideways, and everything to press is big enough', async ({ page }) => {
    await open(page)
    const fits = async (where) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), where).toBe(0)
    await fits('empty')
    await page.getByRole('button', { name: 'Try an example plan' }).click()
    await expect(answer(page)).toContainText('Look at this run first')
    await fits('the example')
    await box(page).fill(`Week 1: 5 km, 8 km, 12 km\nWeek 2: ${'averyveryverylongwordwithnospaces'.repeat(6)} 5 km\nWeek 3: 3 km, 42.2 km, 100 km`)
    await ranLast(page, '11')
    await openLines(page)
    await page.getByRole('button', { name: /^Change/ }).first().click()
    await fits('a long word, an ultra and an open row')
    const small = await page.locator('main').locator('button, select, textarea, input:not([type=checkbox]):not([type=radio]), a').evaluateAll((nodes) =>
      nodes.map((node) => ({ node, box: node.getBoundingClientRect() }))
        .filter(({ node, box }) => box.width > 0 && (box.height < 43.5 || box.width < 43.5) && !node.closest('p, li > .read-main'))
        .map(({ node }) => node.outerHTML.slice(0, 90)))
    expect(small).toEqual([])
  })
})

test('plan check: nothing typed is sent, stored or put in the address', async ({ page, context }) => {
  await open(page)
  await page.waitForLoadState('networkidle')
  const secret = 'Zanzibar'
  const requests = []
  page.on('request', (request) => requests.push(`${request.method()} ${request.url()} ${request.postData() ?? ''}`))
  const stored = () => page.evaluate(async () => ({
    local: JSON.stringify(Object.entries(localStorage)),
    session: JSON.stringify(Object.entries(sessionStorage)),
    cookies: document.cookie,
    databases: indexedDB.databases ? (await indexedDB.databases()).map((db) => db.name) : [],
    caches: 'caches' in window ? await caches.keys() : [],
    address: location.href,
    history: history.length,
  }))
  const before = await stored()
  const cookiesBefore = JSON.stringify(await context.cookies())

  await box(page).fill(`${secret} plan\nWeek 1: 5 km, 8 km, 12 km\nWeek 2: 5 km, 8 km, 17.77 km\nWeek 3: 6 km`)
  await ranLast(page, '11.11')
  await expect(answer(page)).toHaveText('One run to look at: week 2, 17.77 km.')
  await openLines(page)
  await page.getByRole('button', { name: /^Change Week 2, 17.77 km/ }).click()
  await page.locator('.read-edit').getByLabel('Distance').fill('13.33')
  await page.getByRole('button', { name: 'Copy this check' }).click()
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.getByRole('button', { name: 'Try an example plan' }).click()
  await page.getByLabel('I have not run in the past 30 days').check()
  // Long enough for anything that waits before it sends.
  await page.clock.fastForward(60_000)
  await page.waitForTimeout(300)

  expect(requests, 'no request at all while the plan was typed and checked').toEqual([])
  expect(await stored()).toEqual(before)
  expect(JSON.stringify(await context.cookies())).toBe(cookiesBefore)
  expect(`${before.local}${before.session}${before.cookies}${before.address}`).not.toMatch(/Zanzibar|17\.77|11\.11/)
})

test('plan check: the ways in, and a print of the answer', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Free, with no account. Your plan stays in your browser.')).toBeVisible()
  await page.getByRole('main').getByRole('link', { name: 'Check your plan' }).first().click()
  await page.waitForURL(/\/plan-check$/)
  await expect(heading(page)).toHaveText('Check a plan before you run it')
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Plan check' })).toBeVisible()

  await page.getByRole('button', { name: 'Try an example plan' }).click()
  await page.emulateMedia({ media: 'print' })
  await expect(answer(page)).toBeVisible()
  await expect(page.locator('.week-bar').first()).toBeVisible()
  await expect(page.getByText('Week 6, Sunday: 16.5 km in place of 18.0 km.')).toBeVisible()
  await expect(box(page)).toBeHidden()
  await expect(page.getByRole('button', { name: 'Copy this check' })).toBeHidden()
})

test('plan check: a long plan is laid out at once, in every engine', async ({ page }) => {
  // Grids inside grids inside grids made Safari's engine take 1.5 seconds for one layout of a six-week plan.
  await open(page)
  await box(page).fill(Array.from({ length: 90 }, (_, week) => `Week ${week + 1}: Tue 5 km, Thu 6 km, Sun 12 km`).join('\n'))
  await ranLast(page, '11')
  await expect(page.locator('.read-row')).toHaveCount(270)
  await openLines(page)
  await page.locator('.read-row > .link-button').first().click()
  await expect(page.locator('.read-edit')).toBeVisible()
  const took = await page.evaluate(() => {
    const main = document.querySelector('main')
    const times = [1, 2, 3].map((less) => {
      const start = performance.now()
      main.style.width = `${main.clientWidth - less}px`
      void document.body.offsetHeight
      return performance.now() - start
    })
    main.style.width = ''
    return Math.min(...times)
  })
  expect(took, 'milliseconds for one layout').toBeLessThan(250)
})

const UNDERWAY = ['Week 1: Tue 5 km, Sun 10 km', 'Week 2: Tue 5 km, Sun 11 km', 'Week 3: Tue 5 km, Sun 12 km', 'Week 4: Tue 5 km, Sun 13 km', 'Week 5: Tue 5 km, Sun 10 km race'].join('\n')
const rest = (page) => page.locator('.plan-rest')
const week = (page, number, how) => rest(page).getByRole('group', { name: `How did week ${number} go?` }).getByLabel(how).check()

test('plan check: a question that hangs on a number waits for the whole number, and the field stays where it is', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await box(page).fill('Week 1: Tue 5 km, Sun 16 km\nWeek 2: Tue 5 km, Sun 18 km\nWeek 3: Tue 5 km, Sun 19 km')
  await rest(page).getByLabel('Which week starts next?').selectOption('2')
  await rest(page).getByLabel('Your longest run in the 30 days before week 1').fill('16')
  await week(page, 1, 'Something else')
  const field = rest(page).getByLabel('Your longest run in week 1')
  const asked = rest(page).getByRole('group', { name: 'How long before week 1 was that run?' })
  const top = () => field.evaluate((one) => Math.round(one.getBoundingClientRect().top))
  await field.scrollIntoViewIfNeeded()
  await field.press('1')
  const before = await top()
  await expect(asked).toHaveCount(0)
  await field.press('7')
  await page.waitForTimeout(900)
  await expect(asked).toHaveCount(0)
  expect(await top()).toBe(before)
  // Left at "1" it is the whole answer: then the question comes, above, and the field does not move.
  await field.press('Backspace')
  await expect(asked).toHaveCount(1)
  expect(Math.abs(await top() - before)).toBeLessThan(2)
  await expect(field).toBeFocused()
})

test('plan check: a plan under way is checked against what was run, kept when asked, and deleted when asked', async ({ page }) => {
  await open(page)
  const sent = []
  page.on('request', (request) => { if (request.postData()) sent.push(request.postData()) })
  await box(page).fill(UNDERWAY)
  await rest(page).getByLabel('Which week starts next?').selectOption('3')
  await expect(rest(page).getByText('Answer each question above.')).toBeVisible()
  await expect(rest(page).getByText('Still missing: your longest run in the 30 days before week 1.')).toBeVisible()
  await rest(page).getByLabel('Your longest run in the 30 days before week 1').fill('10')
  await expect(rest(page).getByText('Still missing: how week 1 went.')).toBeVisible()
  await week(page, 1, 'Something else')
  await rest(page).getByLabel('Your longest run in week 1').fill('8')
  await week(page, 2, 'No runs')
  // Nobody knows on which day of week 1 the 8 km was, so it may be two weeks ago.
  await expect(rest(page).getByText('One more answer above: the day of your last run.')).toBeVisible()
  await rest(page).getByLabel('When was your last run?').fill(await page.evaluate(() => new Date(Date.now() - 9 * 86_400_000).toISOString().slice(0, 10)))
  // Three weeks on, a run from before the plan may no longer count. So its day is asked for, once it matters.
  await expect(rest(page).getByText('One more question above: how long before week 1 was your longest run?')).toBeVisible()
  await rest(page).getByRole('group', { name: 'How long before week 1 was that run?' }).getByLabel('Up to 7 days before').check()
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await expect(rest(page).getByText('2 runs ahead are too far now. The first is in week 3.')).toBeVisible()
  await expect(rest(page).getByText('Week 3, Sunday: 11.0 km, not 12.0 km')).toBeVisible()
  await expect(rest(page).getByText('Do not add the runs you missed to the weeks ahead.')).toBeVisible()

  // Nothing is kept until the runner asks.
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
  await rest(page).getByRole('button', { name: 'Use these changes in my plan' }).click()
  await expect(rest(page).getByText('Carry on with your plan as it is.')).toBeVisible()
  await expect(box(page)).toHaveValue(/Week 3: Tue 5 km, Sun 11 km/)
  await rest(page).getByRole('button', { name: 'Keep this plan in this browser' }).click()
  await expect(rest(page).getByText('This plan is kept in this browser.')).toBeVisible()
  // A second Enter must not press the Delete that took its place. The day is not known, so the focus is where it is asked for.
  await expect(rest(page).locator('.keep')).toBeFocused()
  await expect(rest(page).locator('.keep').getByLabel('When did week 1 start?')).toBeVisible()

  // A week later: one new question, and how the runner feels is asked again.
  await page.reload()
  await expect(box(page)).toHaveValue(/Sun 11 km/)
  await expect(rest(page).getByText('One more question above')).toBeVisible()
  // What was answered before is one line, and the one open question is in sight. "Change" brings each answer back, with the focus on the first.
  const answered = rest(page).locator('.rest-answered')
  await expect(rest(page).getByRole('heading', { name: 'The weeks ahead of you' })).toBeVisible()
  await expect(answered).toContainText('Weeks 1 and 2 answered.')
  await expect(rest(page).getByRole('group')).toHaveCount(1)
  await expect(rest(page).getByLabel('Your longest run in the 30 days before week 1')).toHaveCount(0)
  await answered.getByRole('button', { name: 'Change the answers of weeks 1 and 2' }).press('Enter')
  await expect(answered).toHaveCount(0)
  await expect(rest(page).getByLabel('Your longest run in the 30 days before week 1')).toBeFocused()
  await expect(rest(page).getByLabel('Your longest run in week 1')).toHaveValue('8')
  await expect(rest(page).getByRole('group', { name: 'How did week 2 go?' }).getByLabel('No runs')).toBeChecked()
  await page.reload()
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await rest(page).getByRole('button', { name: 'I have finished week 3' }).click()
  await expect(rest(page).getByLabel('Which week starts next?')).toBeFocused()
  await expect(rest(page).getByText('Answer each question above.')).toBeVisible()
  // Week 3 came after an empty one: it was to stay well under the plan, so "As in the plan" is not offered.
  const three = rest(page).getByRole('group', { name: 'What was your longest run in week 3?' })
  await expect(three.getByRole('radio')).toHaveCount(2)
  await three.getByLabel('I ran').check()
  await rest(page).getByLabel('Your longest run in week 3').fill('6')
  await rest(page).getByLabel('Still ill, or something hurts').check()
  await expect(rest(page).getByText('No distances while you are ill or something hurts.')).toBeVisible()
  await expect(page.locator('.plan-result')).not.toContainText(/\d ?km/)
  await expect(rest(page).locator('.rest-answer')).not.toContainText(/\d ?km/)
  const held = await page.evaluate(() => localStorage.getItem('stride-plan'))
  expect(held).not.toMatch(/bad|feeling/)

  await page.getByRole('button', { name: 'Delete it from this browser' }).first().click()
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
  await expect(box(page)).toBeFocused()
  await expect(page.getByText('Deleted from this browser.')).toBeVisible()
  await page.reload()
  await expect(box(page)).toHaveValue('')
  expect(sent.join()).not.toContain('Week 3')
})

test('plan check: another plan does not take over the answers or the keeping of the one before', async ({ page }) => {
  await open(page)
  await box(page).fill(UNDERWAY)
  await rest(page).getByLabel('Which week starts next?').selectOption('3')
  await rest(page).getByLabel('Your longest run in the 30 days before week 1').fill('10')
  await week(page, 1, 'As in the plan')
  await week(page, 2, 'As in the plan')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await rest(page).getByRole('button', { name: 'Keep this plan in this browser' }).click()
  await box(page).fill('Mon 20 km\nWed 22 km\nFri 24 km')
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
  await box(page).fill(UNDERWAY)
  await expect(rest(page).getByLabel('Which week starts next?')).toHaveValue('')
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
})

test('plan check: a plan with no days asks when the last run was, and never says two weeks by itself', async ({ page }) => {
  await open(page)
  await box(page).fill(Array.from({ length: 8 }, (_, i) => `Week ${i + 1}: long run ${10 + i} km`).join('\n'))
  await page.getByRole('button', { name: /^Already started/ }).click()
  await expect(rest(page).getByLabel('Which week starts next?')).toBeFocused()
  await expect(rest(page).getByRole('heading', { name: 'Already started this plan?' })).toBeInViewport()
  await rest(page).getByLabel('Which week starts next?').selectOption('5')
  await rest(page).getByLabel('Your longest run in the 30 days before week 1').fill('10')
  for (const number of [1, 2, 3]) await week(page, number, 'As in the plan')
  await week(page, 4, 'No runs')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await expect(rest(page).getByText('One more answer above: the day of your last run.')).toBeVisible()
  await expect(rest(page).locator('.rest-answer')).toBeEmpty()
  const last = rest(page).getByLabel('When was your last run?')
  const daysAgo = (days) => page.evaluate((ago) => { const day = new Date(); day.setDate(day.getDate() - ago); return day.toLocaleDateString('sv') }, days)
  await last.fill(await daysAgo(8))
  await expect(rest(page).getByText('Week 5: 13.2 km, not 14.0 km')).toBeVisible()
  await last.fill(await daysAgo(14))
  await expect(rest(page).getByText('After two weeks or more with no run')).toBeVisible()
  await rest(page).getByLabel('I am not sure').check()
  await expect(rest(page).getByText('You may have gone two weeks with no run')).toBeVisible()
  await expect(rest(page).locator('.rest-answer')).not.toContainText(/\d ?km|After two weeks/)
})

test('plan check: a plan can be kept with the first check, and with questions still open', async ({ page }) => {
  await open(page)
  await box(page).fill(UNDERWAY)
  await ranLast(page, '9')
  await page.getByRole('button', { name: 'Keep this plan in this browser' }).click()
  await expect(page.getByText('This plan is kept in this browser. Once you have started it')).toBeVisible()
  await page.reload()
  await expect(box(page)).toHaveValue(UNDERWAY)
  await expect(longest(page)).toHaveValue('9')
  await expect(page.getByRole('group', { name: 'How long before the plan was that run?' }).getByLabel('Up to 7 days before')).toBeChecked()
  await rest(page).getByLabel('Which week starts next?').selectOption('3')
  // The first check brought week 1 down to 9.9 km, so that is the distance the answer names.
  await week(page, 1, '9.9 km')
  await page.reload()
  await expect(rest(page).getByText('Still missing')).toBeVisible()
  // We gave something else than the plan for it, so this answer is not folded.
  await expect(rest(page).getByRole('group', { name: 'How did week 1 go?' }).getByLabel('9.9 km')).toBeChecked()
  await expect(rest(page).getByRole('group', { name: 'How did week 2 go?' }).locator('input:checked')).toHaveCount(0)
  // Deleted is gone, also for the way back from another page.
  await page.getByRole('button', { name: 'Delete it from this browser' }).first().click()
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click()
  await expect(heading(page)).not.toHaveText('Check a plan before you run it')
  await page.goBack()
  await expect(box(page)).toHaveValue('')
})

test('plan check: a look at another page of the site does not lose the plan, and nothing is stored', async ({ page }) => {
  await open(page)
  await box(page).fill(UNDERWAY)
  await rest(page).getByLabel('Which week starts next?').selectOption('3')
  await week(page, 1, 'Something else')
  await rest(page).getByLabel('Your longest run in week 1').fill('7.5')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click()
  await expect(heading(page)).not.toHaveText('Check a plan before you run it')
  await page.goBack()
  await expect(box(page)).toHaveValue(UNDERWAY)
  await rest(page).getByRole('button', { name: 'Change the answers of week 1' }).click()
  await expect(rest(page).getByLabel('Your longest run in week 1')).toHaveValue('7.5')
  await expect(rest(page).getByLabel('Well, and nothing hurts')).not.toBeChecked()
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0)
  await page.reload()
  await expect(box(page)).toHaveValue('')
})

test('plan check: after Back the page is put where it was, and then leaves the visitor alone', async ({ page }) => {
  await open(page)
  await box(page).fill(UNDERWAY)
  await rest(page).getByLabel('Which week starts next?').selectOption('3')
  await week(page, 1, 'Something else')
  await rest(page).getByLabel('Your longest run in week 1').fill('7.5')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  // The page is shorter when it comes back, so the place at its very end is never reached again.
  for (const act of ['scroll', 'press']) {
    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click()
    await expect(heading(page)).toHaveText('Privacy')
    const [before, after] = await page.evaluate((kind) => new Promise((resolve) => {
      window.addEventListener('popstate', () => setTimeout(() => {
        const at = window.scrollY
        if (kind === 'press') document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        // What the press itself does to the page, such as a part that opens above it.
        window.scrollTo(0, 100)
        setTimeout(() => resolve([at, window.scrollY]), 800)
      }, 60), { once: true })
      window.history.back()
    }), act)
    expect(before, 'put back to where it was').toBeGreaterThan(300)
    expect(after, `not moved after a ${act}`).toBe(100)
    await expect(box(page)).toHaveValue(UNDERWAY)
  }
})

test('plan check: another week and back keeps each answer for its own week', async ({ page }) => {
  await open(page)
  await box(page).fill(UNDERWAY)
  await longest(page).fill('9')
  const next = rest(page).getByLabel('Which week starts next?')
  const before = rest(page).getByLabel('Your longest run in the 30 days before week 1')
  const week2 = rest(page).getByLabel('Your longest run in week 2')
  await next.selectOption('3')
  // The run of the past 30 days is not the run from before the plan.
  await expect(before).toHaveValue('')
  await before.fill('10')
  await week(page, 1, 'As in the plan')
  await week(page, 2, 'Something else')
  await week2.fill('7.5')
  await next.selectOption('2')
  await expect(rest(page).getByRole('group', { name: 'How did week 2 go?' })).toHaveCount(0)
  await next.selectOption('3')
  await expect(week2).toHaveValue('7.5')
  await next.selectOption('')
  await expect(longest(page)).toHaveValue('9')
  await next.selectOption('3')
  await expect(week2).toHaveValue('7.5')
  await expect(before).toHaveValue('10')
  // Week 2 is finished for real now: what was said of it before is not taken for the answer.
  await next.selectOption('2')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await rest(page).getByRole('button', { name: 'I have finished week 2' }).click()
  await expect(rest(page).getByText('Still missing: how week 2 went.')).toBeVisible()
  await next.selectOption('4')
  await box(page).fill('')
  await box(page).fill(UNDERWAY)
  await next.selectOption('3')
  await expect(before).toHaveValue('')
  await expect(rest(page).locator('input:checked')).toHaveCount(0)
})

for (const size of [{ width: 360, height: 740 }, { width: 320, height: 480 }]) {
  test(`plan check: an answer below the window is pointed to, and nothing moves by itself, ${size.width} px wide`, async ({ page }) => {
    await page.setViewportSize(size)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open(page)
    await box(page).fill(UNDERWAY)
    await rest(page).getByLabel('Which week starts next?').selectOption('3')
    await rest(page).getByLabel('Well, and nothing hurts').check()
    await week(page, 2, 'As in the plan')
    await week(page, 1, 'As in the plan')
    const see = rest(page).getByRole('button', { name: 'See your answer' })
    await expect(see).toHaveCount(0)
    const start = rest(page).getByLabel('Your longest run in the 30 days before week 1')
    await start.fill('10')
    await expect(see).toBeInViewport({ ratio: 1 })
    expect((await see.boundingBox()).height).toBeGreaterThanOrEqual(44)
    await expect(start).toBeFocused()
    await expect(start).toBeInViewport()
    await see.press('Enter')
    await expect(rest(page).locator('.rest-answer')).toBeFocused()
    await expect(rest(page).locator('.rest-answer h3')).toBeInViewport({ ratio: 1 })
    await expect(see).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  })
}

for (const size of [{ width: 360, height: 640 }, { width: 1280, height: 800 }]) {
  test(`plan check: choosing a week keeps its questions where they were, ${size.width} px wide`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page)
    await page.getByRole('button', { name: 'Try an example plan' }).click()
    const weeks = rest(page).getByLabel('Which week starts next?')
    await weeks.scrollIntoViewIfNeeded()
    const before = (await weeks.boundingBox()).y
    await weeks.selectOption('7')
    await expect(rest(page).getByRole('group', { name: 'How did week 6 go?' })).toBeAttached()
    expect(Math.abs((await weeks.boundingBox()).y - before)).toBeLessThan(3)
  })
}

test.describe('320 px wide, a plan under way', () => {
  test.use({ viewport: { width: 320, height: 640 } })
  test('plan check: the questions about past weeks fit a small phone', async ({ page }) => {
    await open(page)
    await page.getByRole('button', { name: 'Try an example plan' }).click()
    await rest(page).getByLabel('Which week starts next?').selectOption('7')
    for (const number of [2, 3, 4, 5]) await week(page, number, 'As in the plan')
    await week(page, 6, 'Something else')
    await rest(page).getByLabel('Your longest run in week 6').fill('6')
    await rest(page).getByLabel('Well again, after being ill or hurt').check()
    await expect(rest(page).locator('.rest-answer h3')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  })
})

const reminder = (page) => rest(page).locator('.reminder')
const fileMade = async (page) => {
  const [file] = await Promise.all([page.waitForEvent('download'), reminder(page).getByRole('button', { name: 'Download the reminder' }).press('Enter')])
  expect(file.suggestedFilename()).toBe('plan-check-reminder.ics')
  return readFile(await file.path(), 'utf8')
}

test.describe('320 px wide, a reminder', () => {
  test.use({ viewport: { width: 320, height: 640 } })
  test('plan check: a kept plan offers a weekly reminder as a calendar file, made in the browser', async ({ page }) => {
    await page.clock.setFixedTime('2026-12-30T10:00:00+01:00')
    await open(page)
    await box(page).fill(UNDERWAY)
    await rest(page).getByLabel('Which week starts next?').selectOption('2')
    await rest(page).getByLabel('Your longest run in the 30 days before week 1').fill('10')
    await week(page, 1, 'As in the plan')
    await rest(page).getByLabel('Well, and nothing hurts').check()
    await expect(rest(page).getByRole('button', { name: 'Keep this plan in this browser' })).toBeVisible()
    await expect(reminder(page)).toHaveCount(0)
    await rest(page).getByRole('button', { name: 'Keep this plan in this browser' }).click()

    // No day is known, so the runner says which day a week ends.
    await expect(reminder(page)).toContainText(/3 reminders, one a week at 19:00, from Sunday,? 3 January to Sunday,? 17 January\./)
    await reminder(page).getByLabel('Your week ends on').selectOption('Saturday')
    const asked = []
    page.on('request', (request) => { if (!request.url().startsWith('blob:')) asked.push(request.url()) })
    const first = await fileMade(page)
    await expect(reminder(page).getByRole('status')).toHaveText('File made. Open it to add it to your calendar.')
    await expect(reminder(page).getByRole('button')).toBeFocused()
    expect(asked).toEqual([])
    expect(first).toContain('\r\nDTSTART:20270102T190000\r\n')
    expect(first).toContain('\r\nRRULE:FREQ=WEEKLY;COUNT=3\r\n')
    expect(first).toContain(`\r\nURL:${new URL(page.url()).origin}/\r\n`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)

    // With the day the plan started there is nothing to choose. After a reload it is still the same event.
    await page.reload()
    await rest(page).getByLabel('Well, and nothing hurts').check()
    await rest(page).getByRole('button', { name: 'Fill in from run files' }).click()
    await rest(page).getByLabel('The day week 1 started').fill('2026-12-22')
    await expect(reminder(page)).toContainText(/from Monday,? 4 January to Monday,? 18 January/)
    await expect(reminder(page).getByRole('combobox')).toHaveCount(0)
    const second = await fileMade(page)
    const uid = /UID:\S+/
    expect(second.match(uid)[0]).toBe(first.match(uid)[0])
    expect(second).toContain('DTSTART:20270104T190000')
    // Nobody is sent a distance to run while something hurts, and no reminder either.
    await rest(page).getByLabel('Still ill, or something hurts').check()
    await expect(reminder(page)).toHaveCount(0)
  })
})

test('plan check: “m” is asked about once', async ({ page }) => {
  await open(page)
  await box(page).fill('Week 1: Tue 3 m run, Sat 5 m run\nWeek 2: Sat 9 m run\nWeek 3: Sat 4 m run')
  await longest(page).fill('5')
  await expect(answer(page)).toHaveText('Does “m” mean miles here?')
  await page.getByLabel('Miles').check()
  await when(page).getByLabel('Up to 7 days before').check()
  await expect(answer(page)).toHaveText('One run to look at: week 2, Saturday, 9.0 mi.')
})

test('plan check: on a phone the box says that the answer is there, and goes to it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await box(page).fill(CLUB)
  const see = page.locator('.see-answer')
  await expect(see).toHaveCount(0)
  await ranLast(page, '5')
  await expect(see).toContainText('Look at this run first: week 1, Sunday, 6.0 km.')
  const before = await page.evaluate(() => window.scrollY)
  await page.waitForTimeout(200)
  expect(await page.evaluate(() => window.scrollY), 'nothing scrolls by itself').toBe(before)
  // Everything that is folded says how many are in it.
  for (const label of [/^\d+ other runs past the guide, by size$/, /^The \d+ runs that would change$/, /^See or change all 47 runs$|^See or change all 48 runs$/]) await expect(page.locator('summary', { hasText: label })).toHaveCount(1)
  // From the last thing typed to the answer is less than one screen.
  const typed = await when(page).boundingBox()
  expect((await answer(page).boundingBox()).y - typed.y - typed.height).toBeLessThan(844)
  await see.getByRole('button', { name: 'See the answer' }).press('Enter')
  await expect(answer(page)).toBeFocused()
  await expect(answer(page)).toBeInViewport({ ratio: 1 })
  // On a desk the two stand side by side.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(see).toBeHidden()
  expect(await page.locator('.plan-entry').evaluate((node) => node.scrollHeight - node.clientHeight), 'nothing scrolls inside the box for the plan').toBe(0)
})

// 16 weeks to a half marathon, as a club sends them: eight runs are past the guide for somebody who starts at 5 km.
const CLUB = [6, 7, 8, 6, 9, 10, 12, 8, 13, 14, 16, 10, 18, 14, 10].map((km, i) => `Week ${i + 1}: Tue 4 km, Thu 5 km, Sun ${km} km`).join('\n') + '\nWeek 16: Tue 4 km, Sun 21.1 km race'

for (const size of [{ width: 360, height: 740 }, { width: 1440, height: 900 }]) {
  test.describe(`${size.width} by ${size.height}`, () => {
    test.use({ viewport: size })
    test('plan check: the run to look at first, with its size, fits one screen, and the cost stands before the changed plan', async ({ page }) => {
      await open(page)
      await box(page).fill(CLUB)
      await ranLast(page, '5')
      await expect(answer(page)).toHaveText('Look at this run first: week 1, Sunday, 6.0 km.')
      const top = await page.locator('.card.answer').boundingBox()
      const end = await page.locator('.first-jump').boundingBox()
      expect(end.y + end.height - top.y).toBeLessThan(size.height)
      const cost = page.locator('.plan-cost')
      const [said, copy] = await Promise.all([cost.getByText('Your longest run before the race goes from').boundingBox(), page.locator('.plan-take').getByRole('button', { name: 'Copy the changed plan' }).boundingBox()])
      expect(said.y).toBeLessThan(copy.y)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
    })
  })
}

test('plan check: an old longest run does not count past its 30 days, here or in a plan under way', async ({ page }) => {
  await open(page)
  await box(page).fill('Week 1: Tue 5 km, Sun 6 km\nWeek 2: Tue 5 km, Sun 6 km\nWeek 3: Tue 5 km, Sun 6 km\nWeek 4: Tue 5 km, Sun 6 km\nWeek 5: Tue 22 km, Sun 12 km\nWeek 6: Sun 10 km')
  await longest(page).fill('20')
  await expect(answer(page)).toHaveText('The result comes after one more answer: how long before the plan was your longest run?')
  await when(page).getByLabel('15 to 21 days before').check()
  await expect(answer(page)).toHaveText('One run to look at: week 5, Tuesday, 22.0 km.')
  // Another distance is another run: its day is asked for again.
  await longest(page).fill('19')
  await expect(answer(page)).toHaveText('The result comes after one more answer: how long before the plan was your longest run?')

  await rest(page).getByLabel('Which week starts next?').selectOption('5')
  await rest(page).getByLabel('Your longest run in the 30 days before week 1').fill('20')
  for (const number of [1, 2, 3, 4]) await week(page, number, 'As in the plan')
  await rest(page).getByLabel('Well, and nothing hurts').check()
  await expect(rest(page).getByText(/Carry on/)).toHaveCount(0)
  await rest(page).getByRole('group', { name: 'How long before week 1 was that run?' }).getByLabel('Longer before').check()
  await expect(rest(page).getByText('Week 5, Tuesday: 6.6 km, not 22.0 km')).toBeVisible()
})

test('plan check: a page heading hides no jump, and a plan with no usable distance says why', async ({ page }) => {
  await open(page)
  await longest(page).fill('11')
  const plan = 'City Half Marathon 2027\nWeek 5\nSun 11 km\nCity Half Marathon 2027\nWeek 6\nSun 19 km\nWeek 7\nSun 12 km'
  await box(page).fill(plan)
  await when(page).getByLabel('Up to 7 days before').check()
  await expect(answer(page)).toHaveText('One run to look at: week 6, Sunday, 19.0 km.')

  await box(page).fill(`${plan}\n${plan}`)
  await page.getByRole('button', { name: 'Keep one of them' }).click()
  await expect(box(page)).toHaveValue(plan)
  await expect(box(page)).toBeFocused()

  await box(page).fill('Mon Easy Run 35:00\nWed 40 min jog\nSun Long Run 1:20:00')
  await expect(answer(page)).toHaveText('This plan is in minutes, and the check needs distances.')
  await box(page).fill('Athlete\tMon\tWed\tSat\nAsha\t5\t8\t16\nBen\t6\t10\t22')
  await expect(answer(page)).toHaveText('There are plans for more than one person or group here.')
})

test('plan check: calendar text pasted into the box becomes the lines of a plan, and none of it is cut', async ({ page }) => {
  await open(page)
  await longest(page).fill('11')
  const day = (n) => new Date(Date.UTC(2027, 0, 4 + n)).toISOString().slice(0, 10)
  const events = Array.from({ length: 80 }, (_, i) => `BEGIN:VEVENT\r\nUID:${'x'.repeat(200)}${i}\r\nDTSTART;VALUE=DATE:${day(i).replaceAll('-', '')}\r\nSUMMARY:Run ${i === 79 ? 19 : 5} km\r\nEND:VEVENT\r\n`)
  await box(page).focus()
  await pasteInto(page, `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join('')}END:VCALENDAR`)
  await expect(box(page)).toHaveValue(new RegExp(`^${day(0)}: Run 5 km\\n[\\s\\S]*${day(79)}: Run 19 km$`))
  await expect(page.getByText('80 events read from the calendar.')).toBeVisible()
  await expect(page.getByRole('heading', { name: /^80 runs read/ })).toBeVisible()
})
