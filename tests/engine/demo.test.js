import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { buildDemoRunner } from '../../shared/demo.js'
import * as engine from '../../shared/engine/index.js'
import { deepFreeze, seeded, strings } from './helpers.js'

const nowIso = '2026-06-30T03:15:00.000Z'
const demo = deepFreeze(buildDemoRunner(nowIso))
const { runs, profile, checkIns, predictions, sleep } = demo
const input = { runs, profile, checkIns, nowIso }
const latest = runs[runs.length - 1]

describe('the sample runner', () => {
  test('same time in, same runner out', () => {
    assert.deepEqual(buildDemoRunner(nowIso), demo)
    assert.throws(() => buildDemoRunner('nonsense'), TypeError)
  })
  test('about 14 weeks at 3 or 4 runs a week, all in the past, ending yesterday or today', () => {
    const days = (Date.parse(nowIso) - Date.parse(runs[0].startAt)) / 86400000
    assert.ok(days > 91 && days < 99)
    assert.ok(runs.length >= 14 * 2.7 && runs.length <= 14 * 4)
    assert.ok(runs.every((r) => Date.parse(r.startAt) + r.elapsedSec * 1000 < Date.parse(nowIso)))
    assert.ok(Date.parse(nowIso) - Date.parse(latest.startAt) < 2 * 86400000)
  })
  test('runs have the contract shape, without ids', () => {
    const keys = [
      'provider', 'providerRunId', 'startAt', 'utcOffsetMin', 'name', 'sport', 'distanceM', 'elapsedSec', 'timerSec',
      'pausedSec', 'pauseCount', 'elevationGainM', 'avgHr', 'maxHr', 'startLat', 'startLon', 'efforts', 'splits',
      'detail', 'weather', 'sleepMin', 'isRace', 'raceDistanceM', 'officialTimeSec',
    ].sort()
    runs.forEach((run, i) => {
      assert.deepEqual(Object.keys(run).sort(), keys)
      assert.equal(run.providerRunId, `demo-${i + 1}`)
      assert.equal(run.provider, 'demo')
      assert.equal(run.startLat, null)
      assert.ok(run.weather && run.sleepMin > 0 && run.avgHr > 100 && run.splits.length >= 4)
      assert.equal(sleep.find((s) => s.date === run.startAt.slice(0, 10)).minutes, run.sleepMin)
    })
    const ids = new Set(runs.map((r) => r.providerRunId))
    assert.ok(checkIns.every((c) => ids.has(c.providerRunId)))
  })
  test('the latest run is slower, mostly because of heat', () => {
    const answer = engine.explainRun({ run: latest, runs, checkIns })
    assert.equal(answer.verdict, 'slower')
    assert.deepEqual(answer.reasons.map((r) => [r.kind, r.strength]), [['heat', 'likely'], ['sleep', 'possible']])
    assert.match(answer.reasons[0].text, /earlier hot runs/)
  })
  test('the watch and the unbroken 5 km record differ', () => {
    const five = engine.honestRecords({ runs }).records.find((r) => r.distanceM === 5000)
    assert.equal(five.differs, true)
    assert.ok(five.nonstop.sec - five.watch.sec > 120)
    assert.ok(five.watch.pausedSec > 400)
    assert.notEqual(five.watch.runId, five.nonstop.runId)
  })
  test('one past race, checked against an estimate made before it', () => {
    const races = runs.filter((r) => r.isRace)
    const { items, hits, total } = engine.scorePredictions({ predictions, races })
    assert.equal(races.length, 1)
    assert.equal(total, 1)
    assert.equal(hits, 1)
    assert.ok(Date.parse(predictions[0].madeAt) < Date.parse(races[0].startAt))
    assert.equal(items[0].reconstructed, false)
  })
  test('one hilly run, and pain that does not need a physiotherapist', () => {
    assert.equal(runs.filter((r) => r.elevationGainM / (r.distanceM / 1000) > 20).length, 1)
    assert.equal(checkIns.filter((c) => c.pain >= 1).length, 2)
    assert.equal(engine.painPattern(input).status, 'watch')
  })
  test('works at any hour', () => {
    for (const at of ['2026-01-01T00:00:00Z', '2026-03-01T23:59:59Z', '2028-02-29T12:00:00Z']) {
      const other = buildDemoRunner(at)
      assert.ok(other.runs.every((r) => Date.parse(r.startAt) < Date.parse(at)))
      assert.equal(engine.explainRun({ run: other.runs.at(-1), runs: other.runs, checkIns: [] }).verdict, 'slower')
    }
  })
})

/** Every kind of answer, for the sample runner and for a few difficult ones. */
function everyAnswer(data) {
  const answers = []
  for (const plannedKm of [undefined, 5, 11, 15, 40]) answers.push(['safe', engine.safeDistance({ ...data, plannedKm })])
  for (const run of data.runs) answers.push(['explain', engine.explainRun({ run, ...data })])
  for (const distanceM of [1000, 5000, 8000, 10000, 21097.5, 42195, null]) {
    answers.push(['race', engine.raceRange({ ...data, distanceM })])
  }
  answers.push(['pain', engine.painPattern(data)], ['weekly', engine.weeklyAction(data)])
  return answers
}

const hurt = (pain, daysAgo, area = 'knee') => ({
  at: new Date(Date.parse(nowIso) - daysAgo * 86400000).toISOString(),
  pain,
  area,
  side: 'left',
})
const situations = [
  input,
  { ...input, runs: [] },
  { ...input, runs: runs.slice(0, 5) },
  { ...input, checkIns: [hurt(1, 1)] },
  { ...input, checkIns: [hurt(2, 1, 'it_band')] },
  { ...input, checkIns: [hurt(3, 1, null)] },
  { ...input, checkIns: [hurt(1, 1), hurt(1, 5), hurt(1, 9)] },
]

describe('house style', () => {
  const all = situations.flatMap((s) => [...everyAnswer(s), ['plan', engine.simplePlan(s)]])

  test('calm, plain text with no broken values', () => {
    for (const text of all.flatMap(([, answer]) => strings(answer))) {
      assert.doesNotMatch(text, /!|\u2014|\u2013|NaN|undefined|null|Infinity|non-?stop/i, text)
      assert.doesNotMatch(text, /prevent|guaranteed|diagnos|you should have|your fault|too slow/i, text)
    }
  })
  test('answers carry the shared fields, with one-sentence headlines', () => {
    for (const [kind, answer] of all) {
      if (kind === 'plan') continue
      assert.ok(answer.headline.length > 10 && answer.headline.length <= 110, answer.headline)
      assert.equal(answer.headline.match(/[.?](?:\s|$)/g).length <= 2, true, answer.headline)
      assert.equal(typeof answer.detail, 'string')
      if (kind === 'pain' || kind === 'weekly') continue
      assert.ok(['high', 'medium', 'low'].includes(answer.confidence))
      assert.ok(answer.caveat === null || typeof answer.caveat === 'string')
      for (const row of answer.numbers) assert.deepEqual(Object.keys(row), ['label', 'value'])
    }
  })
  test('our own wording passes the check we apply to AI wording', () => {
    for (const [kind, answer] of all) {
      if (kind === 'plan') continue
      const facts = engine.factsForAi(kind, answer)
      for (const text of [answer.headline, answer.detail.slice(0, 600)]) {
        assert.deepEqual(engine.checkAiText(text, facts), { ok: true, reason: null }, text)
      }
    }
  })
})

describe('robustness', () => {
  test('answers do not depend on the order of the runs, and never change them', () => {
    const random = seeded(8)
    const shuffled = deepFreeze([...runs].sort(() => random() - 0.5))
    const a = everyAnswer({ ...input, runs: shuffled })
    const b = everyAnswer(input)
    const text = (answers) => answers.map((x) => JSON.stringify(x)).sort()
    assert.deepEqual(text(a), text(b))
    assert.deepEqual(engine.simplePlan({ ...input, runs: shuffled }), engine.simplePlan(input))
  })
  test('rubbish in every field is survived', () => {
    const rubbish = [null, undefined, NaN, 'x', {}, [], -1, Infinity]
    const broken = rubbish.flatMap((bad) =>
      Object.keys(latest).map((key) => ({ ...latest, id: `${key}`, [key]: bad })),
    )
    const badCheckIns = rubbish.flatMap((bad) => [bad, { at: bad, pain: bad, area: bad, effort: bad }])
    for (const bad of rubbish) {
      const data = { runs: broken, checkIns: badCheckIns, profile: bad, nowIso }
      assert.doesNotThrow(() => everyAnswer(data))
      assert.doesNotThrow(() => engine.simplePlan(data))
      assert.doesNotThrow(() => engine.honestRecords(data))
      assert.doesNotThrow(() => engine.mergeRuns(broken))
      const odd = { runs: bad, checkIns: bad, profile: bad, nowIso: bad, predictions: bad, races: bad }
      for (const f of ['safeDistance', 'raceRange', 'painPattern', 'weeklyAction', 'simplePlan', 'honestRecords', 'scorePredictions', 'explainRun']) {
        assert.doesNotThrow(() => engine[f](odd), `${f} with ${String(bad)}`)
      }
    }
  })
  test('the engine never reads the clock', async () => {
    const { readdir, readFile } = await import('node:fs/promises')
    const root = new URL('../../shared/', import.meta.url)
    const files = (await readdir(root, { recursive: true })).filter((f) => f.endsWith('.js'))
    assert.ok(files.length > 8)
    for (const file of files) {
      const code = await readFile(new URL(file, root), 'utf8')
      assert.doesNotMatch(code, /Date\.now|new Date\(\)|Math\.random|performance\.|from 'node:|process\./, file)
    }
  })
})
