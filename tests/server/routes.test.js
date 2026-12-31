import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { runDay } from '../../shared/engine/format.js'
import { createBrowser, createTestApp, NOW, providerError, send, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'
import { inventRunner, storeRunner } from './helpers/runners.js'

const daysAgo = (days, fields = {}) =>
  makeRun({ providerRunId: `d${days}`, startAt: new Date(Date.parse(NOW) - days * 86_400_000).toISOString(), ...fields })
const NOBODY = '00000000-0000-4000-8000-000000000000'
const PROFILE = {
  declaredLongestKm: null, declaredLongestAt: null, declaredRace: null, pastInjuries: [], goalDistanceM: null, planWanted: false,
}

describe('today and the other answers', () => {
  it('returns the four parts of today and counts one visit a day', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [daysAgo(1), daysAgo(3), daysAgo(5, { distanceM: 9000 }), daysAgo(8)] })
    const { json } = await browser.get('/today?plannedKm=12')
    assert.equal(json.safe.limitKm, 9.9)
    assert.equal(json.safe.planned.km, 12)
    assert.equal(json.safe.planned.level, 'far_over')
    assert.ok(json.weekly.headline)
    assert.equal(json.pain.status, 'none')
    assert.equal(json.lastRun.run.providerRunId, 'd1')
    assert.ok(json.lastRun.explanation.verdict)
    assert.equal(json.lastRun.checkedIn, false)
    assert.deepEqual(json.sync, { lastSyncAt: NOW })
    await browser.get('/today')
    const { user } = await browser.me()
    assert.deepEqual(await app.store.listVisits(user.id), ['2026-12-30'])
    for (const bad of ['abc', '-1', '0', '1000', 'Infinity']) assert.equal((await browser.get(`/today?plannedKm=${bad}`)).status, 400)
    assert.equal((await browser.get('/today?plannedKm=')).status, 200)
  })

  it('works for a runner with nothing yet', async () => {
    const browser = await signedIn(createTestApp(), { runs: [] })
    const { json } = await browser.get('/today')
    assert.equal(json.safe.status, 'needs_input')
    assert.equal(json.lastRun, null)
    assert.deepEqual((await browser.get('/records')).json.records, [])
    assert.equal((await browser.get('/race?distanceM=5000')).json.race.status, 'needs_input')
    assert.ok((await browser.get('/plan')).json.plan.days)
  })

  it('merges the same run from two brands before answering', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [daysAgo(1)] })
    app.brands.polar.state.runs = [daysAgo(1, { providerRunId: 'p1', distanceM: 8050, detail: 'summary', efforts: [], splits: [] })]
    await browser.link('polar')
    const { user } = await browser.me()
    assert.equal((await app.store.listRuns(user.id)).length, 2)
    const { runs } = (await browser.get('/runs')).json
    assert.equal(runs.length, 1)
    assert.equal(runs[0].provider, 'coros')
  })

  it('counts a visit on any page, once a day, and never breaks on it', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const { user } = await browser.me()
    await browser.me()
    assert.deepEqual(await app.store.listVisits(user.id), ['2026-12-30'])
    app.clock.now = '2027-01-01T10:00:00.000Z'
    assert.ok((await browser.get('/me')).headers['set-cookie'])
    assert.deepEqual(await app.store.listVisits(user.id), ['2026-12-30', '2027-01-01'])
    app.store.markVisit = async () => { throw new Error('database') }
    assert.equal((await browser.me()).user.id, user.id)
    assert.equal((await createBrowser(app).me()).user, null)
  })

  it('slows down somebody hammering the public figure', async () => {
    const visitor = createBrowser(createTestApp())
    for (let i = 0; i < 60; i += 1) assert.equal((await visitor.get('/accuracy')).status, 200)
    const response = await visitor.get('/accuracy')
    assert.deepEqual([response.status, response.headers['cache-control']], [429, 'no-store'])
  })

  it('adds the public figure up once for everybody who asks within ten minutes', async () => {
    const app = createTestApp()
    let sums = 0
    app.store.accuracySummary = async () => {
      sums += 1
      return { races: 20, inside: 16, runners: 10 }
    }
    const answers = await Promise.all(Array.from({ length: 30 }, () => createBrowser(app).get('/accuracy')))
    assert.ok(answers.every((answer) => answer.status === 200 && answer.json.races === 20))
    assert.equal(answers[0].headers['cache-control'], 'public, max-age=300, s-maxage=3600')
    assert.equal(sums, 1)
    app.clock.now = '2026-12-30T10:09:59.000Z'
    await createBrowser(app).get('/accuracy')
    assert.equal(sums, 1)
    app.clock.now = '2026-12-30T10:10:00.000Z'
    await createBrowser(app).get('/accuracy')
    assert.equal(sums, 2)
  })

  it('does not keep a sum that failed, and counts a race the moment it is marked here', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const real = app.store.accuracySummary
    let sums = 0
    app.store.accuracySummary = async () => {
      sums += 1
      if (sums === 1) throw new Error('database')
      return real.call(app.store)
    }
    assert.equal((await browser.get('/accuracy')).status, 500)
    assert.equal((await browser.get('/accuracy')).status, 200)
    assert.equal(sums, 2)
    const [run] = (await browser.get('/runs')).json.runs
    assert.equal((await browser.put(`/runs/${run.id}`, { isRace: true, raceDistanceM: 5000, officialTimeSec: 1590 })).status, 200)
    await browser.get('/accuracy')
    assert.equal(sums, 3)
  })

  it('sends anything added to the address of the public figure on to the plain address, so it cannot fill a cache or get past one', async () => {
    const app = createTestApp()
    let sums = 0
    app.store.accuracySummary = async () => {
      sums += 1
      return { races: 20, inside: 16, runners: 10 }
    }
    const visitor = createBrowser(app)
    for (const extra of ['?x=1', '?', '?distanceM=5000', '?x=1&y=2', '?__path=accuracy&x=1']) {
      const response = await visitor.get(`/accuracy${extra}`)
      // A link with a tracking word on it used to be refused with a 400. Now it ends at the figure all the same.
      const expected = extra === '?' ? [200, 'public, max-age=300, s-maxage=3600', undefined] : [302, 'no-store', '/api/accuracy']
      assert.deepEqual([response.status, response.headers['cache-control'], response.headers.location], expected, extra)
      if (extra !== '?') assert.ok(!response.text)
    }
    // Sent on before anything is counted or added up: 200 of them cost nothing and use up nobody's allowance.
    for (let i = 0; i < 200; i += 1) assert.equal((await visitor.get(`/accuracy?x=${i}`)).status, 302)
    for (const extra of ['?utm_source=news&utm_medium=email', '?fbclid=abc', '?_=1']) {
      assert.equal((await visitor.get(`/accuracy${extra}`)).headers.location, '/api/accuracy')
    }
    assert.equal(sums, 1)
    assert.equal(app.logs.length, 0)
    assert.equal((await visitor.get('/accuracy')).status, 200)
  })

  it('scores a race against the prediction saved before it', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    app.clock.now = '2027-01-03T12:00:00.000Z'
    app.brands.coros.state.runs = [makeRun({ providerRunId: 'race', startAt: '2027-01-03T06:00:00.000Z', distanceM: 5010 })]
    await browser.post('/sync')
    const race = (await browser.get('/runs')).json.runs[0]
    await browser.put(`/runs/${race.id}`, { isRace: true, officialTimeSec: 1590 })
    const { json } = await browser.get('/race?distanceM=5000')
    assert.equal(json.history.total, 1)
    assert.equal(json.history.items[0].raceRunId, race.id)
    assert.equal(json.history.items[0].actualSec, 1590)
    assert.equal(json.race.distanceM, 5000)
    assert.equal((await browser.get('/race?distanceM=5')).status, 400)
  })

  it('cannot be given a public accuracy figure by one runner', async () => {
    const app = createTestApp()
    const start = Date.parse('2027-01-01T06:00:00.000Z')
    const browser = await signedIn(app)
    const { user } = await browser.me()
    await app.store.upsertRuns(user.id, Array.from({ length: 40 }, (_, i) =>
      makeRun({ providerRunId: `race${i}`, startAt: new Date(start + i * 86_400_000).toISOString() })))
    for (const run of await app.store.listRuns(user.id)) {
      await app.store.updateRun(user.id, run.id, { isRace: true, raceDistanceM: 5000, officialTimeSec: 1600 })
    }
    const { races } = await app.store.accuracySummary()
    assert.ok(races > 0)
    assert.deepEqual((await createBrowser(app).get('/accuracy')).json, { races: null, inside: null, ready: false })
  })

  it('uses the goal distance when none is given', async () => {
    const browser = await signedIn(createTestApp())
    assert.equal((await browser.get('/race')).json.race.distanceM, 5000)
    await browser.put('/profile', { goalDistanceM: 10000 })
    assert.equal((await browser.get('/race')).json.race.distanceM, 10000)
  })

  it('publishes accuracy only from 20 races by 10 runners up', async () => {
    const app = createTestApp()
    let counts = { races: 19, inside: 15, runners: 12 }
    app.store.accuracySummary = async () => counts
    const visitor = createBrowser(app)
    assert.deepEqual((await visitor.get('/accuracy')).json, { races: null, inside: null, ready: false })
    counts = { races: 60, inside: 60, runners: 9 }
    app.clock.now = '2026-12-30T10:10:00.000Z' // the sum is kept for ten minutes
    assert.equal((await visitor.get('/accuracy')).json.ready, false)
    counts = { races: 20, inside: 16, runners: 10 }
    app.clock.now = '2026-12-30T10:20:00.000Z'
    assert.deepEqual((await visitor.get('/accuracy')).json, { races: 20, inside: 16, ready: true })
  })
})

describe('runs', () => {
  it('lists newest first with a limit', async () => {
    const browser = await signedIn(createTestApp(), { runs: [daysAgo(5), daysAgo(1), daysAgo(3)] })
    const ids = async (query) => (await browser.get(`/runs${query}`)).json.runs.map((run) => run.providerRunId)
    assert.deepEqual(await ids(''), ['d1', 'd3', 'd5'])
    assert.deepEqual(await ids('?limit=2'), ['d1', 'd3'])
    for (const bad of ['0', '-1', '1.5', 'x', '9999']) assert.equal((await browser.get(`/runs?limit=${bad}`)).status, 400)
  })

  it('answers 404 for another runner\'s run, everywhere', async () => {
    const app = createTestApp()
    const ann = await signedIn(app, { account: 'ann' })
    const ben = await signedIn(app, { account: 'ben' })
    const [run] = (await ann.get('/runs')).json.runs
    for (const id of [run.id, NOBODY, 'not-an-id', "1' or '1"]) {
      const path = `/runs/${encodeURIComponent(id)}`
      assert.equal((await ben.get(path)).status, 404)
      assert.equal((await ben.put(path, { isRace: true, raceDistanceM: 5000 })).status, 404)
      assert.equal((await ben.post(`${path}/wording`)).status, 404)
    }
    assert.equal((await ben.post('/checkins', { runId: run.id, pain: 1 })).status, 404)
    const same = (await ann.get(`/runs/${run.id}`)).json
    assert.equal(same.run.isRace, false)
    assert.equal(same.checkIn, null)
    assert.ok(same.explanation.headline)
  })

  it('checks race details', async () => {
    const browser = await signedIn(createTestApp())
    const [{ id }] = (await browser.get('/runs')).json.runs
    const put = (body) => browser.put(`/runs/${id}`, body)
    for (const body of [
      { isRace: 'yes' }, { isRace: true }, { isRace: true, raceDistanceM: 10 }, { isRace: true, raceDistanceM: '5000' },
      { isRace: true, raceDistanceM: 5000, officialTimeSec: 100 }, { isRace: true, raceDistanceM: 5000, officialTimeSec: 1500.5 },
      { isRace: true, raceDistanceM: 5000, officialTimeSec: -5 },
      // Two minutes a kilometre: the estimate would leave this out without a word, so it is refused here, where it is typed.
      { isRace: true, raceDistanceM: 5000, officialTimeSec: 600 }, { isRace: true, raceDistanceM: 21097.5, officialTimeSec: 2789 },
    ]) {
      const response = await put(body)
      assert.equal(response.status, 400, JSON.stringify(body))
      assert.doesNotMatch(response.json.error.message, /[!\u2014]/)
    }
    const saved = (await put({ isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })).json.run
    assert.deepEqual([saved.isRace, saved.raceDistanceM, saved.officialTimeSec], [true, 5000, 1500])
    assert.equal((await put({ officialTimeSec: 1490 })).json.run.officialTimeSec, 1490)
    const cleared = (await put({ isRace: false, raceDistanceM: 5000 })).json.run
    assert.deepEqual([cleared.isRace, cleared.raceDistanceM, cleared.officialTimeSec], [false, null, null])
  })
})

describe('one run from two brands', () => {
  const setup = async () => {
    const app = createTestApp()
    const poor = { detail: 'summary', efforts: [], splits: [] }
    const browser = await signedIn(app, { runs: [daysAgo(1, poor)] })
    const [first] = (await browser.get('/runs')).json.runs
    // Polar then sends the same run with full detail, so from now on Polar's copy is the one shown.
    const addTwin = async () => {
      app.brands.polar.state.runs = [daysAgo(1, { provider: 'polar', providerRunId: 'p1', distanceM: 8050 })]
      await browser.link('polar')
      const [kept, ...rest] = (await browser.get('/runs')).json.runs
      assert.deepEqual([kept.provider, rest.length], ['polar', 0])
      return kept
    }
    return { app, browser, first, addTwin }
  }

  it('finds the check-in and the page of the copy that was dropped', async () => {
    const { browser, first, addTwin } = await setup()
    const { checkIn } = (await browser.post('/checkins', { runId: first.id, pain: 1, area: 'knee' })).json
    const kept = await addTwin()
    assert.equal((await browser.get('/today')).json.lastRun.checkedIn, true)
    assert.equal((await browser.get('/checkins')).json.checkIns[0].runId, kept.id)
    for (const id of [kept.id, first.id]) {
      const { json } = await browser.get(`/runs/${id}`)
      assert.deepEqual([json.run.id, json.checkIn.id], [kept.id, checkIn.id])
    }
    assert.equal((await browser.get('/export')).json.checkIns[0].runId, first.id)
  })

  it('lets the runner change or take back a race marked on the dropped copy', async () => {
    const { app, browser, first, addTwin } = await setup()
    await browser.put(`/runs/${first.id}`, { isRace: true, raceDistanceM: 10000, officialTimeSec: 2700 })
    const kept = await addTwin()
    const { run } = (await browser.get(`/runs/${kept.id}`)).json
    assert.deepEqual([run.isRace, run.raceDistanceM, run.officialTimeSec], [true, 10000, 2700])
    const changed = (await browser.put(`/runs/${kept.id}`, { officialTimeSec: 2690 })).json.run
    assert.deepEqual([changed.raceDistanceM, changed.officialTimeSec], [10000, 2690])
    const { user } = await browser.me()
    assert.equal((await app.store.listRuns(user.id)).filter((item) => item.isRace).length, 1)
    await browser.put(`/runs/${kept.id}`, { isRace: false })
    assert.equal((await browser.get('/runs')).json.runs[0].isRace, false)
  })
})

describe('check-ins', () => {
  it('pain with no run in 30 days: the pain card waits as Today does, and a typed longest run counts for both', async () => {
    const browser = await signedIn(createTestApp(), { runs: [daysAgo(40), daysAgo(43), daysAgo(47)] })
    const saved = await browser.post('/checkins', { pain: 1, area: 'hip' })
    const waits = /Wait until it has gone\. Then start with short, easy runs/
    assert.match(saved.json.pain.detail, waits)
    const today = (await browser.get('/today')).json
    assert.equal(today.safe.headline, 'You reported a little hip pain. Start short once it has gone.')
    assert.match(today.pain.detail, waits)
    assert.match((await browser.get('/checkins')).json.pain.detail, waits)

    await browser.put('/profile', { declaredLongestKm: 6, declaredLongestAt: runDay(NOW, 0) })
    const told = (await browser.get('/today')).json
    assert.match(told.safe.headline, /Keep today short and easy/)
    assert.match(told.pain.detail, /Keep runs short and easy, and stop if it hurts\./)
    assert.match((await browser.get('/checkins')).json.pain.detail, /Keep runs short and easy/)
  })

  it('"no pain" about an older run is kept under that run and settles nothing; about the newest run, or no run, it counts', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [daysAgo(1), daysAgo(3), daysAgo(6)] })
    const [newest, older] = (await browser.get('/runs')).json.runs
    assert.ok(newest.startAt > older.startAt)
    await browser.post('/checkins', { pain: 2, area: 'shin' })
    const aboutOlder = await browser.post('/checkins', { runId: older.id, pain: 0 })
    assert.equal(aboutOlder.json.checkIn.at, older.startAt)
    assert.equal(aboutOlder.json.pain.care.stage, 'rest')
    assert.equal((await browser.get('/today')).json.safe.headline, 'Do not run until it has settled.')
    assert.equal((await browser.get('/plan')).json.plan.days.filter((day) => day.km > 0).length, 0)
    // A run that arrives afterwards, older or newer, changes nothing about it.
    await app.store.upsertRuns((await browser.me()).user.id, [{ ...daysAgo(2), provider: 'coros' }])
    assert.equal((await browser.get('/checkins')).json.pain.care.stage, 'rest')
    // Pain, and a yes to the chest question, about that same older run are about now.
    const sore = await browser.post('/checkins', { runId: older.id, pain: 1, area: 'hip' })
    assert.equal(sore.json.checkIn.at, NOW)
    app.clock.now = new Date(Date.parse(NOW) + 60_000).toISOString()
    const [latest] = (await browser.get('/runs')).json.runs
    const aboutNewest = await browser.post('/checkins', { runId: latest.id, pain: 0 })
    assert.equal(aboutNewest.json.checkIn.at, app.clock.now)
    assert.equal(aboutNewest.json.pain.care.stage, 'short')
  })

  it('after pain that made the runner stop, "None" the same day leaves today without running, and counts from the next day', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [daysAgo(1), daysAgo(3), daysAgo(6)] })
    const stopped = await browser.post('/checkins', { pain: 3, area: 'knee' })
    assert.match(stopped.json.pain.detail, /Until then, do not run\. If it has gone tomorrow, check in without pain\.$/)
    app.clock.now = new Date(Date.parse(NOW) + 3 * 3_600_000).toISOString()
    const sameDay = await browser.post('/checkins', { pain: 0 })
    assert.equal(sameDay.json.pain.status, 'see_physio')
    assert.match(sameDay.json.pain.detail, /You checked in without pain today\. After pain like this, the same day is too soon to count, so do not run today\. If it has gone tomorrow, check in without pain again\.$/)
    const today = (await browser.get('/today')).json
    assert.equal(today.safe.headline, 'Do not run today. Please see a physiotherapist first.')
    assert.match(today.safe.detail, /checked in without pain, tomorrow at the earliest\./)
    app.clock.now = new Date(Date.parse(NOW) + 22 * 3_600_000).toISOString()
    assert.equal((await browser.get('/checkins')).json.pain.care.stage, 'rest')
    assert.match((await browser.get('/checkins')).json.pain.detail, /If the pain has gone, check in without pain\.$/)
    assert.equal((await browser.post('/checkins', { pain: 0 })).json.pain.care.stage, 'short')
  })

  it('adds, lists and removes, and tells today about it', async () => {
    const app = createTestApp()
    const browser = await signedIn(app)
    const [{ id }] = (await browser.get('/runs')).json.runs
    const added = await browser.post('/checkins', { runId: id, pain: 2, area: 'shin', side: 'left', effort: 5, note: '  Tight  ' })
    assert.equal(added.status, 201)
    assert.equal(added.json.checkIn.note, 'Tight')
    assert.equal(added.json.checkIn.at, NOW)
    assert.ok(added.json.pain.status)
    assert.equal((await browser.get('/today')).json.lastRun.checkedIn, true)
    assert.equal((await browser.get(`/runs/${id}`)).json.checkIn.id, added.json.checkIn.id)
    const listed = (await browser.get('/checkins')).json
    assert.equal(listed.checkIns.length, 1)
    assert.ok(listed.pain)
    const other = await signedIn(app, { account: 'other' })
    assert.equal((await other.delete(`/checkins/${added.json.checkIn.id}`)).status, 404)
    assert.deepEqual((await browser.delete(`/checkins/${added.json.checkIn.id}`)).json, { ok: true })
    assert.equal((await browser.delete(`/checkins/${added.json.checkIn.id}`)).status, 404)
  })

  it('puts a check-in on its run when the id of the run arrives in capital letters', async () => {
    // It used to be saved under an id no run has, so the run looked as if nobody had checked in, or failed outright.
    for (const store of [undefined, createSupabaseStore({ getClient: () => createFakeSupabase() })]) {
      const app = createTestApp({ store })
      const browser = await signedIn(app)
      const [{ id: runId }] = (await browser.get('/runs')).json.runs
      const made = await browser.post('/checkins', { runId: runId.toUpperCase(), pain: 1, area: 'knee', side: 'left', effort: 5 })
      assert.deepEqual([made.status, made.json.checkIn.runId], [201, runId])
      assert.equal((await browser.get(`/runs/${runId}`)).json.checkIn.id, made.json.checkIn.id)
      assert.equal((await browser.get('/today')).json.lastRun.checkedIn, true)
      // The same answers again, in small letters this time, are the same check-in.
      const again = await browser.post('/checkins', { runId, pain: 1, area: 'knee', side: 'left', effort: 5 })
      assert.equal(again.json.checkIn.id, made.json.checkIn.id)
    }
  })

  it('gives one check-in when the same answers arrive twice within a minute, where it used to keep both', async () => {
    let app
    for (const store of [undefined, createSupabaseStore({ getClient: () => createFakeSupabase({ now: () => new Date(app.clock.now) }) })]) {
      app = createTestApp({ store })
      const browser = await signedIn(app)
      const [{ id: runId }] = (await browser.get('/runs')).json.runs
      const answers = { runId, pain: 2, area: 'shin', side: 'left', effort: 5, note: 'Tight' }
      const count = async () => (await browser.get('/checkins')).json.checkIns.length
      // A double tap: both are answered as saved, with the same check-in.
      const [first, second] = await Promise.all([browser.post('/checkins', answers), browser.post('/checkins', answers)])
      assert.deepEqual([first.status, second.status], [201, 201])
      assert.equal(second.json.checkIn.id, first.json.checkIn.id)
      // A retry after a lost answer, most of a minute later.
      app.clock.now = '2026-12-30T10:00:55.000Z'
      const retry = await browser.post('/checkins', answers)
      assert.deepEqual([retry.status, retry.json.checkIn.id, retry.json.checkIn.at], [201, first.json.checkIn.id, NOW])
      assert.equal(await count(), 1)
      assert.ok(retry.json.pain.status)
      // Different answers are a different check-in, at once.
      assert.notEqual((await browser.post('/checkins', { ...answers, pain: 1 })).json.checkIn.id, first.json.checkIn.id)
      assert.notEqual((await browser.post('/checkins', { ...answers, runId: null })).json.checkIn.id, first.json.checkIn.id)
      assert.equal(await count(), 3)
      // And so are the same answers later in the day.
      app.clock.now = '2026-12-30T10:02:00.000Z'
      assert.notEqual((await browser.post('/checkins', answers)).json.checkIn.id, first.json.checkIn.id)
      assert.equal(await count(), 4)
      // Another runner's identical answers are never taken for these.
      const other = await signedIn(app, { account: 'other' })
      const theirs = await other.post('/checkins', { ...answers, runId: null })
      assert.equal(theirs.status, 201)
      assert.equal((await other.get('/checkins')).json.checkIns.length, 1)
    }
  })

  it('refuses values outside the lists and ranges', async () => {
    const browser = await signedIn(createTestApp())
    for (const body of [
      {}, { pain: 4 }, { pain: -1 }, { pain: 1.5 }, { pain: '1' }, { pain: 1, area: 'elbow' }, { pain: 1, area: 'knee', side: 'middle' },
      { pain: 1, effort: 0 }, { pain: 1, effort: 11 }, { pain: 1, note: 'x'.repeat(501) }, { pain: 1, note: 5 }, { pain: 1, runId: 'x' },
      { pain: 1, at: 'yesterday' }, { pain: 1, at: '2026-02-30' }, { pain: 1, at: '2027-05-01' }, { pain: 1, at: '2020-01-01' },
    ]) {
      const response = await browser.post('/checkins', body)
      assert.equal(response.status, 400, JSON.stringify(body))
      assert.doesNotMatch(response.json.error.message, /[!\u2014]/)
    }
    const clean = (await browser.post('/checkins', { pain: 0, area: 'knee', side: 'left', at: '2026-12-30T10:03:00Z' })).json.checkIn
    assert.deepEqual([clean.area, clean.side, clean.at], [null, null, NOW])
    for (const [note, kept] of [['a\u0000b \ud83d', 'ab \ufffd'], [' \u0000 ', null], ['Fine \ud83d\ude00', 'Fine \ud83d\ude00']]) {
      assert.equal((await browser.post('/checkins', { pain: 0, note })).json.checkIn.note, kept)
    }
  })
})

describe('profile', () => {
  it('saves only the fields sent and keeps the rest', async () => {
    const browser = await signedIn(createTestApp())
    assert.deepEqual((await browser.me()).user.profile, PROFILE)
    await browser.put('/profile', { declaredLongestKm: 12.5, pastInjuries: ['knee', 'knee', 'shin'] })
    const { profile } = (await browser.put('/profile', { declaredRace: { distanceM: 10000, timeSec: 3000, date: '2026-11-15' } })).json
    assert.deepEqual(profile, {
      ...PROFILE,
      declaredLongestKm: 12.5,
      declaredLongestAt: '2026-12-30',
      declaredRace: { distanceM: 10000, timeSec: 3000, date: '2026-11-15' },
      pastInjuries: ['knee', 'shin'],
    })
    assert.equal((await browser.me()).onboarded, true)
    const cleared = (await browser.put('/profile', { declaredLongestKm: null })).json.profile
    assert.deepEqual([cleared.declaredLongestKm, cleared.declaredLongestAt], [null, null])
  })

  it('takes the time zone without calling the sign-up questions answered', async () => {
    const browser = await signedIn(createTestApp())
    assert.equal((await browser.put('/profile', { utcOffsetMin: 330 })).json.profile.utcOffsetMin, 330)
    assert.equal((await browser.me()).onboarded, false)
    assert.deepEqual((await browser.me()).user.profile, { ...PROFILE, utcOffsetMin: 330 })
    await browser.put('/profile', {})
    assert.equal((await browser.me()).onboarded, true)
    assert.equal((await browser.put('/profile', { utcOffsetMin: -720 })).json.profile.utcOffsetMin, -720)
    assert.equal((await browser.me()).onboarded, true)
  })

  it('keeps both saves when the time zone and the sign-up form arrive together', async () => {
    for (const store of [undefined, createSupabaseStore({ getClient: () => createFakeSupabase() })]) {
      const browser = await signedIn(createTestApp({ store }))
      await Promise.all([
        browser.put('/profile', { utcOffsetMin: 330 }),
        browser.put('/profile', { declaredLongestKm: 12, pastInjuries: ['knee'], goalDistanceM: 10000, planWanted: true }),
        browser.put('/profile', { utcOffsetMin: 330 }),
      ])
      const { user: { profile }, onboarded } = await browser.me()
      assert.deepEqual(
        [profile.utcOffsetMin, profile.declaredLongestKm, profile.pastInjuries, profile.goalDistanceM, profile.planWanted, onboarded],
        [330, 12, ['knee'], 10000, true, true],
      )
    }
  })

  it('refuses values that make no sense', async () => {
    const browser = await signedIn(createTestApp())
    for (const body of [
      { declaredLongestKm: 0 }, { declaredLongestKm: 300 }, { declaredLongestKm: '10' }, { declaredLongestAt: '2027-05-01' },
      { declaredLongestAt: '31/12/2026' }, { declaredRace: 5 }, { declaredRace: { distanceM: 5000 } },
      { declaredRace: { distanceM: 5000, timeSec: 300, date: '2026-12-01' } }, { declaredRace: { distanceM: 21097.5, timeSec: 2789, date: '2026-12-01' } }, { declaredRace: { distanceM: 5000, timeSec: 1500, date: null } },
      { pastInjuries: ['elbow'] }, { pastInjuries: 'knee' }, { goalDistanceM: 5 }, { planWanted: 'yes' }, { isAdmin: true },
      { utcOffsetMin: 841 }, { utcOffsetMin: -721 }, { utcOffsetMin: 5.5 }, { utcOffsetMin: '330' }, { utcOffsetMin: null },
      { declaredLongestKm: 10, declaredLongestAt: '2026-12-01Tanything' }, { declaredLongestKm: 10, declaredLongestAt: '2026-12-01T25:00' },
    ]) {
      const response = await browser.put('/profile', body)
      assert.equal(response.status, 400, JSON.stringify(body))
      assert.doesNotMatch(response.json.error.message, /[!\u2014]/)
    }
    assert.equal((await browser.me()).onboarded, false)
  })
})

describe('chest, breathing, dizziness', () => {
  const STOP = 'Stop running and get medical help now.'
  const stores = () => [undefined, createSupabaseStore({ getClient: () => createFakeSupabase() })]

  const DAY = 86_400_000
  const ago = (days) => new Date(Date.parse(NOW) - days * DAY).toISOString()
  /** Every answer a runner can get. */
  const answers = async (browser, runId) => {
    const today = (await browser.get('/today?plannedKm=5')).json
    const { plan } = (await browser.get('/plan')).json
    const races = await Promise.all([5000, 10000, 21097.5, 42195, 1609.34].map(async (m) => (await browser.get(`/race?distanceM=${m}`)).json.race))
    const run = (await browser.get(`/runs/${runId}`)).json
    const wording = (await browser.post(`/runs/${runId}/wording`)).json
    const { stop } = await browser.me()
    return { today, plan, races, run, wording, stop }
  }
  const assertStopped = ({ today, plan, races, run, wording, stop }) => {
    assert.deepEqual([today.safe.status, today.safe.headline, today.safe.limitKm, today.safe.numbers.length], ['stop', STOP, null, 0])
    assert.deepEqual([today.weekly.kind, today.weekly.headline], ['medical_stop', STOP])
    assert.deepEqual([plan.status, plan.days.length, plan.headline], ['stop', 0, STOP])
    for (const race of races) assert.deepEqual([race.status, race.headline, race.lowSec], ['stop', STOP, null])
    // No reasons for how a run went, on Today or on the run's own page. The run itself stays.
    for (const explanation of [today.lastRun.explanation, run.explanation]) {
      assert.deepEqual([explanation.status, explanation.headline, explanation.reasons, explanation.numbers], ['stop', STOP, [], []])
    }
    assert.ok(run.run.distanceM > 0)
    assert.deepEqual([wording.source, wording.reason], ['code', 'health'])
    assert.equal(stop.headline, STOP)
    const said = JSON.stringify([today.safe, today.weekly, today.pain, today.lastRun.explanation, plan, races, run.explanation, wording, stop])
    assert.doesNotMatch(said, /physiotherapist|\d km\b|sensible limit|slower than usual|heat|easy/)
    // What to do comes first, on a line of its own.
    assert.ok(today.safe.detail.startsWith('Call your local emergency number if you have chest pain, trouble breathing or feel faint.\n'))
  }

  it('stops every answer in both stores, also for a yes with no pain, until the runner says a doctor has cleared them', async () => {
    for (const store of stores()) {
      const sent = []
      const app = createTestApp({ store, env: { GROQ_API_KEY: 'groq-key' }, fetchImpl: async (url) => {
        sent.push(String(url))
        return Response.json({ choices: [{ message: { content: 'It was the heat.' } }] })
      } })
      const browser = await signedIn(app, { runs: [daysAgo(1, { weather: { tempC: 31, apparentC: 34 } }), daysAgo(3), daysAgo(5), daysAgo(8)] })
      await browser.put('/profile', { goalDistanceM: 5000, planWanted: true })
      await browser.put('/consents', { ai: true })
      const [{ id: runId }] = (await browser.get('/runs')).json.runs
      assert.equal((await browser.get('/today')).json.safe.status, 'ok')
      assert.equal((await browser.me()).stop, null)
      const before = (await browser.get('/export')).json.predictions.length

      // Yes to the first question, with no pain at all, and 200 days ago: outside the 150 days the pages read,
      // because it does not wear off. A side means nothing here.
      const added = await browser.post('/checkins', { unwell: true, pain: 0, side: 'left', at: ago(200) })
      assert.deepEqual([added.status, added.json.checkIn.area, added.json.checkIn.side, added.json.checkIn.pain], [201, 'chest', null, 0])
      assert.equal(added.json.checkIn.clearedAt, null)
      assert.deepEqual([added.json.pain.status, added.json.pain.headline], ['stop', STOP])
      assert.deepEqual(added.json.pain.checkInIds, [added.json.checkIn.id])
      const { id } = added.json.checkIn

      assertStopped(await answers(browser, runId))
      assert.deepEqual(sent.filter((url) => url.includes('groq')), [], 'nothing about the run goes to the AI')
      // A later check-in without pain does not clear it, and neither does a check for new runs.
      await browser.post('/checkins', { pain: 0 })
      await browser.post('/sync')
      assertStopped(await answers(browser, runId))
      // No range is worked out or saved while the runner is stopped.
      await browser.put(`/runs/${runId}`, { isRace: true, raceDistanceM: 5000 })
      await browser.put(`/runs/${runId}`, { isRace: false })
      assert.equal((await browser.get('/export')).json.predictions.length, before)

      // It cannot be taken away without the question about a doctor: not from the list, and not by address.
      const refused = await browser.delete(`/checkins/${id}`)
      assert.deepEqual([refused.status, refused.json.error.code], [409, 'needs_doctor'])
      assert.equal((await browser.post(`/checkins/${id}/clear`, {})).status, 400)
      assert.equal((await browser.post(`/checkins/${id}/clear`, { doctor: 'yes' })).status, 400)
      assertStopped(await answers(browser, runId))

      const cleared = await browser.post(`/checkins/${id}/clear`, { doctor: true })
      assert.equal(cleared.status, 200)
      assert.deepEqual([cleared.json.checkIn.id, cleared.json.checkIn.clearedAt, cleared.json.pain.status], [id, NOW, 'none'])
      const after = await answers(browser, runId)
      assert.deepEqual([after.today.safe.status, after.plan.status, after.races[0].status, after.run.explanation.status, after.stop], ['ok', undefined, 'ok', 'ok', null])
      // The check-in is still there, marked, for the runner to see, to download and to delete.
      const listed = (await browser.get('/checkins')).json.checkIns.find((item) => item.id === id)
      assert.deepEqual([listed.area, listed.clearedAt], ['chest', NOW])
      assert.equal((await browser.get('/export')).json.checkIns.find((item) => item.id === id).clearedAt, NOW)
      // Saying it again changes nothing, and now it can be removed like any other.
      assert.equal((await browser.post(`/checkins/${id}/clear`, { doctor: true })).json.checkIn.clearedAt, NOW)
      assert.deepEqual((await browser.delete(`/checkins/${id}`)).json, { ok: true })
      assert.equal((await browser.post(`/checkins/${id}/clear`, { doctor: true })).status, 404)
    }
  })

  it('takes a yes at every pain level, the old "Chest" place, and a time on either side of now', async () => {
    for (const store of stores()) {
      for (const body of [
        { unwell: true }, { unwell: true, pain: 0 }, { unwell: true, pain: 3, area: 'knee' }, { pain: 0, area: 'chest' },
        { pain: 1, area: 'chest' }, { pain: 2, area: 'chest', side: 'left' }, { unwell: true, at: ago(364) },
        { unwell: true, at: new Date(Date.parse(NOW) + 23 * 3_600_000).toISOString() },
      ]) {
        const browser = await signedIn(createTestApp({ store }), { runs: [daysAgo(1), daysAgo(3), daysAgo(5), daysAgo(8)] })
        const added = await browser.post('/checkins', body)
        assert.deepEqual([added.status, added.json.checkIn.area, added.json.checkIn.side, added.json.pain.status], [201, 'chest', null, 'stop'], JSON.stringify(body))
        assert.equal((await browser.get('/today')).json.safe.status, 'stop', JSON.stringify(body))
      }
      const browser = await signedIn(createTestApp({ store }))
      assert.equal((await browser.post('/checkins', { unwell: 'no', pain: 0 })).status, 400)
      assert.deepEqual((await browser.post('/checkins', { unwell: false, pain: 0 })).json.checkIn.area, null)
      assert.equal((await browser.post('/checkins', { unwell: false })).status, 400)
    }
  })

  it('still stops when the server that reads it has a clock behind the one that saved it', async () => {
    const clock = { now: NOW }
    const app = createTestApp({ now: () => new Date(clock.now) })
    const browser = await signedIn(app, { runs: [daysAgo(1), daysAgo(3), daysAgo(5), daysAgo(8)] })
    await browser.post('/checkins', { unwell: true })
    for (const seconds of [-1, -30, -600]) {
      clock.now = new Date(Date.parse(NOW) + seconds * 1000).toISOString()
      assert.equal((await browser.get('/today')).json.safe.status, 'stop', `${seconds} s`)
      assert.equal((await browser.get('/plan')).json.plan.status, 'stop', `${seconds} s`)
    }
  })

  it('counts every open one, and names no day that could be the wrong one', async () => {
    const browser = await signedIn(createTestApp(), { runs: [daysAgo(1), daysAgo(3), daysAgo(5), daysAgo(8)] })
    const first = (await browser.post('/checkins', { unwell: true, at: ago(40) })).json
    assert.match(first.pain.detail, /\nYou reported this in a check-in\. /)
    const second = (await browser.post('/checkins', { unwell: true })).json
    assert.match(second.pain.detail, /\nYou reported this in 2 check-ins\. /)
    assert.doesNotMatch(second.pain.detail, /\d{1,2} [A-Z][a-z]{2}\b/)
    assert.deepEqual(second.pain.checkInIds, [first.checkIn.id, second.checkIn.id])
    // Clearing one leaves the other, and what is said is still true.
    const left = (await browser.post(`/checkins/${second.checkIn.id}/clear`, { doctor: true })).json
    assert.deepEqual([left.pain.status, left.pain.checkInIds], ['stop', [first.checkIn.id]])
    assert.match(left.pain.detail, /\nYou reported this in a check-in\. /)
    assert.equal((await browser.post(`/checkins/${first.checkIn.id}/clear`, { doctor: true })).json.pain.status, 'none')
  })

  it('is a place for a check-in only: a past injury cannot be "chest", and no health condition is kept', async () => {
    const browser = await signedIn(createTestApp())
    assert.equal((await browser.put('/profile', { pastInjuries: ['chest'] })).status, 400)
    const saved = (await browser.put('/profile', { pastInjuries: ['knee'], heartCondition: true })).json
    assert.doesNotMatch(JSON.stringify(saved), /heart/i)
  })
})

describe('AI wording', () => {
  it('leaves an explanation that names a doctor in our own words, and sends nothing', async () => {
    const steady = [3, 5, 8, 10, 12, 15].map((days) => daysAgo(days, { avgHr: 130 }))
    const app = createTestApp({ env: { GROQ_API_KEY: 'groq-key' }, fetchImpl: async () => Response.json({ choices: [{ message: { content: 'Fine.' } }] }) })
    const browser = await signedIn(app, { runs: [daysAgo(1, { avgHr: 160 }), ...steady] })
    await browser.put('/consents', { ai: true })
    const [{ id }] = (await browser.get('/runs')).json.runs
    const { explanation } = (await browser.get(`/runs/${id}`)).json
    assert.match(explanation.detail, /If you felt unwell during or after this run, talk to a doctor\./)
    assert.deepEqual((await browser.post(`/runs/${id}/wording`)).json, {
      text: `${explanation.headline} ${explanation.detail}`, source: 'code', reason: 'health',
    })
    assert.equal(app.requests.filter((item) => item.url.includes('groq')).length, 0)
  })

  const reply = (content) => async (url) =>
    url.includes('groq') ? Response.json({ choices: [{ message: { content } }] }) : new Response('', { status: 503 })
  const setup = async (content, options = {}) => {
    const app = createTestApp({ env: { GROQ_API_KEY: 'groq-key' }, fetchImpl: reply(content), ...options })
    const browser = await signedIn(app, { runs: [daysAgo(1), daysAgo(3), daysAgo(5), daysAgo(8)] })
    const [{ id }] = (await browser.get('/runs')).json.runs
    const ask = async () => (await browser.post(`/runs/${id}/wording`)).json
    const asked = () => app.requests.filter((item) => item.url.includes('groq'))
    const { explanation } = (await browser.get(`/runs/${id}`)).json
    return { app, browser, id, ask, asked, byCode: `${explanation.headline} ${explanation.detail}`.trim() }
  }

  it('stays off until the runner agrees, and stops on the next request after they withdraw', async () => {
    const { browser, ask, asked, byCode } = await setup('Your run was about the same as usual.')
    assert.deepEqual(await ask(), { text: byCode, source: 'code', reason: 'no_consent' })
    assert.equal(asked().length, 0)
    assert.equal((await browser.put('/consents', { ai: true })).json.consents.ai, true)
    assert.deepEqual(await ask(), { text: 'Your run was about the same as usual.', source: 'ai', reason: null })
    assert.equal((await browser.put('/consents', { ai: false })).json.consents.ai, false)
    assert.equal((await ask()).reason, 'no_consent')
    assert.equal(asked().length, 1)
  })

  it('sends nothing that rests on Garmin data until Garmin allows it', async () => {
    const env = { GROQ_API_KEY: 'groq-key', GARMIN_WEBHOOK_SECRET: 'hook' }
    const compared = async (providers, more = {}) => {
      const app = createTestApp({ env: { ...env, ...more }, fetchImpl: reply('Fine.') })
      const browser = await signedIn(app, { runs: [] })
      const { user } = await browser.me()
      await app.store.upsertRuns(user.id, providers.map((provider, i) => daysAgo(1 + i * 2, { provider })))
      await browser.put('/consents', { ai: true })
      const [{ id }] = (await browser.get('/runs')).json.runs
      const { json } = await browser.post(`/runs/${id}/wording`)
      return { json, asked: app.requests.filter((item) => item.url.includes('groq')).length }
    }
    // The run itself, then only one of the runs it is compared with.
    for (const providers of [['garmin', 'coros', 'coros', 'coros'], ['coros', 'coros', 'garmin', 'coros']]) {
      for (const GARMIN_AI_ALLOWED of [undefined, '', 'false', 'FALSE', '0', 'no']) {
        const { json, asked } = await compared(providers, { GARMIN_AI_ALLOWED })
        assert.deepEqual([json.source, json.reason, asked], ['code', 'brand_rules', 0])
        assert.ok(json.text)
      }
      // However the owner writes yes. Anything that is neither yes nor no stops the server at the start (support.test.js).
      for (const GARMIN_AI_ALLOWED of ['true', 'TRUE', '1']) {
        const allowed = await compared(providers, { GARMIN_AI_ALLOWED })
        assert.deepEqual([allowed.json.source, allowed.asked], ['ai', 1])
      }
    }
    assert.equal((await compared(['coros', 'coros', 'coros', 'coros'])).json.source, 'ai')
  })

  it('treats Fitbit like Garmin: nothing that rests on its data is sent until the owner has a written yes', async () => {
    const ask = async (runs, env = {}, sleep = []) => {
      const app = createTestApp({ env: { GROQ_API_KEY: 'groq-key', ...env }, fetchImpl: reply('Fine.') })
      const browser = await signedIn(app, { runs: [] })
      const { user } = await browser.me()
      await app.store.upsertRuns(user.id, runs)
      if (sleep.length) await app.store.upsertSleep(user.id, 'fitbit', sleep)
      await browser.put('/consents', { ai: true })
      const [{ id }] = (await browser.get('/runs')).json.runs
      const { json } = await browser.post(`/runs/${id}/wording`)
      return [json.source, json.reason, app.requests.filter((item) => item.url.includes('groq')).length]
    }
    const from = (providers) => providers.map((provider, i) => daysAgo(1 + i * 2, { provider }))
    const refused = ['code', 'brand_rules', 0]
    for (const providers of [['fitbit', 'coros', 'coros', 'coros'], ['coros', 'coros', 'fitbit', 'coros']]) {
      for (const env of [{}, { FITBIT_AI_ALLOWED: 'false' }, { FITBIT_AI_ALLOWED: 'NO' }, { GARMIN_AI_ALLOWED: 'true' }]) {
        assert.deepEqual(await ask(from(providers), env), refused, JSON.stringify({ providers, env }))
      }
      assert.deepEqual(await ask(from(providers), { FITBIT_AI_ALLOWED: 'true' }), ['ai', null, 1])
    }
    // One run recorded by two watches is stored once. A copy from a brand that has not said yes forbids the whole run.
    const second = (provider) => ({ ...daysAgo(1, { provider }), startAt: new Date(Date.parse(NOW) - 86_400_000 + 60_000).toISOString() })
    for (const [copy, env] of [['fitbit', {}], ['fitbit', { GARMIN_AI_ALLOWED: 'true' }], ['garmin', { FITBIT_AI_ALLOWED: 'true' }]]) {
      assert.deepEqual(await ask([...from(['coros', 'coros', 'coros', 'coros']), second(copy)], env), refused, copy)
    }
    assert.deepEqual(
      await ask([...from(['garmin', 'coros', 'coros', 'coros']), second('fitbit')], { GARMIN_AI_ALLOWED: 'true', FITBIT_AI_ALLOWED: 'true' }),
      ['ai', null, 1],
    )
    // A night Fitbit sent counts too, even when every run came from another brand.
    const night = [{ date: new Date(Date.parse(NOW) - 86_400_000).toISOString().slice(0, 10), minutes: 420 }]
    assert.deepEqual(await ask(from(['coros', 'coros', 'coros', 'coros']), {}, night), refused)
    assert.deepEqual(await ask(from(['coros', 'coros', 'coros', 'coros']), { FITBIT_AI_ALLOWED: 'true' }, night), ['ai', null, 1])
  })

  it('counts sleep as Garmin data once Garmin was linked', async () => {
    const app = createTestApp({ env: { GROQ_API_KEY: 'groq-key' }, fetchImpl: reply('Fine.') })
    const slow = { timerSec: 3200, elapsedSec: 3260, sleepMin: 300 }
    const browser = await signedIn(app, { runs: [daysAgo(1, slow), ...[3, 5, 8].map((days) => daysAgo(days, { sleepMin: 480 }))] })
    await browser.put('/consents', { ai: true })
    const [{ id }] = (await browser.get('/runs')).json.runs
    const { explanation } = (await browser.get(`/runs/${id}`)).json
    assert.ok(explanation.reasons.some((reason) => reason.kind === 'sleep'))
    assert.equal((await browser.post(`/runs/${id}/wording`)).json.source, 'ai')
    app.brands.garmin.state.runs = []
    await browser.link('garmin')
    assert.equal((await browser.post(`/runs/${id}/wording`)).json.reason, 'brand_rules')
    assert.equal(app.requests.filter((item) => item.url.includes('groq')).length, 1)
  })

  it('sends finished facts only', async () => {
    const { browser, id, ask, asked, app } = await setup('Fine.')
    await browser.post('/checkins', { runId: id, pain: 1, area: 'knee', note: 'private note' })
    await browser.put('/consents', { ai: true })
    await ask()
    const { url, init } = asked()[0]
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions')
    const body = JSON.parse(init.body)
    assert.equal(body.model, 'openai/gpt-oss-20b')
    assert.deepEqual([body.reasoning_effort, body.include_reasoning, body.max_completion_tokens], ['low', false, 1000])
    assert.equal('max_tokens' in body || 'reasoning_format' in body, false)
    assert.equal(body.temperature, 0.2)
    const { user } = await browser.me()
    for (const secret of [id, user.id, 'Asha', 'private note', 'coros', '12.9', '77.6', 'T10:00']) {
      assert.equal(init.body.includes(secret), false, secret)
    }
    assert.deepEqual(app.logs, [])
  })

  it('falls back to the code text when the reply has a new number, a diagnosis or nothing', async () => {
    for (const [content, reason] of [
      ['You were 47% slower.', 'check_failed'],
      ['This looks like tendinitis.', 'check_failed'],
      ['x'.repeat(601), 'check_failed'],
      ['   ', 'failed'],
    ]) {
      const { browser, ask, byCode } = await setup(content)
      await browser.put('/consents', { ai: true })
      assert.deepEqual(await ask(), { text: byCode, source: 'code', reason })
    }
  })

  it('leaves out what other models refuse', async () => {
    const { browser, ask, asked } = await setup('Fine.', { env: { GROQ_API_KEY: 'k', GROQ_MODEL: 'some/other-model' } })
    await browser.put('/consents', { ai: true })
    assert.equal((await ask()).source, 'ai')
    const body = JSON.parse(asked()[0].init.body)
    assert.deepEqual([body.model, 'reasoning_effort' in body, 'include_reasoning' in body], ['some/other-model', false, false])
  })

  it('falls back on a reply that is cut off, shows its thoughts or is not text', async () => {
    for (const choice of [
      { finish_reason: 'length', message: { content: 'Your run was about the' } },
      { finish_reason: 'tool_calls', message: { content: 'Fine.' } },
      { message: { content: null, reasoning: 'The runner wants two sentences.' } },
      { message: { content: [{ text: 'Fine.' }] } },
      { message: { content: '<think>Two sentences.</think> Fine.' } },
      { message: { content: '<|channel|>analysis Fine.' } },
    ]) {
      const { browser, ask, byCode } = await setup('', { fetchImpl: async () => Response.json({ choices: [choice] }) })
      await browser.put('/consents', { ai: true })
      assert.deepEqual(await ask(), { text: byCode, source: 'code', reason: 'failed' }, JSON.stringify(choice))
    }
  })

  it('reads special spaces and hyphens as plain ones', async () => {
    const { browser, ask } = await setup('This was\u202fa normal day\u2011to\u2011day run.\u00a0')
    await browser.put('/consents', { ai: true })
    assert.deepEqual(await ask(), { text: 'This was a normal day-to-day run.', source: 'ai', reason: null })
  })

  it('never sends sleep from Garmin, whether it is still linked or not', async () => {
    const slow = { timerSec: 3200, elapsedSec: 3260 }
    const runs = [daysAgo(1, slow), ...[3, 5, 8].map((days) => daysAgo(days))]
    const nights = runs.map((run, i) => ({ date: run.startAt.slice(0, 10), minutes: i ? 480 : 300 }))
    const open = async (deleteRuns, minutes = nights.map((night) => night.minutes)) => {
      const app = createTestApp({ env: { GROQ_API_KEY: 'groq-key' }, fetchImpl: reply('Fine.') })
      const browser = await signedIn(app, { runs })
      const { user } = await browser.me()
      app.brands.garmin.state.runs = []
      await browser.link('garmin')
      await app.store.upsertSleep(user.id, 'garmin', nights.map((night, i) => ({ ...night, minutes: minutes[i] })))
      await browser.post('/sync')
      for (const [i, run] of (await app.store.listRuns(user.id)).entries()) {
        await app.store.updateRun(user.id, run.id, { sleepMin: minutes[i] })
      }
      const garmin = (await browser.me()).connections.find((item) => item.provider === 'garmin')
      if (deleteRuns) await browser.delete(`/connections/${garmin.id}?runs=delete`)
      else await app.store.deleteConnection(user.id, garmin.id)
      await browser.put('/consents', { ai: true })
      const [{ id }] = (await browser.get('/runs')).json.runs
      const { json } = await browser.post(`/runs/${id}/wording`)
      return { reason: json.reason, asked: app.requests.filter((item) => item.url.includes('groq')) }
    }
    const kept = await open(false)
    assert.deepEqual([kept.reason, kept.asked.length], ['brand_rules', 0])
    // Sleep that is not the reason can still be mentioned as such.
    assert.equal((await open(false, [480, 480, 480, 480])).reason, 'brand_rules')
    const deleted = await open(true)
    assert.equal(deleted.reason, null)
    assert.doesNotMatch(deleted.asked[0].init.body, /\\"kind\\":\\"sleep|slept/)
  })

  it('falls back when the service errors, breaks or is not set up', async () => {
    const fails = [
      async () => new Response('', { status: 500 }),
      async () => new Response('not json'),
      async () => Response.json({}),
      async () => { throw new TypeError('network') },
    ]
    for (const fetchImpl of fails) {
      const { browser, ask, byCode } = await setup('', { fetchImpl })
      await browser.put('/consents', { ai: true })
      assert.deepEqual(await ask(), { text: byCode, source: 'code', reason: 'failed' })
    }
    const { browser, ask, asked } = await setup('Fine.', { env: {} })
    await browser.put('/consents', { ai: true })
    assert.equal((await ask()).reason, 'not_set_up')
    assert.equal(asked().length, 0)
  })

  it('stops paying for more after 20 an hour', async () => {
    const { browser, ask, asked } = await setup('Fine.')
    await browser.put('/consents', { ai: true })
    for (let i = 0; i < 20; i += 1) assert.equal((await ask()).source, 'ai')
    assert.equal((await ask()).reason, 'busy')
    assert.equal(asked().length, 20)
  })

  it('accepts only a plain yes or no, and storage only as a yes', async () => {
    const browser = await signedIn(createTestApp())
    for (const body of [{}, { ai: 'true' }, { ai: true, adult: false }, { adult: true }, { storage: false }, { storage: 1 }, { ai: true, storage: false }]) {
      assert.equal((await browser.put('/consents', body)).status, 400, JSON.stringify(body))
    }
  })
})

describe('consent wording that changed', () => {
  const OLD = '2026-01-01'
  const setup = async (kinds, options = {}) => {
    const app = createTestApp({ env: { GROQ_API_KEY: 'groq-key', CRON_SECRET: 'cron' }, fetchImpl: async () => new Response('', { status: 503 }), ...options })
    const browser = await signedIn(app)
    const { user } = await browser.me()
    for (const kind of kinds) await app.store.addConsent({ userId: user.id, kind, granted: true, version: OLD, at: NOW })
    app.clock.now = '2026-12-31T10:00:00.000Z'
    const fetched = () => app.brands.coros.named('fetchRuns').length
    return { app, browser, user, fetched, rows: async () => (await app.store.listConsents(user.id)).length }
  }

  it('stops syncing until the runner agrees again, and lets them take or delete their data', async () => {
    const { app, browser, user, fetched, rows } = await setup(['storage', 'adult'])
    const me = await browser.me()
    assert.deepEqual([me.needsConsent, me.consents], [['storage'], { storage: false, ai: false, adult: true }])
    const before = fetched()
    const { results } = (await browser.post('/sync')).json
    assert.deepEqual(results.map((item) => item.status), ['needs_consent'])
    const night = await createBrowser(app).get('/cron/sync', { headers: { authorization: 'Bearer cron' } })
    assert.deepEqual([night.json.synced, night.json.failed, night.json.skipped], [0, 0, 1])
    assert.equal(fetched(), before)
    assert.ok((await app.store.listConnections(user.id))[0].syncClaimedAt >= app.clock.now) // at the back of the line
    assert.equal((await browser.get('/today')).status, 200)
    assert.equal((await browser.get('/export')).json.runs.length, 1)

    app.clock.now = '2027-01-01T10:00:00.000Z'
    const renewed = (await browser.put('/consents', { storage: true })).json
    assert.deepEqual(renewed, { consents: { storage: true, ai: false, adult: true }, needsConsent: [] })
    const count = await rows()
    await browser.put('/consents', { storage: true })
    assert.equal(await rows(), count)
    assert.equal((await browser.post('/sync')).json.results[0].status, 'ok')
    assert.equal(fetched(), before + 1)
  })

  it('still unlinks and deletes', async () => {
    const { app, browser, user } = await setup(['storage'])
    const [{ id }] = (await browser.me()).connections
    assert.equal((await browser.delete(`/connections/${id}?runs=delete`)).status, 200)
    assert.equal((await browser.delete('/me', { confirm: 'DELETE' })).status, 200)
    assert.equal(await app.store.getUser(user.id), null)
  })

  it('drops pushed runs meanwhile', async () => {
    const app = createTestApp({ env: { GARMIN_WEBHOOK_SECRET: 'hook' } })
    const browser = await signedIn(app, { brand: 'garmin' })
    const { user } = await browser.me()
    const push = async (providerRunId) => {
      const run = makeRun({ provider: 'garmin', providerRunId })
      const sleep = [{ providerUserId: 'garmin-account', date: '2026-12-29', minutes: 400 }]
      await createBrowser(app).post('/webhooks/garmin/hook', { runs: [{ providerUserId: 'garmin-account', run }], sleep })
      return (await app.store.listRuns(user.id)).length + (await app.store.listSleep(user.id)).length
    }
    await app.store.addConsent({ userId: user.id, kind: 'storage', granted: true, version: OLD, at: NOW })
    assert.equal(await push('one'), 0)
    await browser.put('/consents', { storage: true })
    assert.equal(await push('two'), 2)
  })

  it('stops AI wording until renewed, and takes a no for an answer', async () => {
    const { app, browser } = await setup(['ai'])
    const [{ id }] = (await browser.get('/runs')).json.runs
    const reason = async () => (await browser.post(`/runs/${id}/wording`)).json.reason
    assert.deepEqual((await browser.me()).needsConsent, ['ai'])
    assert.equal(await reason(), 'no_consent')
    assert.equal(app.requests.some((item) => item.url.includes('groq')), false)
    await browser.put('/consents', { ai: true })
    assert.equal(await reason(), 'failed')
    const other = await setup(['ai', 'storage'])
    assert.deepEqual((await other.browser.me()).needsConsent, ['storage', 'ai'])
    assert.deepEqual((await other.browser.put('/consents', { ai: false, storage: true })).json, {
      consents: { storage: true, ai: false, adult: true }, needsConsent: [],
    })
  })
})

describe('notices', () => {
  it('shows a notice until it is read, to the people it is for', async () => {
    const app = createTestApp()
    const ann = await signedIn(app, { account: 'ann' })
    const ben = await signedIn(app, { account: 'ben' })
    const demo = createBrowser(app)
    await demo.post('/demo')
    const { user } = await ann.me()
    const all = await app.store.addNotice({ title: 'To all', body: 'What leaked, and what to do.', at: '2026-12-30T11:00:00.000Z' })
    const own = await app.store.addNotice({ userId: user.id, title: 'To Ann', body: 'Yours too.', at: '2026-12-30T12:00:00.000Z' })
    app.clock.now = '2026-12-30T13:00:00.000Z'
    const late = await signedIn(app, { account: 'late' }) // joined after it, so it is not about them
    const titles = async (browser) => (await browser.me()).notices.map((item) => item.title)
    assert.deepEqual((await ann.me()).notices[1], { id: all.id, title: 'To all', body: 'What leaked, and what to do.', at: '2026-12-30T11:00:00.000Z' })
    assert.deepEqual([await titles(ann), await titles(ben)], [['To Ann', 'To all'], ['To all']])
    assert.deepEqual([await titles(late), await titles(demo), await titles(createBrowser(app))], [[], [], []])

    for (const [browser, id] of [[ben, own.id], [late, all.id], [ann, 'nonsense'], [ann, user.id]]) {
      assert.equal((await browser.post(`/notices/${id}/read`)).status, 404)
    }
    assert.equal((await createBrowser(app).post(`/notices/${all.id}/read`)).status, 401)
    assert.deepEqual((await ann.post(`/notices/${all.id}/read`)).json, { ok: true })
    assert.deepEqual([await titles(ann), await titles(ben)], [['To Ann'], ['To all']])
    assert.deepEqual((await ann.get('/export')).json.notices.map(({ title, readAt }) => [title, readAt]), [
      ['To Ann', null], ['To all', '2026-12-30T13:00:00.000Z'],
    ])
  })
})

describe('sample runner', () => {
  it('is hidden unless switched on', async () => {
    for (const DEMO_MODE of ['false', '', undefined]) {
      const browser = createBrowser(createTestApp({ env: { DEMO_MODE } }))
      assert.equal((await browser.post('/demo')).status, 404)
      assert.equal((await browser.me()).demoAvailable, false)
    }
  })

  it('fills every page, and never reaches an AI or a brand', async () => {
    const app = createTestApp({ env: { GROQ_API_KEY: 'key' } })
    const browser = createBrowser(app)
    assert.equal((await browser.post('/demo')).status, 201)
    const me = await browser.me()
    assert.equal(me.user.isDemo, true)
    assert.equal(me.onboarded, true)
    assert.equal(me.demoAvailable, true)
    const { runs } = (await browser.get('/runs')).json
    assert.ok(runs.length > 10)
    assert.ok(runs.every((run) => run.provider === 'demo'))
    assert.ok(runs.some((run) => run.isRace && run.officialTimeSec))
    assert.equal((await browser.get('/today')).json.safe.status, 'ok')
    assert.ok((await browser.get('/records')).json.records.length)
    const { history } = (await browser.get('/race?distanceM=5000')).json
    assert.equal(history.total, 1)
    const { checkIns } = (await browser.get('/checkins')).json
    assert.ok(checkIns.length && checkIns.every((item) => runs.some((run) => run.id === item.runId)))
    await browser.put('/consents', { ai: true })
    assert.equal((await browser.post(`/runs/${runs[0].id}/wording`)).json.reason, 'demo')
    assert.deepEqual((await browser.post('/sync')).json, { results: [] })
    assert.deepEqual(app.requests, [])
  })

  it('replaces an earlier sample but never a real session', async () => {
    const app = createTestApp()
    const visitor = createBrowser(app)
    await visitor.post('/demo')
    const first = (await visitor.me()).user.id
    await visitor.post('/demo')
    assert.notEqual((await visitor.me()).user.id, first)
    assert.equal(await app.store.getUser(first), null)
    const runner = await signedIn(app)
    assert.equal((await runner.post('/demo')).status, 409)
    assert.equal((await runner.me()).user.isDemo, false)
  })

  it('is limited per address', async () => {
    const app = createTestApp()
    for (let i = 0; i < 10; i += 1) assert.equal((await createBrowser(app).post('/demo')).status, 201)
    assert.equal((await createBrowser(app).post('/demo')).status, 429)
  })
})

describe('export and delete', () => {
  const setup = async () => {
    const app = createTestApp()
    app.brands.coros.state.meta = { region: 'eu', accessToken: 'meta-token-value', nested: { clientSecret: 'meta-secret-value', ok: 1 }, revocationEndpoint: 'https://brand.example/revoke' }
    app.brands.coros.state.sleep = [{ date: '2026-12-29', minutes: 420 }]
    const browser = await signedIn(app)
    await browser.post('/checkins', { pain: 1, area: 'knee', note: 'My note' })
    await browser.put('/profile', { goalDistanceM: 10000 })
    await browser.get('/today')
    return { app, browser }
  }

  it('exports everything held, without tokens', async () => {
    const { app, browser } = await setup()
    const response = await browser.get('/export')
    assert.equal(response.headers['content-disposition'], 'attachment; filename="stride-circle-2026-12-30.json"')
    assert.equal(response.headers['cache-control'], 'no-store')
    const data = response.json
    assert.equal(data.user.profile.goalDistanceM, 10000)
    assert.equal(data.connections[0].providerUserId, 'coros-account')
    assert.deepEqual(data.connections[0].meta, { region: 'eu', nested: { ok: 1 }, revocationEndpoint: 'https://brand.example/revoke' })
    assert.deepEqual(
      ['consents', 'runs', 'checkIns', 'sleep', 'visits'].map((key) => data[key].length),
      [2, 1, 1, 1, 1],
    )
    assert.ok(data.predictions.length)
    const { tokens } = await app.store.findConnection('coros', 'coros-account')
    for (const secret of [tokens, 'access-token-value', 'refresh-token-value', 'meta-token-value', 'meta-secret-value', '"tokens"']) {
      assert.equal(response.text.includes(secret), false, secret)
    }
  })

  it('says who received data, which runs came without detail and when syncs ran', async () => {
    const run = makeRun({ detail: 'summary', splits: [] })
    const app = createTestApp({ env: { STORE: 'supabase', VERCEL: '1' } })
    const browser = await signedIn(app, { runs: [run] })
    const companies = async () => (await browser.get('/export')).json.receivers.map((item) => item.company)
    assert.deepEqual(await companies(), ['Supabase', 'Vercel', 'COROS', 'Open-Meteo'])
    await browser.put('/consents', { ai: true })
    await browser.put('/consents', { ai: false })
    await browser.link('polar')
    const { connections, runs, receivers } = (await browser.get('/export')).json
    assert.deepEqual(receivers.map((item) => item.company), ['Supabase', 'Vercel', 'COROS', 'Polar', 'Open-Meteo', 'Groq'])
    assert.ok(receivers.every((item) => item.received.length > 20))
    assert.equal(receivers.at(-1).since, NOW)
    assert.equal(runs[0].providerRunId, run.providerRunId)
    const { lastSyncAt, lastSyncStartedAt, fetchedUpTo, runIdsWithoutFullDetail } = connections[0]
    assert.deepEqual([lastSyncAt, lastSyncStartedAt, fetchedUpTo, runIdsWithoutFullDetail], [NOW, NOW, NOW, [run.providerRunId]])
    const demo = createBrowser(createTestApp())
    await demo.post('/demo')
    assert.deepEqual((await demo.get('/export')).json.receivers, [])
  })

  it('sends a ten-year history in pieces, every run once, where one answer that size is refused by the host', async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [] })
    const { id } = (await browser.me()).user
    await storeRunner(app.store, id, inventRunner(NOW, { days: 3650, perWeek: 6.5, seed: 5, copies: 0.2 }))
    // Three watches' copies of one run that start in the same millisecond, right where the first page of 400 ends.
    const edge = (await app.store.listRuns(id, { limit: 400 })).at(-1)
    await app.store.upsertRuns(id, ['polar', 'garmin'].map((provider) => ({ ...makeRun({ provider, providerRunId: 'twin' }), startAt: edge.startAt })))
    const all = await app.store.listRuns(id)
    const reads = []
    const { listRuns } = app.store
    app.store.listRuns = async (...args) => {
      const rows = await listRuns.apply(app.store, args)
      reads.push(rows.length)
      return rows
    }
    const response = await browser.get('/export')
    // Vercel sends back at most 4.5 MB in one piece. This is more, and no piece comes near it.
    assert.ok(response.text.length > 4.5 * 1024 * 1024, String(response.text.length))
    assert.ok(response.parts.length >= all.length / 400)
    assert.ok(Math.max(...response.parts.map((part) => part.length)) < 1024 * 1024)
    assert.ok(Math.max(...reads) <= 400, 'never more than one page of runs in memory')
    assert.equal(response.headers['cache-control'], 'no-store')
    const { runs, ...rest } = response.json
    assert.deepEqual(runs.map((run) => run.id).sort(), all.map((run) => run.id).sort())
    // Each run as it is stored, with the day it had on the runner's clock written out beside the start in UTC.
    assert.deepEqual(runs.find((run) => run.id === edge.id), JSON.parse(JSON.stringify({ ...edge, localDay: runDay(edge.startAt, edge.utcOffsetMin) })))
    assert.deepEqual(Object.keys(rest), ['exportedAt', 'user', 'connections', 'consents', 'checkIns', 'sleep', 'predictions', 'visits', 'notices', 'receivers'])
    assert.equal(rest.checkIns.length, (await app.store.listCheckIns(id)).length)

    // Asking only whether it is there sends nothing and reads no runs beyond the first page.
    const cookie = [...browser.jar].map(([name, value]) => `${name}=${value}`).join('; ')
    reads.length = 0
    const head = await send(app.handler, 'HEAD', '/api/export', { headers: { cookie, 'sec-fetch-site': 'same-origin' } })
    assert.deepEqual([head.status, head.parts.length, head.text], [200, 0, undefined])
    assert.ok(reads.reduce((sum, rows) => sum + rows, 0) <= 403, String(reads))

    // A database that fails half way must not leave half a file that looks whole.
    let calls = 0
    app.store.listRuns = async (...args) => {
      if ((calls += 1) > 4) throw new Error('database gone: secret-value')
      return listRuns.apply(app.store, args)
    }
    const broken = await browser.get('/export')
    assert.deepEqual([broken.cutOff, broken.text], [true, undefined])
    assert.ok(broken.parts.length > 0)
    assert.throws(() => JSON.parse(broken.parts.join('')))
    assert.deepEqual(app.logs.map((entry) => entry.where), ['GET /export'])
    assert.doesNotMatch(JSON.stringify(app.logs), /secret-value/)
    // One that fails before anything was sent is an ordinary error answer.
    app.store.listRuns = async () => { throw new Error('database gone') }
    const failed = await browser.get('/export')
    assert.deepEqual([failed.status, failed.json.error.code, failed.parts.length], [500, 'server_error', 0])
  })

  it('deletes only after a clear confirmation, and then everything', async () => {
    const { app, browser } = await setup()
    const other = await signedIn(app, { account: 'other' })
    const { user } = await browser.me()
    for (const body of [undefined, {}, { confirm: 'delete' }, { confirm: true }]) {
      assert.equal((await browser.delete('/me', body)).status, 400)
    }
    const stolen = new Map(browser.jar)
    app.brands.coros.state.fail = { revoke: providerError('temporary') }
    assert.deepEqual((await browser.delete('/me', { confirm: 'DELETE' })).json, { ok: true, unconfirmed: ['coros'] })
    assert.equal(app.brands.coros.named('revoke').length, 1)
    assert.equal(browser.jar.size, 0)
    const { store } = app
    const left = await Promise.all([
      store.listConnections(user.id), store.listRuns(user.id), store.listCheckIns(user.id), store.listConsents(user.id),
      store.listSleep(user.id), store.listVisits(user.id), store.listPredictions(user.id),
    ])
    assert.equal(await store.getUser(user.id), null)
    assert.ok(left.every((rows) => rows.length === 0))
    const ghost = createBrowser(app)
    for (const [name, value] of stolen) ghost.jar.set(name, value)
    assert.equal((await ghost.get('/runs')).status, 401)
    assert.equal((await other.get('/runs')).json.runs.length, 1)
  })
})
