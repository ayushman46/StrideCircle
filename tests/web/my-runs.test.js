import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { parseFit } from '../../shared/import/fit.js'
import { toRun } from '../../shared/import/run.js'
import { parseTcx } from '../../shared/import/tcx.js'
import { HISTORY_DAYS, runsInWindow } from '../../shared/runs-window.js'
import { addRead } from '../../src/lib/planfill.js'
import { countedRuns } from '../../src/lib/counted.js'
import { handedOver, handOver, saidUnwell, sayUnwell } from '../../src/lib/handover.js'
import {
  engineRuns, forgetRuns, hasTimes, heldOut, joinKept, keepRuns, lacksEffort, raceOf, readKept, readKeptRuns, readLines, recordsOf, removeRuns, saidOfFiles, todayOf,
} from '../../src/lib/myruns.js'
import { whenBefore } from '../../src/lib/plancheck.js'
import { runsFromFiles } from '../../src/lib/runfiles.js'
import { makeFit, makeTcx } from '../providers/helpers.js'
import { createTestApp, NOW, signedIn } from '../server/helpers/app.js'

// Every run in here is invented.
const ago = (days, hour = 7) => new Date(Date.parse('2026-12-30T00:00:00Z') - days * 86_400_000 + hour * 3_600_000).toISOString()
const FILES = [
  ['long.fit', makeFit({ start: ago(12), seconds: 4200, speed: 2.9, pauses: [[1800, 1950]], offsetMin: 60 })],
  ['tempo.fit', makeFit({ start: ago(9), seconds: 2000, speed: 3.6, hr: 171, pauses: [[700, 760]], offsetMin: 60 })],
  ['easy.fit', makeFit({ start: ago(6), seconds: 2400, speed: 2.7, hr: 138, still: [900, 960], offsetMin: 60 })],
  ['longer.tcx', makeTcx({ start: ago(3), seconds: 4500, speed: 2.95, pause: [2000, 2120] })],
  ['home.fit', makeFit({ start: ago(20), seconds: 1500, speed: 3.1, subSport: 1, offsetMin: 60 })],
  ['mountain.fit', makeFit({ start: ago(40), seconds: 5000, speed: 2.4, subSport: 3, offsetMin: 60 })],
  ['ancient.fit', makeFit({ start: ago(HISTORY_DAYS + 30), seconds: 3000, speed: 3.3, offsetMin: 60 })],
  ['fast.tcx', makeTcx({ start: ago(100), seconds: 1500, speed: 6.2 })],
]
const file = (name, content) => new File([content], name)
const read = (list = FILES) => runsFromFiles(list.map(([name, content]) => file(name, content)), { whole: true })
const gpx = (start, metres = 6000) => `<?xml version="1.0"?><gpx creator="Invented" version="1.1"><trk><type>running</type><trkseg>${Array.from({ length: metres / 30 + 1 }, (_, i) =>
  `<trkpt lat="${(-40 + (i * 30) / 111_195).toFixed(7)}" lon="-20"><time>${new Date(Date.parse(start) + i * 10_000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`

/** An answer without the ids of its runs, which the server and the page each make up. */
const bare = (answer) => JSON.parse(JSON.stringify(answer, (key, value) => (['runId', 'longestRunId'].includes(key) ? undefined : value)))

const memory = () => {
  const values = new Map()
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, String(value)), removeItem: (key) => void values.delete(key) }
}
beforeEach(() => {
  globalThis.localStorage = memory()
})
afterEach(() => {
  delete globalThis.localStorage
})

describe('a runner\'s own files: the same runs through the server and on the page', () => {
  it('give the same answers: today, with and without a plan, the records and every race', async () => {
    // What a linked brand does with the same bytes (server/providers/coros.js and polar.js), then the real store and routes.
    const imported = FILES.map(([name, content], i) => toRun({
      provider: 'coros', providerRunId: `run-${i}`, parsed: name.endsWith('.fit') ? parseFit(content) : parseTcx(content),
      fallbackOffsetMin: -new Date(ago(0)).getTimezoneOffset(),
    }))
    const browser = await signedIn(createTestApp(), { runs: imported })
    const all = engineRuns((await read()).runs)
    assert.equal(all.length, FILES.length)

    const today = (await browser.get('/today')).json.safe
    assert.equal(today.status, 'ok')
    assert.equal(today.held, true, 'the weekly hold is part of this history')
    assert.deepEqual(bare(todayOf(all, NOW)), bare(today))
    for (const km of [8, 14.5, 30]) {
      assert.deepEqual(bare(todayOf(all, NOW, km)), bare((await browser.get(`/today?plannedKm=${km}`)).json.safe), String(km))
    }
    const records = (await browser.get('/records')).json
    assert.ok(records.records.length >= 4)
    assert.deepEqual(bare(recordsOf(all, NOW)), bare(records))
    for (const distanceM of [5000, 10000, 21097.5, 42195]) {
      const { race } = (await browser.get(`/race?distanceM=${distanceM}`)).json
      assert.ok(race.status === 'ok' || race.status === 'needs_input')
      assert.deepEqual(bare(raceOf(all, NOW, distanceM)), bare(race), String(distanceM))
    }
  })

  it('look at the same stretch of time: 150 days, and older runs for somebody back from a break', () => {
    const run = (days) => ({ startAt: ago(days) })
    const many = Array.from({ length: 60 }, (_, i) => run(200 + i))
    assert.equal(runsInWindow([run(1), ...many], NOW).length, 31)
    const recent = Array.from({ length: 40 }, (_, i) => run(30 + i))
    assert.equal(runsInWindow([...recent, ...many], NOW).length, 40)
    assert.deepEqual(runsInWindow([], NOW), [])
  })

  it('say which run the distance comes from', async () => {
    const all = engineRuns((await read()).runs)
    const safe = todayOf(all, NOW)
    assert.equal(all.find((run) => run.id === safe.longestRunId).startAt, ago(3))
  })

  it('keep the engine\'s rules: no run in 30 days, and past a marathon', async () => {
    const back = engineRuns((await read([['old.fit', makeFit({ start: ago(40) })]])).runs)
    assert.equal(todayOf(back, NOW).status, 'returning')
    assert.equal(todayOf([], NOW).status, 'needs_input')
    const far = engineRuns((await read([['ultra.tcx', makeTcx({ start: ago(10), seconds: 18_000, speed: 2.6, every: 20 })]])).runs)
    assert.equal(todayOf(far, NOW).beyond, true)
  })
})

describe('a runner\'s own files: what a file cannot say', () => {
  it('is left out: a GPX file or a table gives a distance, and no time over a distance', async () => {
    const table = `Activity Date,Activity Type,Distance,Distance,Moving Time\n"Dec 20, 2026, 8:00:00 AM",Run,11.00,11001,3600\n`
    const { runs } = await read([['a.gpx', gpx(ago(5))], ['activities.csv', table]])
    const all = engineRuns(runs)
    assert.equal(all.length, 2)
    assert.equal(hasTimes(all), false)
    assert.deepEqual(recordsOf(all, NOW).records, [])
    assert.equal(raceOf(all, NOW, 5000).status, 'needs_input')
    assert.equal(todayOf(all, NOW).longestKm, 11)
  })

  it('comes from the better copy, whichever was read earlier', async () => {
    const start = ago(5)
    for (const list of [[['a.gpx', gpx(start, 4500)], ['b.fit', makeFit({ start })]], [['b.fit', makeFit({ start })], ['a.gpx', gpx(start, 4500)]]]) {
      const { runs } = await read(list)
      assert.equal(runs.length, 1)
      assert.ok(runs[0].facts.efforts.length)
      assert.equal(runs[0].source, 'b.fit')
    }
  })

  it('is asked for by nobody else: without `whole` the reader gives what it always gave', async () => {
    const { runs } = await runsFromFiles([file(...FILES[0])])
    assert.deepEqual(Object.keys(runs[0]).sort(), ['distanceM', 'movingSec', 'source', 'startAt', 'utcOffsetMin'])
  })

  it('a recording too fast to place is held back until the runner calls it a race', async () => {
    const { runs } = await read([['quick.tcx', makeTcx({ start: ago(4), seconds: 1500, speed: 5.9 })], ['easy.fit', FILES[2][1]]])
    const before = engineRuns(runs)
    const [item] = heldOut(before, [], NOW)
    assert.equal(item.why, 'unsure')
    assert.match(todayOf(before, NOW).detail, /open it and choose “This was a race”/)
    const after = engineRuns(runs, [item.run.id])
    assert.ok(todayOf(after, NOW).longestKm > todayOf(before, NOW).longestKm)
    assert.deepEqual(heldOut(after, [item.run.id], NOW).map(({ why }) => why), ['race'])
  })
})

describe('a runner\'s own files: what was read, in words', () => {
  it('names days and counts, and no distance', async () => {
    const { runs } = await read([...FILES, ['late.fit', makeFit({ start: ago(-2) })]])
    const lines = readLines(runs, NOW)
    assert.match(lines[0], /^9 runs, from \d+ \w+ 2026 to 1 January 2027\.$/)
    assert.equal(lines[1], '1 run is dated later than now, so no answer uses it.')
    assert.doesNotMatch(lines.join(' '), /\d ?km/)
    assert.deepEqual(readLines([], NOW), ['We found no run in these files.'])
  })
})

describe('a runner\'s own files: kept on this device', () => {
  it('keeps dates, distances and times, and gives the same distance and records again', async () => {
    const { runs } = await read()
    const all = engineRuns(runs)
    assert.equal(keepRuns(runs), true)
    const text = localStorage.getItem('stride-runs')
    assert.doesNotMatch(text, /\.fit|\.tcx|lat|lon|hr|heart|elev|climb|name|weather|pain|well/i)
    assert.deepEqual([...new Set(JSON.parse(text).runs.flatMap(Object.keys))].sort(),
      ['at', 'best', 'guessed', 'm', 'moving', 'offset', 'paused', 'quick', 'sport', 'whole'])
    const kept = readKeptRuns()
    const again = engineRuns(kept)
    assert.deepEqual(todayOf(again, NOW), todayOf(all, NOW))
    assert.deepEqual(recordsOf(again, NOW), recordsOf(all, NOW))
    // The race range reads heart rate, so it waits for the files. Chosen again, they take the place of what was kept.
    assert.equal(lacksEffort(kept, NOW), true)
    assert.equal(lacksEffort(runs, NOW), false)
    const both = addRead({ runs: kept, skipped: [] }, await read()).runs
    assert.equal(both.length, runs.length)
    assert.equal(lacksEffort(both, NOW), false)
    forgetRuns()
    assert.equal(readKeptRuns(), null)
  })

  it('keeps that a run was a race', async () => {
    const { runs } = await read([['quick.tcx', makeTcx({ start: ago(4), seconds: 1500, speed: 5.9 })]])
    const [{ id }] = engineRuns(runs)
    keepRuns(runs, [id])
    assert.equal(engineRuns(readKeptRuns())[0].isRace, true)
  })

  it('uses nothing when a part of it is not as we wrote it, and says when the browser refuses', async () => {
    const { runs } = await read()
    keepRuns(runs)
    const good = JSON.parse(localStorage.getItem('stride-runs'))
    const spoil = [
      (kept) => { kept.v = 2 }, (kept) => { kept.runs = [] }, (kept) => { kept.runs[0].m = '12' }, (kept) => { kept.runs[0].at = 'yesterday' },
      (kept) => { kept.runs[0].offset = 9000 }, (kept) => { kept.runs[1].best = [[5000, -1, 2, 3]] }, (kept) => { kept.runs[1] = null },
    ]
    for (const change of spoil) {
      const bad = structuredClone(good)
      change(bad)
      localStorage.setItem('stride-runs', JSON.stringify(bad))
      assert.equal(readKeptRuns(), null, String(change))
    }
    localStorage.setItem('stride-runs', '{')
    assert.equal(readKeptRuns(), null)
    localStorage.setItem = () => { throw new DOMException('full', 'QuotaExceededError') }
    assert.equal(keepRuns(runs), false)
    assert.equal(localStorage.getItem('stride-runs'), null)
  })
})

it('a runner\'s own files: Plan check gets when, how far and how long, and no more', async () => {
  const { runs } = await read()
  handOver(runs, 13, runs[0])
  const { files, longestKm, longestRun } = handedOver()
  assert.equal(longestKm, 13)
  assert.deepEqual(longestRun, { startAt: runs[0].startAt, utcOffsetMin: runs[0].utcOffsetMin })
  assert.equal(files.runs.length, runs.length)
  for (const run of files.runs) assert.deepEqual(Object.keys(run).sort(), ['distanceM', 'isCounted', 'movingSec', 'source', 'startAt', 'utcOffsetMin'])
  handOver(null)
  assert.equal(handedOver(), null)
})

it('a runner\'s own files: the day of the longest run says how long before the plan it was, when both days are known', () => {
  assert.deepEqual([99, 93, 92, 86, 85, 79, 78, 40].map((day) => whenBefore(day, 100)), ['7', '7', '14', '14', '21', '21', '30', '30'])
  assert.deepEqual([whenBefore(100, 100), whenBefore(101, 100), whenBefore(99, null), whenBefore(null, 100)], [null, null, null, null])
})

describe('a runner\'s own files: what counts', () => {
  const easy = (n) => [`easy${n}.fit`, makeFit({ start: ago(3 + n * 3), seconds: 2400, speed: 2.8, offsetMin: 60 })]
  const ride = ['ride.fit', makeFit({ start: ago(2), seconds: 6000, speed: 6.75, offsetMin: 60 })]

  it('a recording that is left out goes nowhere, until it is called a race', async () => {
    const { runs } = await read([easy(0), easy(1), easy(2), easy(3), easy(4), easy(5), ride])
    const { counted, leftOut } = countedRuns(runs, [], NOW)
    assert.deepEqual(leftOut.map(({ run }) => Math.round(run.distanceM)), [40500])
    assert.equal(counted.length, 6)
    assert.ok(counted.every((run) => run.distanceM < 10_000))
  })

  it('what was judged on one page is not judged again on the other', async () => {
    const { runs } = await read([['quick.tcx', makeTcx({ start: ago(4), seconds: 1500, speed: 5.9 })], easy(1)])
    const [{ run }] = countedRuns(runs, [], NOW).leftOut
    assert.equal(countedRuns(runs, [run.id], NOW).counted.length, 2)
    handOver(countedRuns(runs, [run.id], NOW).counted)
    assert.equal(countedRuns(handedOver().files.runs, [], NOW).counted.length, 2)
    handOver(null)
  })

  it('never says that the runner did not run', async () => {
    for (const list of [[], [['old.fit', makeFit({ start: ago(40) })]]]) {
      const safe = saidOfFiles(todayOf(engineRuns((await read(list)).runs), NOW))
      assert.equal(safe.headline, 'We found no run from the last 30 days in your files that we can count.')
      assert.doesNotMatch(`${safe.headline} ${safe.detail}`, /you have no runs/)
    }
    const all = engineRuns((await read()).runs)
    assert.deepEqual(saidOfFiles(todayOf(all, NOW)), todayOf(all, NOW))
  })

  it('a recording of a second has a reason', async () => {
    const { runs } = await read([['short.tcx', makeTcx({ start: ago(3), seconds: 5, speed: 3 })]])
    assert.ok(readLines(runs, NOW).includes('1 recording is shorter than 200 m, so no answer counts it.'))
  })

  it('two tabs: no run is lost, the last word about a race counts, and Remove says so', async () => {
    const [one, two] = [await read([easy(0), easy(1)]), await read([easy(1), easy(2)])]
    keepRuns(two.runs, [engineRuns(two.runs)[0].id], true)
    const [raced] = engineRuns(two.runs)
    const mine = joinKept(one, [], readKept())
    assert.equal(mine.files.runs.length, 3)
    assert.equal(mine.files.inPart, true)
    assert.deepEqual(mine.races, [], 'this tab wrote last about a run it has')
    assert.deepEqual(joinKept(one, [], readKept(), true).races, [raced.id])
    const seen = []
    localStorage.setItem = (key, value) => seen.push(value)
    removeRuns()
    assert.deepEqual([seen, localStorage.getItem('stride-runs')], [['removed'], null])
  })

  it('ill is remembered for the day, until something else is said', () => {
    assert.equal(saidUnwell(), false)
    sayUnwell(true)
    assert.equal(saidUnwell(), true)
    sayUnwell(false)
    assert.equal(saidUnwell(), false)
  })
})
