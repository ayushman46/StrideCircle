import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { createBrowser, createTestApp, NOW, providerError, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'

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
    for (let i = 0; i < 60; i += 1) assert.equal((await visitor.get(`/accuracy?x=${i}`)).status, 200)
    const response = await visitor.get('/accuracy?x=60')
    assert.deepEqual([response.status, response.headers['cache-control']], [429, 'no-store'])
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

  it('uses the goal distance when none is given', async () => {
    const browser = await signedIn(createTestApp())
    assert.equal((await browser.get('/race')).json.race.distanceM, 5000)
    await browser.put('/profile', { goalDistanceM: 10000 })
    assert.equal((await browser.get('/race')).json.race.distanceM, 10000)
  })

  it('publishes accuracy only from 20 races up', async () => {
    const app = createTestApp()
    let counts = { races: 19, inside: 15 }
    app.store.accuracySummary = async () => counts
    const visitor = createBrowser(app)
    assert.deepEqual((await visitor.get('/accuracy')).json, { races: null, inside: null, ready: false })
    counts = { races: 20, inside: 16 }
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
      { declaredRace: { distanceM: 5000, timeSec: 300, date: '2026-12-01' } }, { declaredRace: { distanceM: 5000, timeSec: 1500, date: null } },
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

describe('AI wording', () => {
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
      for (const GARMIN_AI_ALLOWED of [undefined, 'false', 'TRUE', '1']) {
        const { json, asked } = await compared(providers, { GARMIN_AI_ALLOWED })
        assert.deepEqual([json.source, json.reason, asked], ['code', 'brand_rules', 0])
        assert.ok(json.text)
      }
      const allowed = await compared(providers, { GARMIN_AI_ALLOWED: 'true' })
      assert.deepEqual([allowed.json.source, allowed.asked], ['ai', 1])
    }
    assert.equal((await compared(['coros', 'coros', 'coros', 'coros'])).json.source, 'ai')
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
    assert.equal(body.model, 'llama-3.1-8b-instant')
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

  it('accepts only a plain yes or no, and only for AI', async () => {
    const browser = await signedIn(createTestApp())
    for (const body of [{}, { ai: 'true' }, { ai: true, adult: false }, { storage: true }]) {
      assert.equal((await browser.put('/consents', body)).status, 400)
    }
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
    app.brands.coros.state.meta = { region: 'eu', accessToken: 'meta-token-value', nested: { clientSecret: 'meta-secret-value', ok: 1 } }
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
    assert.deepEqual(data.connections[0].meta, { region: 'eu', nested: { ok: 1 } })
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

  it('deletes only after a clear confirmation, and then everything', async () => {
    const { app, browser } = await setup()
    const other = await signedIn(app, { account: 'other' })
    const { user } = await browser.me()
    for (const body of [undefined, {}, { confirm: 'delete' }, { confirm: true }]) {
      assert.equal((await browser.delete('/me', body)).status, 400)
    }
    const stolen = new Map(browser.jar)
    app.brands.coros.state.fail = { revoke: providerError('temporary') }
    assert.deepEqual((await browser.delete('/me', { confirm: 'DELETE' })).json, { ok: true })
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
