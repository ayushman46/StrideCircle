import { makeFit, makeTcx, makeZip } from '../providers/helpers.js'
import { listen } from './support/asked.js'
import { expect, test } from './support/fixtures.js'
import { heading } from './support/steps.js'

// The page for a runner's own files. Every run and file here is invented.
test.use({ siteEnv: { STORE: 'sample' } })

const ago = (days, hour = 7) => new Date(Date.UTC(2026, 11, 30 - days, hour)).toISOString()
const file = (name, content) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) })
const FILES = () => [
  file('long.fit', makeFit({ start: ago(12), seconds: 3900, speed: 3, pauses: [[1800, 1900]], offsetMin: 60 })),
  file('tempo.zip', makeZip({ 'tempo.fit': makeFit({ start: ago(9), seconds: 1900, speed: 3.5, hr: 171, offsetMin: 60, pauses: [[600, 690]] }) })),
  file('easy.tcx', makeTcx({ start: ago(3), seconds: 2400, speed: 2.8 })),
]
const LIMIT = 'Up to 12.5 km is a sensible limit today.' // 3,800 seconds at 3 m/s is 11.4 km
const ANY_FIGURE = /\d ?km\b|\d+:\d\d/
const main = (page) => page.getByRole('main')
const well = (page) => page.getByLabel('Well, and nothing hurts')
const stored = (page) => page.evaluate(() => localStorage.getItem('stride-runs'))

async function open(page) {
  await page.clock.setFixedTime('2026-12-30T10:00:00+01:00')
  await page.goto('/my-runs')
  await expect(heading(page)).toHaveText('Your own runs, from your own files')
}
// Just after a link was pressed the page before it still stands there, on a slow machine for longer. So both of these fit one
// page alone: Plan check has a file box too, and "What does your plan say today?" here has "your plan" in it.
const choose = (page, files) => page.locator('.my-runs-page input[type=file]').setInputFiles(files)
const plan = (page) => page.getByLabel('Your plan', { exact: true })
async function read(page, files = FILES()) {
  await open(page)
  await choose(page, files)
  await expect(page.getByText('How are you now?')).toBeVisible()
}

test('your own runs: the answers come after the question, and nothing read from a file is sent or kept', async ({ page, context }) => {
  await open(page)
  await expect(page.getByText('How are you now?')).toHaveCount(0)
  const asked = listen(page)
  const cookies = JSON.stringify(await context.cookies())

  await choose(page, FILES())
  await expect(page.getByText('3 runs, from 18 December 2026 to 27 December 2026.')).toBeVisible()
  await expect(page.getByText('Your answers come after this one.')).toBeVisible()
  expect(await main(page).innerText()).not.toMatch(ANY_FIGURE)

  await well(page).check()
  await expect(page.getByRole('heading', { name: LIMIT })).toBeVisible()
  await expect(page.getByText('Your longest run of the last 30 days is in the file long.fit.')).toBeVisible()
  await expect(page.getByText(/^Your longest run in the last 30\sdays was 11\.4\skm on\s18\sDec/)).toBeVisible()
  await page.getByLabel('What does your plan say today?').fill('14')
  await expect(page.locator('.verdict.over')).toContainText('Past the limit: 23% longer than your longest recent run.')
  await expect(page.getByRole('heading', { name: /^Your best 5 km without stopping is \d\d:\d\d$/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /^A 10 km race/ })).toBeVisible()
  await page.getByLabel('5K', { exact: true }).check()
  await expect(page.getByRole('heading', { name: /^A 5 km race/ })).toBeVisible()
  await expect(page.getByText('So this range makes no allowance for heat.')).toBeVisible()

  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0)
  expect(await page.evaluate(() => JSON.stringify(window.history.state) ?? '')).not.toMatch(/2026|distance/)
  expect(JSON.stringify(await context.cookies())).toBe(cookies)
  expect(page.url()).toMatch(/\/my-runs$/)
  expect(asked.filter((line) => !/^GET \/assets\/[\w.-]+\.(js|css|woff2)$/.test(line)), 'the scripts that read files, and nothing else').toEqual([])
  expect(asked.length).toBeGreaterThan(0)
})

test('your own runs: ill or in pain takes every distance and time away, and the answer is not kept', async ({ page }) => {
  await read(page)
  await well(page).check()
  await expect(page.getByRole('heading', { name: LIMIT })).toBeVisible()
  await page.getByLabel('Still ill, or something hurts').check()
  await expect(page.getByRole('heading', { name: 'No distances while you are ill or something hurts.' })).toBeVisible()
  await expect(main(page).getByText('stop running and get medical help now').first()).toBeVisible()
  expect(await main(page).innerText()).not.toMatch(ANY_FIGURE)
  await expect(page.getByRole('link', { name: /Open Plan check/ })).toHaveCount(0)
  await page.getByLabel('Well again, after being ill or hurt').check()
  await expect(page.getByText('After being ill or hurt, begin with a short, easy run.')).toBeVisible()
  // Another page and back: the runs are there, the answer about health is asked again.
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click()
  await expect(heading(page)).toHaveText('Privacy')
  await page.goBack()
  await expect(page.getByText(/^3 runs, from/)).toBeVisible()
  await expect(page.getByLabel('Well again, after being ill or hurt')).not.toBeChecked()
  expect(await main(page).innerText()).not.toMatch(ANY_FIGURE)
})

// Words that come onto the page together with their live region are often not read out.
test('your own runs: a screen reader is told each answer', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    window.before = [...document.querySelectorAll('.my-runs-page [role=status].visually-hidden')]
  })
  const said = () => page.evaluate(() => window.before.filter((node) => node.isConnected).map((node) => node.textContent).join(' '))
  await choose(page, FILES())
  await well(page).check()
  await expect.poll(async () => (await said()).trim()).toBe(LIMIT)
  await page.getByLabel('Still ill, or something hurts').check()
  expect(await page.locator('.my-runs-page').evaluate((node) => node.textContent)).not.toMatch(ANY_FIGURE)
  await expect.poll(said).toContain('No distances while you are ill or something hurts. If you have chest pain')
})

for (const [name, said, notice] of [
  ['to stop', { pain: 0, area: 'chest' }, '.stop-notice'],
  ['not to run for a while', { pain: 3, area: 'knee' }, '.notice.care'],
]) {
  test(`your own runs: a sample runner who was told ${name} gets no distance here`, async ({ page }) => {
    await open(page)
    await page.evaluate(async (checkIn) => {
      const post = (path, body) => fetch(`/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      await post('/demo', {})
      const answer = await post('/checkins', { runId: null, ...checkIn })
      if (!answer.ok) throw new Error(await answer.text())
    }, said)
    await page.goto('/my-runs')
    await expect(page.locator(`.my-runs-page ${notice}`)).toBeVisible()
    await expect(page.locator('input[type=file]')).toHaveCount(0)
    await expect(page.locator('.my-runs-page')).not.toContainText(ANY_FIGURE)
  })
}

test('your own runs: wrong files are named with the reason', async ({ page }) => {
  await open(page)
  await choose(page, [file('notes.pdf', '%PDF-1.4'), file('ride.fit', makeFit({ sport: 2 })), file('cut.fit', makeFit().subarray(0, 300)), file('empty.gpx', '')])
  await expect(page.getByText('We found no run in these files.')).toBeVisible()
  await expect(page.locator('.files-skipped li')).toHaveText([/^notes\.pdf: This is not a run file/, /^ride\.fit: This is not a run\./, /^cut\.fit: /, /^empty\.gpx: This file is empty/])
  await expect(page.getByText('How are you now?')).toHaveCount(0)
  await expect(page.getByLabel('Keep on this device')).toHaveCount(0)
  await choose(page, FILES())
  await expect(page.getByText(/^3 runs, from/)).toBeVisible()
  await page.getByRole('button', { name: 'Remove' }).click()
  await expect(page.locator('.files-skipped')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Choose files' })).toBeFocused()
})

test('your own runs: a GPX file gives a distance, and the page says why it gives no times', async ({ page }) => {
  const gpx = `<?xml version="1.0"?><gpx creator="Invented" version="1.1"><trk><type>running</type><trkseg>${Array.from({ length: 201 }, (_, i) =>
    `<trkpt lat="${(-40 + (i * 30) / 111_195).toFixed(7)}" lon="-20"><time>${new Date(Date.parse(ago(4)) + i * 10_000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`
  await read(page, [file('run.gpx', gpx)])
  await well(page).check()
  await expect(page.getByRole('heading', { name: /^Up to 6\.\d km is a sensible limit today\.$/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No records and no race range from these files' })).toBeVisible()
  await expect(page.getByText('1 distance was worked out from the points of a GPX file')).toBeVisible()
  expect(await main(page).innerText()).not.toMatch(/\d+:\d\d/)
})

test('your own runs: 200 files', async ({ page }) => {
  test.slow()
  const many = Array.from({ length: 200 }, (_, i) => file(`run-${i}.tcx`, makeTcx({ start: ago(i + 1), seconds: 1800 + (i % 7) * 120, speed: 2.8 + (i % 5) * 0.1, every: 10 })))
  await read(page, many)
  await expect(page.getByText(/^200 runs, from/)).toBeVisible({ timeout: 60_000 })
  await well(page).check()
  await expect(page.getByRole('heading', { name: /is a sensible limit today\.$/ })).toBeVisible()
  await page.getByLabel('Keep on this device').check()
  expect(JSON.parse(await stored(page)).runs).toHaveLength(200)
})

test('your own runs: kept when asked, without a place or a heart rate, and taken away again', async ({ page }) => {
  await read(page)
  const box = page.getByLabel('Keep on this device')
  await expect(box).not.toBeChecked()
  await box.check()
  const held = await stored(page)
  expect(JSON.parse(held).runs).toHaveLength(3)
  expect(held).not.toMatch(/\.fit|\.tcx|\.zip|lat|lon|hr|heart|12\.97|77\.59/i)
  await page.reload()
  await expect(page.getByText(/^3 runs, from/)).toBeVisible()
  await expect(box).toBeChecked()
  await well(page).check()
  await expect(page.getByRole('heading', { name: LIMIT })).toBeVisible()
  await expect(page.getByText('Your longest run of the last 30 days was kept on this device.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'For a race range, choose your files again' })).toBeVisible()
  await choose(page, FILES())
  await expect(page.getByRole('heading', { name: /^A 10 km race/ })).toBeVisible()
  await expect(page.getByText(/^3 runs, from/)).toBeVisible()
  await box.uncheck()
  expect(await stored(page)).toBeNull()
  await box.check()
  await page.getByRole('button', { name: 'Remove' }).click()
  expect(await stored(page)).toBeNull()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Choose files' })).toBeVisible()
  await expect(page.getByText('How are you now?')).toHaveCount(0)
})

test('your own runs: a browser that keeps nothing says so', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError') }
  })
  await read(page)
  await page.getByLabel('Keep on this device').click()
  await expect(page.getByRole('alert').filter({ hasText: 'This browser did not let us keep the runs' })).toBeVisible()
  await expect(page.getByLabel('Keep on this device')).not.toBeChecked()
})

test('your own runs: Plan check takes them over, and gives them back up', async ({ page }) => {
  await read(page)
  await well(page).check()
  await page.getByRole('link', { name: 'Open Plan check with these runs' }).click()
  await expect(heading(page)).toHaveText('Check a plan before you run it')
  await plan(page).fill('Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: Tue 5 km, Sun 12 km\nWeek 4: Tue 5 km, Sun 13 km')
  const longest = page.getByLabel('Your longest run in the past 30 days')
  await expect(longest).toHaveValue('11.4')
  await expect(page.getByText('From your own runs. Change it if it is wrong.')).toBeVisible()
  const rest = page.locator('.plan-rest')
  await rest.getByLabel('Which week starts next?').selectOption('4')
  await rest.getByLabel('The day week 1 started').fill('2026-12-07')
  await expect(rest.getByLabel('Your longest run in week 2')).toHaveValue('11.4')
  await rest.getByRole('button', { name: 'Remove the files' }).click()
  await expect(rest.getByLabel('Your longest run in week 2')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.length)).toBe(0)
  await page.goBack()
  await expect(page.getByText(/^3 runs, from/)).toBeVisible()
})

test('your own runs: sent to Plan check they come before a longest run typed earlier, and what is typed after that stays', async ({ page }) => {
  await page.clock.setFixedTime('2026-12-30T10:00:00+01:00')
  await page.goto('/plan-check')
  await plan(page).fill('Week 1: Sun 10 km\nWeek 2: Sun 11 km')
  const longest = page.getByLabel('Your longest run in the past 30 days')
  await longest.fill('25')
  await page.getByRole('contentinfo').getByRole('link', { name: 'Your own runs' }).click()
  await choose(page, FILES())
  await well(page).check()
  await page.getByRole('link', { name: 'Open Plan check with these runs' }).click()
  await expect(plan(page)).toHaveValue(/^Week 1: Sun 10 km/)
  await expect(longest).toHaveValue('11.4')
  await longest.fill('12')
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click()
  await expect(heading(page)).toHaveText('Privacy')
  await page.goBack()
  await expect(longest).toHaveValue('12')
})

test('your own runs: an answer given while more files are read stands, and stays where it was', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await read(page)
  // Chromium and Firefox hold a page still when something above it grows. Safari may not, so here none does.
  await page.evaluate(() => [...document.styleSheets].find((sheet) => sheet.cssRules.length).insertRule('* { overflow-anchor: none !important }', 0))
  let go
  const held = new Promise((resolve) => { go = resolve })
  await page.route(/\/assets\/worker-[\w-]+\.js/, async (route) => {
    await held
    await route.continue()
  })
  await choose(page, [easy(5), file('notes.pdf', '%PDF')])
  await expect(page.getByText('Reading 2 files…')).toBeVisible()
  await well(page).check()
  const top = async () => Math.round((await well(page).boundingBox()).y)
  const was = await top()
  go()
  await expect(page.getByText(/^4 runs, from/)).toBeAttached()
  await expect(well(page)).toBeChecked()
  expect(Math.abs((await top()) - was)).toBeLessThan(3)
  await expect(page.getByRole('heading', { name: LIMIT })).toBeAttached()
})

test('your own runs: the day of the longest run answers for a plan with dates, and is named for one without', async ({ page }) => {
  await read(page)
  await well(page).check()
  await page.getByRole('link', { name: 'Open Plan check with these runs' }).click()
  const asked = page.getByRole('group', { name: 'How long before the plan was that run?' })
  const weeks = (names) => names.map((name, i) => `${name}: 5 km, 5 km, ${[6, 6, 12][i]} km`).join('\n')
  await plan(page).fill(weeks(['Week 1', 'Week 2', 'Week 3']))
  await expect(asked.getByText(/It was on .*18.Dec/)).toBeVisible()
  await expect(asked.getByRole('radio', { checked: true })).toHaveCount(0)
  await plan(page).fill('2027-01-04 5 km\n2027-01-10 6 km\n2027-01-17 6 km\n2027-01-24 12 km')
  await expect(asked.getByLabel('15 to 21 days before')).toBeChecked()
})

test('your own runs: a recording too fast to place counts once the runner says it was a race', async ({ page }) => {
  await read(page, [file('quick.tcx', makeTcx({ start: ago(4), seconds: 1500, speed: 5.9 })), file('easy.tcx', makeTcx({ start: ago(8), seconds: 2000, speed: 2.8 }))])
  await well(page).check()
  await expect(page.getByRole('heading', { name: 'Up to 6.1 km is a sensible limit today.' })).toBeVisible()
  await page.locator('summary', { hasText: /8\.\d\skm/ }).click()
  await page.getByLabel('This was a race').check()
  await expect(page.getByRole('heading', { name: 'Up to 6.1 km is a sensible limit today.' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /^You took a big step in the last 7\sdays\. Keep today easy, and well inside [89]\.\d\skm\.$/ })).toBeVisible()
  await expect(page.getByLabel('This was a race')).toBeChecked()
})

test('your own runs: the invented runs, for a look', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Try it with invented runs' }).click()
  await expect(page.getByText('These are the runs of an invented runner.')).toBeVisible()
  await expect(page.getByLabel('Keep on this device')).toHaveCount(0)
  await well(page).check()
  await expect(page.getByRole('heading', { name: 'Up to 11.4 km is a sensible limit today.' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Open Plan check/ })).toHaveCount(0)
  await choose(page, FILES())
  await expect(page.getByText(/^3 runs, from/)).toBeVisible()
})

test('your own runs: ways in from the front page and from linking', async ({ page }) => {
  await page.goto('/connect')
  await expect(page.getByText('Linking is not open yet. Your watch’s app can export your runs as files.')).toBeVisible()
  await page.getByRole('link', { name: 'Open your own runs' }).click()
  await expect(page).toHaveTitle('Your own runs | Stride Circle')
  await page.goto('/')
  await page.getByRole('link', { name: 'Use files from your watch' }).click()
  await expect(heading(page)).toHaveText('Your own runs, from your own files')
})

test('your own runs: with the keyboard alone', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari moves to buttons with Option and Tab')
  // Heard from the start: a chooser that opens just after somebody begins to listen can be missed.
  page.on('filechooser', () => {})
  await open(page)
  const to = async (target) => {
    for (let i = 0; i < 40 && !(await target.evaluate((node) => node === document.activeElement)); i++) await page.keyboard.press('Tab')
    await expect(target).toBeFocused()
  }
  await to(page.getByRole('button', { name: 'Choose files' }))
  const picker = page.waitForEvent('filechooser')
  await page.keyboard.press('Enter')
  await (await picker).setFiles(FILES())
  await expect(page.getByText(/^3 runs, from/)).toBeVisible()
  await to(page.getByLabel('Keep on this device'))
  await page.keyboard.press('Space')
  expect(await stored(page)).not.toBeNull()
  await to(well(page))
  await page.keyboard.press('Space')
  await expect(page.getByRole('heading', { name: LIMIT })).toBeVisible()
  await to(page.getByLabel('What does your plan say today?'))
  await page.keyboard.type('9')
  await expect(page.locator('.verdict')).toContainText('Inside the limit')
})

for (const big of [false, true]) {
  test(`your own runs: a phone 320 px wide${big ? ', text at twice the size' : ''}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await open(page)
    if (big) await page.evaluate(() => [...document.styleSheets].find((sheet) => sheet.cssRules.length).insertRule('html { font-size: 200% !important }', 0))
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(await fits()).toBe(0)
    await choose(page, [...FILES(), file(`${'long-name-without-a-place-to-break'.repeat(4)}.pdf`, '%PDF')])
    await well(page).check()
    await page.getByLabel('What does your plan say today?').fill('22.75')
    await page.evaluate(() => document.querySelectorAll('details').forEach((node) => { node.open = true }))
    expect(await fits()).toBe(0)
    const small = await page.locator('.my-runs-page').evaluate((node) => [...node.querySelectorAll('button, summary, label.check, label.choice, a.text-link')]
      .map((item) => [item.textContent.trim(), Math.round(item.getBoundingClientRect().height)]).filter(([, height]) => height < 44))
    expect(small).toEqual([])
  })
}

const PLAN = 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 5 km, Sun 11 km\nWeek 3: Tue 5 km, Sun 12 km\nWeek 4: Tue 5 km, Sun 13 km'
const easy = (days, name = `easy${days}.fit`) => file(name, makeFit({ start: ago(days), seconds: 2400, speed: 2.8, offsetMin: 60 }))
const footer = (page, name) => page.getByRole('contentinfo').getByRole('link', { name }).click()
/** Six easy runs and a ride of 40.5 km that was saved as a run. */
const WITH_RIDE = () => [...[3, 6, 9, 12, 15, 18].map((days) => easy(days)), file('ride.fit', makeFit({ start: ago(20), seconds: 6000, speed: 6.75, offsetMin: 60 }))]

test('your own runs: a recording that is left out does not reach Plan check, sent there or opened there', async ({ page }) => {
  await read(page, WITH_RIDE())
  await well(page).check()
  await expect(page.locator('summary', { hasText: /40\.5\skm/ })).toBeVisible()
  await page.getByRole('link', { name: 'Open Plan check with these runs' }).click()
  const rest = page.locator('.plan-rest')
  const fill = async () => {
    await rest.getByLabel('Which week starts next?').selectOption('4')
    await rest.getByLabel('The day week 1 started').fill('2026-12-07')
  }
  await plan(page).fill(PLAN)
  await fill()
  await expect(rest.getByLabel('Your longest run in week 1')).toHaveValue('6.72')
  await expect(rest.getByText(/40\.5/)).toHaveCount(0)

  await page.reload()
  await plan(page).fill(PLAN)
  await rest.getByLabel('Which week starts next?').selectOption('4')
  await rest.getByRole('button', { name: 'Fill in from run files' }).click()
  await page.locator('.from-files input[type=file]').setInputFiles(WITH_RIDE())
  await rest.getByLabel('The day week 1 started').fill('2026-12-07')
  await expect(rest.getByLabel('Your longest run in week 1')).toHaveValue('6.72')
  await expect(rest.getByText('7 runs read. 1 does not look like yours and was left out.')).toBeVisible()
  await rest.locator('summary', { hasText: /40\.5\skm/ }).click()
  await expect(rest.getByLabel('This was a race')).not.toBeChecked()
})

test('your own runs: ill here holds on a Plan check that was open before, until something else is said', async ({ page }) => {
  await read(page)
  await well(page).check()
  await page.getByRole('link', { name: 'Open Plan check with these runs' }).click()
  await plan(page).fill(PLAN)
  await expect(page.getByLabel('Your longest run in the past 30 days')).toHaveValue('11.4')
  await page.goBack()
  await expect(heading(page)).toHaveText('Your own runs, from your own files')
  await page.getByLabel('Still ill, or something hurts').check()
  await footer(page, 'Plan check')
  await expect(page.getByRole('heading', { name: 'No distances while you are ill or something hurts.' })).toBeVisible()
  expect(await main(page).innerText()).not.toMatch(ANY_FIGURE)
  await footer(page, 'Privacy')
  await expect(heading(page)).toHaveText('Privacy')
  await page.goBack()
  await expect(page.getByLabel('Still ill, or something hurts')).toBeChecked()
  expect(await main(page).innerText()).not.toMatch(ANY_FIGURE)
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0)
  await well(page).click() // the question goes with the answer
  await expect(plan(page)).toBeFocused()
  await expect(plan(page)).toHaveValue(PLAN)
  await expect(page.getByLabel('Your longest run in the past 30 days')).toHaveValue('11.4')
})

test('your own runs: of too many files the newest are read, and nothing is said about the days that are missing', async ({ page }) => {
  test.slow()
  const small = (days, i) => [`${String(i).padStart(3, '0')}.fit`, makeFit({ start: ago(days), seconds: 300, speed: 2.8, offsetMin: 60 })]
  await open(page)
  await choose(page, file('all.zip', makeZip(Object.fromEntries(Array.from({ length: 510 }, (_, i) => small(512 - i, i))))))
  await expect(page.getByText(/^500 runs, from .* to 27 December 2026\./)).toBeVisible({ timeout: 90_000 })
  await expect(page.getByText('We read 500 files of each choice, the newest first.')).toBeVisible()
  await well(page).check()
  await expect(page.getByText('These answers may be incomplete.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'The longest recent run we know of is 0.84 km.' })).toBeVisible()

  await page.getByRole('button', { name: 'Remove' }).click()
  await choose(page, [easy(50), file('cut.fit', makeFit({ start: ago(2) }).subarray(0, 4000))])
  await well(page).check()
  await expect(page.getByRole('heading', { name: 'We found no run from the last 30 days in your files that we can count.' })).toBeVisible()
  await expect(page.getByText('These answers may be incomplete.')).toBeVisible()
  await expect(main(page)).not.toContainText('you have no runs')
})

test('your own runs: Remove also clears what Plan check holds', async ({ page }) => {
  await read(page)
  await well(page).check()
  await page.getByRole('link', { name: 'Open Plan check with these runs' }).click()
  await plan(page).fill(PLAN)
  const rest = page.locator('.plan-rest')
  await rest.getByLabel('Which week starts next?').selectOption('4')
  await rest.getByLabel('The day week 1 started').fill('2026-12-07')
  await expect(rest.getByLabel('Your longest run in week 2')).toHaveValue('11.4')
  await footer(page, 'Your own runs')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await footer(page, 'Plan check')
  await expect(plan(page)).toHaveValue(PLAN)
  await expect(rest.getByLabel('Your longest run in week 2')).toHaveCount(0)
  await rest.getByLabel('Which week starts next?').selectOption('')
  await expect(page.getByLabel('Your longest run in the past 30 days')).toHaveValue('')
})

test('your own runs: two tabs lose no run, and Remove in one is not undone by the other', async ({ page, context }) => {
  await read(page, [easy(3)])
  await page.getByLabel('Keep on this device').check()
  const second = await context.newPage()
  await open(second)
  await expect(second.getByText(/^1 run, on/)).toBeVisible()
  await choose(second, easy(6))
  await expect(second.getByText(/^2 runs, from/)).toBeVisible()
  await expect(page.getByText(/^2 runs, from/)).toBeVisible()
  await choose(page, easy(9))
  await expect(page.getByText(/^3 runs, from/)).toBeVisible()
  await expect(second.getByText(/^3 runs, from/)).toBeVisible()
  expect(JSON.parse(await stored(page)).runs).toHaveLength(3)

  await second.getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText(/^3 runs, from/)).toHaveCount(0)
  await choose(page, easy(12))
  await expect(page.getByText(/^1 run, on/)).toBeVisible()
  await expect(page.getByLabel('Keep on this device')).not.toBeChecked()
  expect(await stored(page)).toBeNull()
})

test('your own runs: the activity list of Garmin Connect, once the unit is said', async ({ page }) => {
  const list = `Activity Type,Date,Favorite,Title,Distance,Calories,Time\nRunning,2026-12-20 07:30:00,false,"Invented","10.08","512","01:45:00"\nCycling,2026-12-21 07:30:00,false,"Invented","40.00","900","01:30:00"\n`
  await open(page)
  await choose(page, file('Activities.csv', list))
  const asked = page.getByRole('group', { name: 'The distances in Activities.csv' })
  await expect(asked.getByText('The longest run in it says 10.08')).toBeVisible()
  await expect(page.getByText('How are you now?')).toHaveCount(0)
  await asked.getByRole('button', { name: 'Miles' }).click()
  await expect(asked).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add more files' })).toBeFocused()
  await well(page).check()
  await expect(page.getByRole('heading', { name: 'Up to 17.8 km is a sensible limit today.' })).toBeVisible()
})

test('your own runs: a file with no sport counts once the runner says it was a run', async ({ page }) => {
  await open(page)
  await choose(page, [file('one.tcx', makeTcx({ start: ago(4), seconds: 2400, speed: 2.8, sport: 'Other' })), file('two.tcx', makeTcx({ start: ago(6), seconds: 2400, speed: 2.9, sport: 'Other' }))])
  await expect(page.getByRole('button', { name: 'Choose files' })).toBeVisible()
  await page.getByRole('button', { name: /^It was a run\s*: one\.tcx$/ }).click()
  await well(page).check()
  await expect(page.getByText('These answers may be incomplete.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Up to 7.3 km is a sensible limit today.' })).toBeVisible()
  await page.getByRole('button', { name: /^It was a run/ }).click()
  await expect(page.getByText('These answers may be incomplete.')).toHaveCount(0)
  await expect(page.getByText(/^2 runs, from/)).toBeVisible()
})
