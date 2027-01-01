import assert from 'node:assert/strict'
import { describe, it, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { MAX_FILE_BYTES } from '../../shared/import/limits.js'
import { runsFromFiles } from '../../src/lib/runfiles.js'
import { csvRows, startOf } from '../../src/lib/runfiles/csv.js'
import { LIMITS, WHY, readRunFiles } from '../../src/lib/runfiles/read.js'
import { unpack } from '../../src/lib/runfiles/unpack.js'
import { makeFit, makeTcx, makeZip, SPORT, SUB } from '../providers/helpers.js'
import { random } from '../providers/fuzz-lib.js'
import * as watch from '../providers/watch-files.js'

// Every run in here is invented. The places are open water.
const START = '2026-12-20T06:00:00.000Z'
const file = (name, ...parts) => new File(parts, name)
const why = ({ skipped }) => skipped.map((item) => item.why)
const near = (actual, expected, share, what = '') =>
  assert.ok(Math.abs(actual - expected) <= expected * share, `${what} ${actual} is not within ${share * 100}% of ${expected}`)

const NORTH_M = 111_195 // metres in a degree of latitude
const at = (metres, aside = 0) => ({ lat: -40 + metres / NORTH_M, lon: -20 + aside / (NORTH_M * Math.cos((40 * Math.PI) / 180)) })

/** `segments` are lists of [second, { lat, lon }]. */
const gpxTrack = (segments, { type = 'running', start = START } = {}) => `<trk><name>Invented</name>${type === null ? '' : `<type>${type}</type>`}` +
  segments.map((points) => `<trkseg>${points.map(([sec, { lat, lon }]) =>
    `<trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"><ele>4</ele><time>${new Date(Date.parse(start) + sec * 1000).toISOString()}</time></trkpt>`).join('')}</trkseg>`).join('') + '</trk>'
const gpxFile = (tracks, creator = 'Invented watch') =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<gpx creator="${creator}" version="1.1" xmlns="http://www.topografix.com/GPX/1/1">${tracks}</gpx>`
const seconds = (from, to, place) => Array.from({ length: to - from + 1 }, (_, i) => [from + i, place(from + i)])
const gpx = (...args) => file('run.gpx', gpxFile(gpxTrack(...args)))

describe('run files: the same run in every kind of file', () => {
  const expected = { startAt: START, distanceM: 4500, movingSec: 1500 }

  it('reads FIT, with the time zone of the watch', async () => {
    const { runs, skipped } = await runsFromFiles([file('a.fit', makeFit())])
    assert.deepEqual(runs, [{ ...expected, utcOffsetMin: 330, source: 'a.fit' }])
    assert.deepEqual(skipped, [])
  })

  it('reads TCX, also with spaces before the XML', async () => {
    for (const before of ['', '          ', '\ufeff']) {
      const { runs, skipped } = await runsFromFiles([file('a.tcx', before + makeTcx())])
      assert.deepEqual(runs, [{ ...expected, utcOffsetMin: null, source: 'a.tcx' }])
      assert.deepEqual(skipped, [])
    }
  })

  it('reads GPX', async () => {
    const { runs: [run], skipped } = await runsFromFiles([gpx([seconds(0, 1500, (s) => at(s * 3))])])
    assert.deepEqual(skipped, [])
    assert.equal(run.startAt, START)
    near(run.distanceM, 4500, 0.002)
    near(run.movingSec, 1500, 0.01)
  })

  it('reads each of them gzipped, whatever the name says', async () => {
    for (const [name, content] of [['a.fit.gz', makeFit()], ['a.tcx.gz', makeTcx()], ['a.gpx', gpxFile(gpxTrack([seconds(0, 1500, (s) => at(s * 3))]))]]) {
      const { runs, skipped } = await runsFromFiles([file(name, gzipSync(content))])
      assert.deepEqual(skipped, [])
      assert.equal(runs.length, 1)
      near(runs[0].distanceM, 4500, 0.002)
    }
  })

  it('takes a FileList-like thing, and nothing at all', async () => {
    assert.equal((await runsFromFiles({ length: 1, 0: file('a.fit', makeFit()) })).runs.length, 1)
    for (const none of [null, undefined, [], { length: 0 }]) assert.deepEqual(await runsFromFiles(none), { runs: [], skipped: [] })
  })

  it('leaves pauses out of the moving time', async () => {
    const { runs: [run] } = await runsFromFiles([file('a.fit', makeFit({ seconds: 1800, pauses: [[600, 900]] }))])
    assert.equal(run.movingSec, 1500)
  })
})

describe('run files: the distance of a GPX track', () => {
  const one = async (...args) => {
    const { runs, skipped } = await runsFromFiles([gpx(...args)])
    assert.deepEqual(skipped, [])
    return runs[0]
  }

  it('leaves out a jump there and back', async () => {
    const run = await one([seconds(0, 1200, (s) => at(s * 3, s === 400 ? 900 : s > 700 && s < 704 ? -2000 : 0))])
    near(run.distanceM, 3600, 0.01)
  })

  it('goes on from the right place after a bad start', async () => {
    const run = await one([seconds(0, 1200, (s) => (s < 3 ? at(-5000, 5000) : at(s * 3)))])
    near(run.distanceM, 3600, 0.01)
  })

  it('counts the way through a tunnel, but not what was done while the watch was paused', async () => {
    const tunnel = seconds(0, 1200, (s) => at(s * 3)).filter(([s]) => s < 500 || s > 560)
    near((await one([tunnel])).distanceM, 3600, 0.01)
    const paused = seconds(0, 600, (s) => at(s * 3))
    const after = seconds(1500, 2100, (s) => at(1800 + 900 + (s - 1500) * 3)) // 900 m on a bus
    for (const segments of [[paused, after], [[...paused, ...after]]]) {
      const run = await one(segments)
      near(run.distanceM, 3600, 0.01)
      near(run.movingSec, 1200, 0.02)
    }
  })

  it('does not grow while someone stands at a light and the GPS wanders', async () => {
    const rng = random(7)
    const wander = () => rng.next() * 2 - 1
    const run = await one([seconds(0, 1500, (s) => at(Math.min(s, 600) * 3 + Math.max(0, s - 900) * 3 + wander(), wander()))])
    near(run.distanceM, 3600, 0.04)
  })

  it('keeps tracks apart, each with its own sport', async () => {
    const track = (type, start) => gpxTrack([seconds(0, 1200, (s) => at(s * 3))], { type, start })
    const { runs, skipped } = await runsFromFiles([file('all.gpx', gpxFile(
      track('Trail Run', '2026-12-22T06:00:00Z') + track('cycling', '2026-12-21T06:00:00Z') + track('running', '2026-12-20T06:00:00Z')))])
    assert.deepEqual(runs.map((run) => run.startAt.slice(0, 10)), ['2026-12-20', '2026-12-22'])
    assert.deepEqual(skipped, [{ name: 'all.gpx', why: WHY['not-a-run'] }])
  })

  it('takes the time zone when the file gives one', async () => {
    const text = gpxFile(gpxTrack([seconds(0, 1200, (s) => at(s * 3))])).replaceAll(/T(\d\d)(:[\d:.]+)Z/g, 'T$1$2+05:30')
    const { runs: [run] } = await runsFromFiles([file('a.gpx', text)])
    assert.deepEqual([run.startAt, run.utcOffsetMin], ['2026-12-20T00:30:00.000Z', 330])
  })
})

describe('run files: a GPX distance is the careful one', () => {
  const rng = random(11)
  const noise = (metres) => metres * Math.sqrt(-2 * Math.log(rng.next() + 1e-9)) * Math.cos(2 * Math.PI * rng.next())
  const noisy = (off) => [seconds(0, 3600, (s) => at(s * 3 + noise(off), noise(off)))]
  const read = async (text) => (await runsFromFiles([file('a.gpx', text)])).runs[0]

  it('is not made longer by points that are some metres off, and says that it was worked out', async () => {
    for (const off of [0, 1, 2, 5]) {
      const run = await read(gpxFile(gpxTrack(noisy(off))))
      assert.ok(run.distanceM <= 10_800 * 1.003 && run.distanceM >= 10_800 * 0.98, `${off} m off: ${run.distanceM}`)
      assert.equal(run.fromPoints, true)
    }
  })

  it('somebody who stands still for half of the time runs nowhere', async () => {
    for (const [off, stops] of [[5, 1], [5, 6], [2, 3]]) {
      const half = 1800 / stops
      const metres = (s) => 3 * (Math.floor(s / (2 * half)) * half + Math.min(half, s % (2 * half)))
      const run = await read(gpxFile(gpxTrack([seconds(0, 3600, (s) => at(metres(s) + noise(off), noise(off)))])))
      assert.ok(run.distanceM <= 5400 * 1.005 && run.distanceM >= 5400 * 0.97, `${off} m off, ${stops} stops: ${run.distanceM}`)
    }
  })

  it('takes the distance in the file when there is one that can be true', async () => {
    const text = gpxFile(gpxTrack(noisy(2)))
    const total = (metres) => text.replace('<trkseg>', `<extensions><gpxtrkx:TrackStatsExtension><gpxtrkx:Distance>${metres}</gpxtrkx:Distance></gpxtrkx:TrackStatsExtension></extensions><trkseg>`)
    const run = await read(total(10_750))
    near(run.distanceM, 10_750, 0.01)
    assert.equal(run.fromPoints, undefined)
    assert.ok((await read(total(99_999))).distanceM < 16_000, 'never more than every step added up')
    assert.equal((await read(total(10.75))).fromPoints, true, 'that was kilometres')
    const last = text.replace(/<\/trkpt>(?=<\/trkseg>)/, '<extensions><gpxdata:distance>10760</gpxdata:distance></extensions></trkpt>')
    near((await read(last)).distanceM, 10_760, 0.01)
  })

  it('gives way to the same run from a file that measured it', async () => {
    const { runs } = await runsFromFiles([file('a.gpx', gpxFile(gpxTrack(noisy(3)))), file('a.tcx', makeTcx({ seconds: 3600, speed: 2.8 }))])
    assert.deepEqual(runs.map((run) => [run.source, run.fromPoints]), [['a.tcx', undefined]])
  })
})

describe('run files: only runs count', () => {
  it('says what a ride, a file without a sport and a planned route are', async () => {
    const points = [seconds(0, 1200, (s) => at(s * 3))]
    const course = watch.fitFile([
      { mesg: 0, fields: [[0, 'enum', 6], [4, 'uint32', watch.fitTime(START)]] },
      { mesg: 12, fields: [[0, 'enum', 1], [1, 'enum', 0]] },
      ...[0, 1, 2].map((i) => watch.record(watch.fitTime(START, i * 60), { d: i * 200 })),
    ])
    for (const [chosen, expected] of [
      [file('a.fit', makeFit({ sport: SPORT.cycling })), 'not-a-run'],
      [file('a.tcx', makeTcx({ sport: 'Biking' })), 'not-a-run'],
      [gpx(points, { type: 'cycling' }), 'not-a-run'],
      [gpx(points, { type: '1' }), 'not-a-run'],
      [gpx(points, { type: '9' }), 'not-a-run'],
      [gpx(points, { type: null }), 'no-sport'],
      [file('course.fit', course), 'no-activity'],
      [file('route.gpx', gpxFile('<rte><rtept lat="1" lon="1"/></rte>')), 'no-activity'],
      [file('route.gpx', gpxFile(gpxTrack(points)).replaceAll(/<time>.*?<\/time>/g, '')), 'no-time'],
      [file('still.gpx', gpxFile(gpxTrack([seconds(0, 60, () => at(0))]))), 'no-distance'],
    ]) {
      const result = await runsFromFiles([chosen])
      assert.deepEqual(result, { runs: [], skipped: [{ name: chosen.name, why: WHY[expected] }] })
    }
  })

  it('knows the number one site writes for a run', async () => {
    const text = (type) => gpxFile(gpxTrack([seconds(0, 1200, (s) => at(s * 3))], { type }), 'StravaGPX')
    assert.equal((await runsFromFiles([file('a.gpx', text('9'))])).runs.length, 1)
    assert.equal((await runsFromFiles([file('a.gpx', text('1'))])).runs.length, 0)
  })

  it('counts both runs of a duathlon, and every run of a TCX file with a week in it', async () => {
    const t = (sec) => watch.fitTime(START, sec)
    const leg = (from, sec, speed) => Array.from({ length: sec + 1 }, (_, i) => watch.record(t(from + i), { d: i * speed }))
    const duathlon = watch.fitFile([
      watch.fileId(t(0)),
      ...leg(0, 1000, 3), ...leg(1100, 1200, 9), ...leg(2400, 600, 3),
      watch.session({ start: t(0), end: t(1000), d: 3000 }),
      watch.session({ start: t(1100), end: t(2300), d: 10800, sport: watch.SPORT.cycling }),
      watch.session({ start: t(2400), end: t(3000), d: 1800 }),
      watch.activity(t(3000), 60, 3),
    ])
    const { runs } = await runsFromFiles([file('duathlon.fit', duathlon)])
    assert.deepEqual(runs.map((run) => Math.round(run.distanceM)), [3000, 1800])
    assert.deepEqual(runs.map((run) => run.utcOffsetMin), [60, 60])

    const day = (n) => /<Activity [\s\S]*<\/Activity>/.exec(makeTcx({ start: `2026-12-2${n}T06:00:00Z`, sport: n === 2 ? 'Biking' : 'Running' }))[0]
    const week = await runsFromFiles([file('week.tcx', watch.tcxFile([3, 1, 2].map(day).join('')))])
    assert.deepEqual(week.runs.map((run) => run.startAt.slice(0, 10)), ['2026-12-21', '2026-12-23'])
  })
})

describe('run files: the same run twice', () => {
  const row = (start, metres, sec) => `"${start}",Run,${(metres / 1000).toFixed(2)},${metres.toFixed(1)},${sec}`
  const table = (...rows) => file('activities.csv', ['Activity Date,Activity Type,Distance,Distance,Moving Time', ...rows].join('\n'))

  it('is there once, with what either file knows', async () => {
    const files = [file('a.tcx', makeTcx({ start: '2026-12-20T06:02:00Z' })), table(row('Dec 20, 2026, 6:01:00 AM', 4600, 1490)), file('a.fit', makeFit())]
    for (const order of [files, files.toReversed()]) {
      const { runs, skipped } = await runsFromFiles(order)
      assert.deepEqual(runs, [{ startAt: START, utcOffsetMin: 330, distanceM: 4500, movingSec: 1500, source: 'a.fit' }])
      assert.deepEqual(skipped, [])
    }
  })

  it('is not the same when the distance, the start or the order of start and end differ', async () => {
    const { runs } = await runsFromFiles([table(
      row('Dec 20, 2026, 6:00:00 AM', 4500, 1500), row('Dec 20, 2026, 6:01:00 AM', 5500, 1500), row('Dec 20, 2026, 6:05:00 AM', 4500, 1500),
      row('Dec 20, 2026, 7:00:00 AM', 400, 90), row('Dec 20, 2026, 7:02:30 AM', 400, 91),
    )])
    assert.equal(runs.length, 5)
  })
})

describe('run files: the list of activities from a full export', () => {
  const HEADER = 'Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Filename,Elapsed Time,Moving Time,Distance,Max Speed'
  const line = ({ id = 1, date = 'Dec 20, 2026, 6:00:00 AM', type = 'Run', shown = '10.02', metres = '10021.5', moving = '3000.0', note = '' }) =>
    `${id},"${date}",Invented,${type},"${note}",3100,${shown},activities/${id}.fit.gz,3100.0,${moving},${metres},4.1`
  const read = async (rows, header = HEADER) => runsFromFiles([file('activities.csv', [header, ...rows].join('\r\n'))])

  it('takes the metres and not the km', async () => {
    const { runs, skipped } = await read([
      line({ note: 'Two lines,\nand a ""quote""' }), line({ date: '22 Dec 2026, 18:30:00', type: 'Trail Run', shown: '5.00', metres: '5001', moving: '' }),
      line({ type: 'Ride', shown: '40.1', metres: '40100' }), line({ type: 'Swim', shown: '1,500', metres: '1500' }),
    ])
    assert.deepEqual(runs, [
      { startAt: START, utcOffsetMin: null, distanceM: 10021.5, movingSec: 3000, source: 'activities.csv' },
      { startAt: '2026-12-22T18:30:00.000Z', utcOffsetMin: null, distanceM: 5001, movingSec: null, source: 'activities.csv' },
    ])
    assert.deepEqual(why({ skipped }), ['2 activities in this file are not runs.'])
  })

  it('takes the metres when the other column is in miles, or cannot be read', async () => {
    assert.equal((await read([line({ shown: '6.23' })])).runs[0].distanceM, 10021.5)
    assert.equal((await read([line({ shown: '"10,02"' })])).runs[0].distanceM, 10021.5)
  })

  it('refuses distances that could be km or miles, and believes a stated unit', async () => {
    const one = (name, value) => read([`"Dec 20, 2026, 6:00:00 AM",Run,${value},3000`], `Activity Date,Activity Type,${name},Moving Time`)
    const unsure = 'This file does not make clear whether its distances are in km, miles or metres, so no run was taken from it.'
    assert.deepEqual(await one('Distance', '10.02'), { runs: [], skipped: [{ name: 'activities.csv', why: unsure }] })
    assert.deepEqual(why(await read([line({ metres: '10.02' })])), [unsure], 'twice the same number')
    assert.equal((await one('Distance', '10020')).runs[0].distanceM, 10020)
    assert.equal((await one('Distance (km)', '10.02')).runs[0].distanceM, 10020)
    assert.equal((await one('Distance (mi)', '10')).runs.length, 1)
    near((await one('Distance (mi)', '6')).runs[0].distanceM, 9656, 0.001)
  })

  it('leaves out a row that does not fit the others, and says so', async () => {
    const good = Array.from({ length: 12 }, (_, i) => line({ date: `Dec ${i + 1}, 2026, 6:00:00 AM` }))
    const { runs, skipped } = await read([
      ...good, line({ date: 'Dec 14, 2026, 6:00:00 AM', metres: '3000' }), line({ date: '03/04/2026 06:00' }), line({ date: 'Feb 30, 2026, 6:00:00 AM' }),
    ])
    assert.equal(runs.length, 12)
    assert.deepEqual(why({ skipped }), ['2 runs in this file have a date that we could not read.', '1 run in this file has no distance that we can trust.'])
  })

  it('does not take a row faster than anybody can run', async () => {
    assert.deepEqual(why(await read([line({}), line({ moving: '60' })].map((row, i) => row.replace('Dec 20', `Dec 2${i}`)))), [
      '1 run in this file has no distance that we can trust.'])
  })

  it('refuses another table, a table in another language and text that is no table', async () => {
    const columns = 'This table does not have the columns Activity Date, Activity Type and Distance, in English.'
    assert.deepEqual(why(await read(['1,2'], 'Name,Price')), [columns])
    assert.deepEqual(why(await read(['1,2'], 'Aktivitätsdatum,Aktivitätsart,Distanz')), [columns])
    assert.deepEqual(why(await runsFromFiles([file('notes.txt', 'Ran a bit today')])), [WHY.unknown])
    assert.deepEqual(why(await read(['"open'])), [WHY.damaged])
    assert.deepEqual(why(await read([])), ['There are no activities in this file.'])
  })

  it('reads cells and dates exactly', () => {
    assert.deepEqual(csvRows('a,"b,\n""c""",\r\n\r\n,x\n'), [['a', 'b,\n"c"', ''], ['', 'x']])
    for (const [text, iso] of [
      ['Jan 5, 2026, 12:05:09 AM', '2026-01-05T00:05:09.000Z'], ['Jan 5, 2026, 12:05:09\u202fPM', '2026-01-05T12:05:09.000Z'],
      ['5 January 2026 7:05', '2026-01-05T07:05:00.000Z'], ['2026-01-05 07:05:09', '2026-01-05T07:05:09.000Z'],
      ['2026-01-05T07:05:09Z', '2026-01-05T07:05:09.000Z'],
    ]) assert.equal(new Date(startOf(text)).toISOString(), iso)
    for (const text of ['', undefined, '05/01/2026 07:05', 'Jan 32, 2026, 1:00:00 AM', 'Jan 5, 2026, 13:00:00 PM', 'Foo 5, 2026, 1:00:00 AM', 'Jan 5, 1989, 1:00:00 AM']) {
      assert.equal(startOf(text), null, String(text))
    }
  })
})

describe('run files: in a zip file, as Garmin Connect gives them', () => {
  const second = '2026-12-22T06:00:00Z'

  it('one run in one zip file, packed or only stored', async () => {
    for (const method of [0, 8]) {
      const { runs, skipped } = await runsFromFiles([file('activity-1.zip', makeZip({ '1_ACTIVITY.fit': makeFit() }, { method }))])
      assert.deepEqual(runs, [{ startAt: START, distanceM: 4500, movingSec: 1500, utcOffsetMin: 330, source: 'activity-1.zip' }])
      assert.deepEqual(skipped, [])
    }
  })

  it('many files: the runs are read, a ride is named, and what can be no run is passed over', async () => {
    const zip = makeZip({
      'export/a.fit': makeFit(), 'export/b.tcx.gz': gzipSync(makeTcx({ start: second })), 'export/ride.fit': makeFit({ sport: SPORT.cycling }),
      'export/photo.jpg': 'x', 'export/settings.json': '{}', '__MACOSX/export/._a.fit': 'x', 'export/inner.zip': makeZip({ 'c.fit': makeFit() }),
    })
    const { runs, skipped } = await runsFromFiles([file('export.zip', zip)])
    assert.deepEqual(runs.map((run) => run.source), ['a.fit', 'b.tcx.gz'])
    assert.deepEqual(skipped, [{ name: 'ride.fit', why: WHY['not-a-run'] }])
  })

  it('the same run in a zip file and beside it counts once', async () => {
    const { runs } = await runsFromFiles([file('a.zip', makeZip({ 'a.fit': makeFit() })), file('a.fit', makeFit())])
    assert.equal(runs.length, 1)
  })

  it('no run file, a password, cut short, or more than fits: said, and the next file is still read', async () => {
    const good = makeZip({ 'a.fit': makeFit() })
    for (const [bytes, expected] of [
      [makeZip({ 'notes.txt': 'x' }), 'zip-empty'], [makeZip({}), 'zip-empty'], [makeZip({ 'a.fit': makeFit() }, { flags: 1 }), 'zip'],
      [good.subarray(0, good.length - 30), 'zip'], [makeZip({ 'a.fit': Buffer.alloc(MAX_FILE_BYTES + 1) }), 'too-large'],
    ]) {
      const { runs, skipped } = await runsFromFiles([file('a.zip', bytes), file('good.fit', makeFit())])
      assert.equal(runs.length, 1, expected)
      assert.deepEqual(skipped, [{ name: 'a.zip', why: WHY[expected] }])
    }
  })

  it('the limits count the files inside', async () => {
    const zip = makeZip(Object.fromEntries([0, 1, 2].map((i) => [`${i}.fit`, makeFit({ start: `2026-12-2${i}T06:00:00Z` })])))
    const { runs, skipped } = await readRunFiles([file('a.zip', zip)], { ...LIMITS, files: 2 })
    assert.equal(runs.length, 2)
    assert.deepEqual(skipped, [{ name: '2.fit', why: WHY['files-full'] }])
  })
})

describe('run files: a distance corrected on the watch after a treadmill run', () => {
  const read = async (options) => (await runsFromFiles([file('a.fit', makeFit(options))])).runs[0].distanceM

  it('counts, up or down', async () => {
    near(await read({ subSport: SUB.treadmill, corrected: 5000 }), 5000, 0.001)
    near(await read({ subSport: SUB.treadmill, corrected: 4200 }), 4200, 0.001)
  })

  it('does not count outdoors, or when it is no correction', async () => {
    assert.equal(await read({ corrected: 5000 }), 4500)
    assert.equal(await read({ subSport: SUB.treadmill, corrected: 20_000 }), 4500)
  })
})

describe('run files: what is refused', () => {
  it('zip, empty, other and damaged files', async () => {
    const fit = makeFit()
    for (const [chosen, expected] of [
      [file('export.zip', Buffer.from('PK\u0003\u0004rest')), 'zip'], [file('a.fit', ''), 'empty'], [file('a.fit.gz', gzipSync('')), 'empty'],
      [file('photo.jpg', Buffer.from([0xff, 0xd8, 0, 0, 1, 2, 3])), 'unknown'], [file('page.html', '<!DOCTYPE html><html></html>'), 'unknown'],
      [file('a.fit', fit.subarray(0, 5000)), 'damaged'], [file('a.fit.gz', gzipSync(fit).subarray(0, 900)), 'damaged'],
      [file('a.tcx', makeTcx().slice(0, 9000)), 'damaged'],
      [file('a.gpx', '<?xml version="1.0"?><!DOCTYPE gpx [<!ENTITY a "aaaa">]><gpx><name>&a;</name></gpx>'), 'doctype'],
      [file('a.xml', '<!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>'), 'doctype'],
      [file('a.gpx', `<gpx ${Array.from({ length: 5000 }, (_, i) => `a${i}="1"`).join(' ')}></gpx>`), 'damaged'],
      [{ name: 'gone.fit', size: 3, arrayBuffer: async () => { throw new DOMException('gone', 'NotFoundError') } }, 'unopened'],
    ]) {
      const { runs, skipped } = await runsFromFiles([chosen, file('good.fit', fit)])
      assert.equal(runs.length, 1, 'the good file is still read')
      assert.deepEqual(skipped, [{ name: chosen.name, why: WHY[expected] }])
    }
  })

  it('a file over the limit, before it is opened, and a small file that unpacks to more', async () => {
    const huge = { name: 'huge.fit', size: MAX_FILE_BYTES + 1, arrayBuffer: () => assert.fail('it was opened'), slice: () => new Blob(['ab']) }
    const fullExport = { ...huge, name: 'export.zip', slice: () => new Blob(['PK']) }
    assert.deepEqual(why(await runsFromFiles([fullExport])), [WHY.zip])
    assert.deepEqual(why(await runsFromFiles([huge, file('bomb.gz', gzipSync(Buffer.alloc(MAX_FILE_BYTES + 1)))])), [WHY['too-large'], WHY['too-large']])
    await assert.rejects(unpack(new Uint8Array(gzipSync(Buffer.alloc(5000))), 4999), { reason: 'too-large' })
    assert.equal((await unpack(new Uint8Array(gzipSync(Buffer.alloc(5000))), 5000)).length, 5000)
  })

  it('too many files, too much together and too long, one line for each file left out', async () => {
    const files = [0, 1, 2].map((i) => file(`${i}.fit`, makeFit({ start: `2026-12-2${i}T06:00:00Z` })))
    for (const [limits, reason, read] of [[{ files: 2 }, 'files-full', 2], [{ totalBytes: 10 }, 'bytes-full', 1], [{ ms: -1 }, 'slow', 0]]) {
      const { runs, skipped } = await readRunFiles(files, { ...LIMITS, ...limits })
      assert.equal(runs.length, read)
      assert.deepEqual(skipped, files.slice(read).map(({ name }) => ({ name, why: WHY[reason] })))
    }
  })

  it('says it in plain words', () => {
    for (const sentence of Object.values(WHY)) {
      assert.match(sentence, /^[A-Z].*\.$/)
      assert.doesNotMatch(sentence, /[!\u2013\u2014]|strava|parse|invalid/i)
    }
  })
})

test('run files: a tag with no end is refused, in TCX and in GPX', async () => {
  const long = `a="${'x'.repeat(10_050)}"`
  for (const [name, text] of [['a.tcx', makeTcx().replace('<Activity ', `<Activity ${long} `)], ['a.gpx', gpxFile(gpxTrack([seconds(0, 1200, (s) => at(s * 3))])).replace('<trk>', `<trk ${long}>`)]]) {
    assert.deepEqual(why(await runsFromFiles([file(name, text)])), [WHY.damaged], name)
  }
})

test('run files: damaged files of every kind end in an answer', async () => {
  const rng = random(41)
  const table = 'Activity Date,Activity Type,Distance,Distance,Moving Time\n"Dec 20, 2026, 6:00:00 AM",Run,4.50,4500,1500\n'
  const sources = [makeFit({ seconds: 300 }), makeTcx({ seconds: 300 }), gpxFile(gpxTrack([seconds(0, 300, (s) => at(s * 3))])), table].map((text) => Buffer.from(text))
  for (let i = 0; i < 400; i += 1) {
    const bytes = Buffer.from(sources[i % 4])
    for (let n = 0; n < 1 + (i % 9); n += 1) bytes[Math.floor(rng.next() * bytes.length)] = Math.floor(rng.next() * 256)
    const changed = i % 4 === 0 ? watch.fixChecksums(bytes) : bytes
    const { runs, skipped } = await runsFromFiles([file('x', i % 3 ? changed : gzipSync(changed))])
    for (const run of runs) {
      assert.deepEqual(Object.keys(run).filter((key) => key !== 'fromPoints'), ['startAt', 'utcOffsetMin', 'distanceM', 'movingSec', 'source'])
      assert.ok(run.distanceM > 0 && run.distanceM <= 1_000_000 && Number.isFinite(Date.parse(run.startAt)))
    }
    for (const item of skipped) assert.equal(typeof item.why, 'string')
  }
})
