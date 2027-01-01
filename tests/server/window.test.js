import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  explainRun, honestRecords, mergeRuns, painPattern, raceRange, safeDistance, scorePredictions, simplePlan, weeklyAction,
} from '../../shared/engine/index.js'
import { emptyProfile } from '../../server/lib/validate.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { createTestApp, NOW, signedIn } from './helpers/app.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'
import { inventRunner, storeRunner } from './helpers/runners.js'

const DAY_MS = 86_400_000
const plain = (value) => JSON.parse(JSON.stringify(value))
const later = (days) => new Date(Date.parse(NOW) + days * DAY_MS).toISOString()

/**
 * The loader these pages had before: every run and every check-in the runner has, then the engine. Kept here as
 * the yardstick. What the pages answer now, from a few months of runs, has to be the same.
 */
const wholeHistory = async (store, user) => {
  const [stored, checkIns] = await Promise.all([store.listRuns(user.id), store.listCheckIns(user.id)])
  const runs = mergeRuns(stored)
  const keptIds = new Set(runs.map((run) => run.id))
  const kept = new Map()
  for (const run of stored) {
    if (keptIds.has(run.id)) continue
    const apart = (other) => Math.abs(Date.parse(other.startAt) - Date.parse(run.startAt))
    const near = runs.filter((other) => other.provider !== run.provider && apart(other) <= 180_000).sort((a, b) => apart(a) - apart(b))
    const match = near.find((other) => mergeRuns([other, run]).length === 1) ?? near[0]
    if (match) kept.set(run.id, match.id)
  }
  const keptId = (id) => kept.get(id) ?? id
  // A run in the list names the copies that went into it, so the website knows them when it meets them again.
  const listed = (run) => {
    const copyIds = stored.filter((copy) => kept.get(copy.id) === run.id).map((copy) => copy.id)
    return copyIds.length ? { ...run, copyIds } : run
  }
  return {
    stored, runs, keptId, listed, checkIns: checkIns.map((item) => ({ ...item, runId: keptId(item.runId) })), profile: { ...emptyProfile(), ...user.profile },
  }
}

/** Counts the rows every read hands back, so a test can say how much of a history a page touched. */
const counting = (store) => {
  const read = { runs: 0, checkIns: 0, bytes: 0 }
  for (const [name, kind] of [['listRuns', 'runs'], ['listRaceRuns', 'runs'], ['listCheckIns', 'checkIns']]) {
    const real = store[name]
    store[name] = async (...args) => {
      const rows = await real.apply(store, args)
      read[kind] += rows.length
      read.bytes += JSON.stringify(rows).length
      return rows
    }
  }
  return read
}

// Each is somebody the rules treat differently. `at` are the days after NOW on which the pages are asked.
const RUNNERS = {
  'runs four times a week, for three years': { days: 1095, perWeek: 4, seed: 11 },
  'runs every day, for ten years': { days: 3650, perWeek: 6.5, seed: 12, checks: 0.1 },
  'has run for two weeks': { days: 14, perWeek: 3, seed: 13, checks: 0.8 },
  'runs once a fortnight': { days: 1500, perWeek: 0.5, seed: 14 },
  'came back five days ago from two months off': { days: 900, perWeek: 4, breaks: [[66, 6]], seed: 15 },
  'came back ten days ago from seven months off': { days: 900, perWeek: 4, breaks: [[220, 11]], seed: 16 },
  'came back a fortnight ago from two years off, and wears two watches': { days: 1300, perWeek: 3, breaks: [[745, 15]], copies: 0.7, seed: 17 },
  'last ran six weeks ago': { days: 700, perWeek: 4, breaks: [[41, 0]], seed: 18 },
  'last ran a year ago': { days: 1000, perWeek: 4, breaks: [[365, 0]], seed: 19 },
  'wears two watches': { days: 500, perWeek: 5, copies: 0.9, seed: 20, checks: 0.6 },
  'has had a sore knee for ten months': {
    days: 800, perWeek: 4, seed: 21, pain: [{ from: 310, to: 2, every: 13, area: 'knee', pain: 2 }],
    planted: [{ daysAgo: 312, km: 31, pace: 350 }],
  },
  'has had a sore calf for a year and a half, and a new sore shin': {
    days: 900, perWeek: 3, seed: 22, pain: [{ from: 540, to: 4, every: 19, area: 'calf', pain: 1 }, { from: 9, to: 1, every: 4, area: 'shin', pain: 3 }],
  },
  'was sore long ago and is not now': { days: 700, perWeek: 4, seed: 23, pain: [{ from: 400, to: 170, every: 10, area: 'hip', pain: 2 }] },
  'stopped a run seven months ago and never said how it went': {
    days: 700, perWeek: 3, seed: 26, checks: 0, pain: [{ from: 210, to: 210, every: 1, area: 'calf', pain: 3 }],
  },
  'stopped a run seven months ago and says so now that it has gone': {
    days: 700, perWeek: 3, seed: 27, checks: 0,
    pain: [{ from: 210, to: 210, every: 1, area: 'calf', pain: 3 }, { from: 3, to: 3, every: 1, area: null, pain: 0 }],
  },
  'was much faster two years ago': {
    days: 1000, perWeek: 4, seed: 24, pace: (daysAgo) => (daysAgo > 600 ? 255 : 370),
    planted: [{ daysAgo: 700, km: 10, pace: 215, extra: { isRace: true, raceDistanceM: 10000, officialTimeSec: 2150 } }],
  },
  'ran a marathon five months ago and little since': {
    days: 600, perWeek: 4, breaks: [[150, 30]], seed: 25,
    planted: [{ daysAgo: 152, km: 42.3, pace: 330, extra: { isRace: true, raceDistanceM: 42195, officialTimeSec: 13950 } }],
  },
}

const setUp = async (app, name, options) => {
  const browser = await signedIn(app, { account: name, runs: [] })
  const { id } = (await browser.me()).user
  await storeRunner(app.store, id, inventRunner(NOW, options))
  await browser.put('/profile', { goalDistanceM: 10000, planWanted: true })
  return { browser, id }
}

/** Every answer a runner can ask for, next to what the whole history says it should be. */
const compare = async (app, browser, id, label) => {
  const nowIso = app.clock.now
  const user = await app.store.getUser(id)
  const whole = await wholeHistory(app.store, user)
  const { runs, checkIns, profile } = whole
  const same = (actual, expected, what) => assert.deepEqual(plain(actual), plain(expected), `${label}: ${what}`)
  const newest = [...runs].sort((a, b) => (a.startAt < b.startAt ? 1 : -1))

  for (const plannedKm of [undefined, 14]) {
    const { json } = await browser.get(`/today${plannedKm ? `?plannedKm=${plannedKm}` : ''}`)
    same(json.safe, safeDistance({ runs, profile, checkIns, nowIso, plannedKm }), 'how far is safe')
    same(json.weekly, weeklyAction({ runs, profile, checkIns, nowIso }), 'this week')
    same(json.pain, painPattern({ checkIns, runs, nowIso, profile }), 'pain')
    const run = newest[0]
    same(json.lastRun, run ? { run, explanation: explainRun({ run, runs, checkIns }), checkedIn: checkIns.some((item) => item.runId === run.id) } : null, 'the last run')
  }
  same((await browser.get('/plan')).json.plan, simplePlan({ runs, profile, checkIns, nowIso }), 'the plan')
  for (const distanceM of [5000, 10000, 21097.5, 42195]) {
    same((await browser.get(`/race?distanceM=${distanceM}`)).json.race, raceRange({ runs, profile, checkIns, distanceM, nowIso }), `the race range for ${distanceM} m`)
  }
  const history = scorePredictions({ predictions: await app.store.listPredictions(id), races: runs.filter((run) => run.isRace) })
  same((await browser.get('/race')).json.history, history, 'the races so far')
  same((await browser.get('/records')).json, honestRecords({ runs }), 'the records, and how sure we are of them')
  same((await browser.get('/runs?limit=40')).json.runs, newest.slice(0, 40).map(whole.listed), 'the list of runs')
  const list = (await browser.get('/checkins')).json
  // Every check-in is listed. One made on the second copy of a run names the copy that is shown, for the last five
  // months. An older one keeps the id it was made with, which opens the same run.
  same(list.checkIns.map((item) => ({ ...item, runId: whole.keptId(item.runId) })), checkIns, 'the check-ins')
  const recent = list.checkIns.filter((item) => Date.parse(item.at) >= Date.parse(nowIso) - 150 * DAY_MS)
  assert.ok(recent.every((item) => item.runId === whole.keptId(item.runId)), `${label}: recent check-ins name the kept copy`)
  same(list.pain, painPattern({ checkIns, runs, nowIso }), 'pain on the check-in page')
  // Single runs from all over the history, and the ids of second copies, which lead to the copy that was kept.
  const dropped = whole.stored.filter((run) => whole.keptId(run.id) !== run.id)
  const picked = [...newest.filter((_, i) => i < 3 || i % Math.ceil(newest.length / 12) === 0), newest.at(-1), ...dropped.slice(0, 3), dropped.at(-1)]
  for (const item of picked.filter(Boolean)) {
    const run = runs.find((other) => other.id === whole.keptId(item.id))
    same((await browser.get(`/runs/${item.id}`)).json, {
      run, explanation: explainRun({ run, runs, checkIns }), checkIn: checkIns.find((checkIn) => checkIn.runId === run.id) ?? null,
    }, `the run of ${item.startAt}`)
  }
}

describe('answers from a few months of runs', () => {
  for (const [name, { at = [0, 1, 9, 30], ...options }] of Object.entries(RUNNERS)) {
    it(`are what the whole history gives, for somebody who ${name}`, async () => {
      const app = createTestApp()
      const { browser, id } = await setUp(app, name, options)
      for (const days of at) {
        app.clock.now = later(days)
        await compare(app, browser, id, `after ${days} days`)
      }
    })
  }

  it('are the same from the database as from memory', async () => {
    for (const name of ['came back a fortnight ago from two years off, and wears two watches', 'has had a sore knee for ten months']) {
      const app = createTestApp({ store: createSupabaseStore({ getClient: () => createFakeSupabase({ now: () => new Date(app.clock.now) }) }) })
      const { browser, id } = await setUp(app, name, RUNNERS[name])
      await compare(app, browser, id, name)
    }
  })

  it('still say so after a sync, a check-in and a race mark have changed things', async () => {
    const app = createTestApp()
    const { browser, id } = await setUp(app, 'changes', { days: 800, perWeek: 4, seed: 31, copies: 0.3 })
    app.clock.now = later(2)
    const [fresh] = inventRunner(later(2), { days: 0, perWeek: 7, seed: 32 }).runs
    app.brands.coros.state.runs = [{ ...fresh, providerRunId: 'fresh' }]
    assert.equal((await browser.post('/sync')).json.results[0].added, 1)
    const [run, , third] = (await browser.get('/runs?limit=3')).json.runs
    assert.equal((await browser.post('/checkins', { runId: run.id, pain: 2, area: 'calf', side: 'left', effort: 7 })).status, 201)
    assert.equal((await browser.put(`/runs/${third.id}`, { isRace: true, raceDistanceM: 5000, officialTimeSec: 1500 })).status, 200)
    await compare(app, browser, id, 'after changes')
  })

  it('still hold to pain that stopped a run more than 150 days ago, until the runner says that it has gone', async () => {
    const app = createTestApp()
    const { browser } = await setUp(app, 'never said', RUNNERS['stopped a run seven months ago and never said how it went'])
    const before = (await browser.get('/today')).json
    assert.equal(before.safe.rest, true)
    assert.equal(before.safe.headline, 'Do not run yet. First tell us how your right calf is now.')
    assert.equal((await browser.post('/checkins', { pain: 0 })).status, 201)
    assert.match((await browser.get('/today')).json.safe.headline, /^You reported right calf pain\. Keep today short and easy: /)
  })

  it('an answer near the edge of the 150 days does not hide the pains before it, which make a pattern with a later one', async () => {
    const app = createTestApp()
    const { browser, id } = await setUp(app, 'pattern', { days: 700, perWeek: 3, seed: 28, checks: 0 })
    for (const [daysAgo, pain] of [[161, 1], [155, 1], [147.5, 0], [146, 1]]) {
      await app.store.addCheckIn({ userId: id, runId: null, at: later(-daysAgo), pain, area: pain ? 'knee' : null, side: null, effort: null, note: null })
    }
    const { json } = await browser.get('/today')
    assert.equal(json.safe.headline, 'Do not run yet. First tell us how your knee is now.')
    await compare(app, browser, id, 'a pattern across the edge')
  })

  it('a check-in without pain at the edge of the 150 days does not hide a pain from the same day just before them', async () => {
    const app = createTestApp()
    const { browser, id } = await setUp(app, 'edge', { days: 700, perWeek: 3, seed: 28, checks: 0 })
    const back = (hours) => new Date(Date.parse(NOW) - 150 * DAY_MS - hours * 3_600_000).toISOString()
    await app.store.addCheckIn({ userId: id, runId: null, at: back(1), pain: 3, area: 'calf', side: 'left', effort: null, note: null })
    await app.store.addCheckIn({ userId: id, runId: null, at: back(-4), pain: 0, area: null, side: null, effort: null, note: null })
    for (const hours of [0, 3, 5, 12, 30]) {
      app.clock.now = later(hours / 24)
      const { json } = await browser.get('/today')
      assert.equal(json.safe.rest, true, `${hours} hours on`)
      assert.ok((await browser.get('/plan')).json.plan.days.every((day) => day.kind === 'rest'), `${hours} hours on`)
    }
    await compare(app, browser, id, 'at the edge')
  })

  it('read a few months of a ten-year history, where every page used to read all of it', async () => {
    const app = createTestApp()
    const { browser, id } = await setUp(app, 'heavy', RUNNERS['runs every day, for ten years'])
    const all = await app.store.listRuns(id)
    assert.ok(all.length > 3300, String(all.length))
    const read = counting(app.store)
    const reading = async (path) => {
      Object.assign(read, { runs: 0, checkIns: 0, bytes: 0 })
      assert.equal((await browser.get(path)).status, 200)
      return { ...read }
    }
    const whole = JSON.stringify(all).length
    // About 150 days at 6.5 runs a week is 140 runs. Before, each of these read all 3,400.
    for (const path of ['/today', '/plan', '/race?distanceM=10000', '/checkins', `/runs/${all[0].id}`, `/runs/${all.at(-1).id}`, '/runs?limit=20']) {
      const { runs, bytes } = await reading(path)
      assert.ok(runs <= 160, `${path} read ${runs} runs`)
      assert.ok(bytes < whole / 15, `${path} read ${bytes} of ${whole} bytes`)
    }
    // The records are the one page that needs every run. It reads them without what it does not use.
    const records = await reading('/records')
    assert.equal(records.runs, all.length)
    assert.ok(records.bytes < whole * 0.55, `${records.bytes} of ${whole} bytes`)
    // Saving the ranges after a sync reads the same few months.
    Object.assign(read, { runs: 0, checkIns: 0, bytes: 0 })
    app.clock.now = later(1)
    await browser.post('/sync')
    assert.ok(read.runs <= 500, `a sync read ${read.runs} runs`)
  })

  it('judge what is a walk or a ride by how the runner runs now', async () => {
    // The one thing a few months of runs can answer differently, and on purpose. Somebody ran at 4:15 per km two
    // years ago and jogs at 7:00 now. A long outing at 10:00 per km is a walk next to the old pace and a slow run
    // next to today's. The whole history leaves it out as a walk; these pages go by the last five months.
    const app = createTestApp()
    const { browser, id } = await setUp(app, 'slower', {
      days: 1000, perWeek: 5, seed: 41, checks: 0, pace: (daysAgo) => (daysAgo > 300 ? 255 : 420),
      planted: [{ daysAgo: 3, km: 24, pace: 600, extra: { sport: 'run' } }],
    })
    const user = await app.store.getUser(id)
    const { runs, checkIns, profile } = await wholeHistory(app.store, user)
    const fromAll = safeDistance({ runs, profile, checkIns, nowIso: NOW })
    const fromRecent = (await browser.get('/today')).json.safe
    assert.notDeepEqual(plain(fromRecent), plain(fromAll))
    // What it reads is the last 150 days, and the 30 runs before those when it has fewer than that to go by.
    const recent = runs.filter((run) => run.startAt >= later(-150))
    assert.ok(recent.length > 60)
    assert.deepEqual(plain(fromRecent), plain(safeDistance({ runs: recent, profile, checkIns, nowIso: NOW })))
  })
})
