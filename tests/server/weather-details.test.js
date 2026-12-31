import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { addWeather, canHaveWeather } from '../../server/lib/weather.js'
import { makeRun } from './helpers/data.js'

const NOW = '2026-12-30T10:00:00.000Z'
const DAY_MS = 86_400_000
const ago = (days) => new Date(Date.parse(NOW) - days * DAY_MS).toISOString()
const placed = (fields = {}) => makeRun({ startLat: 1, startLon: 2, ...fields })

/** Answers every hour asked for. The temperature is the hour of the day, so a reading shows which hour was used. */
const byHour = (url, change = {}) => {
  const from = Date.parse(url.searchParams.get('start_date'))
  const to = Date.parse(url.searchParams.get('end_date')) + DAY_MS
  const time = []
  for (let at = from; at < to; at += 3_600_000) time.push(new Date(at).toISOString().slice(0, 16))
  const same = (value) => time.map(() => value)
  return {
    hourly: {
      time, temperature_2m: time.map((text) => Number(text.slice(11, 13))), relative_humidity_2m: same(60),
      dew_point_2m: same(9), apparent_temperature: same(8), ...change,
    },
  }
}
const lookUp = async (runs, { answer = (url) => Response.json(byHour(url)), ...options } = {}) => {
  const requests = []
  const fetchImpl = async (address, init) => {
    const url = new URL(address)
    requests.push({ url, init, source: url.host.split('.')[0], from: url.searchParams.get('start_date'), to: url.searchParams.get('end_date') })
    return answer(url)
  }
  const result = await addWeather(runs, { fetchImpl, env: {}, nowMs: Date.parse(NOW), ...options })
  return { result, requests }
}
const temperatures = (result) => result.map((run) => run.weather?.tempC ?? null)

describe('weather details', () => {
  it('is that of the hour nearest to the middle of the run', async () => {
    const run = (time, elapsedSec) => placed({ startAt: `2026-12-29T${time}:00.000Z`, elapsedSec })
    const { result } = await lookUp([run('06:00', 3600), run('06:00', 3500), run('06:00', 7200), run('06:40', null), run('06:20', 0)])
    assert.deepEqual(temperatures(result), [7, 6, 7, 7, 6])
    assert.deepEqual(result[0].weather, { tempC: 7, humidity: 60, dewPointC: 9, apparentC: 8 })
  })

  it('uses the hour before when the nearest one is past the last day asked for', async () => {
    const { result, requests } = await lookUp([placed({ startAt: '2026-12-28T23:40:00.000Z', elapsedSec: 600 })])
    assert.deepEqual([requests[0].from, requests[0].to], ['2026-12-28', '2026-12-28'])
    assert.deepEqual(temperatures(result), [23])
  })

  it('can come from the very first hour of the answer', async () => {
    const { result } = await lookUp([placed({ startAt: '2026-12-28T00:05:00.000Z', elapsedSec: 600 })])
    assert.deepEqual(temperatures(result), [0])
  })

  it('comes from the forecast for six days, and from the archive after that', async () => {
    const source = async (days) => (await lookUp([placed({ startAt: ago(days), elapsedSec: 0 })])).requests[0].source
    assert.deepEqual([await source(1), await source(6), await source(6.1), await source(30)], ['api', 'api', 'archive-api', 'archive-api'])
  })

  it('asks once for a place, at most 92 days at a time, whatever order the runs are in', async () => {
    const days = [100, 10, 190, 98, 150]
    const { result, requests } = await lookUp(days.map((count) => placed({ startAt: ago(count), elapsedSec: 0 })))
    assert.deepEqual(requests.map(({ from, to }) => [from, to]), [
      [ago(190).slice(0, 10), ago(98).slice(0, 10)],
      [ago(10).slice(0, 10), ago(10).slice(0, 10)],
    ])
    assert.deepEqual(temperatures(result), [10, 10, 10, 10, 10])
  })

  it('needs a whole position and air: no half position, no treadmill', async () => {
    assert.equal(canHaveWeather(placed({ startLat: 0, startLon: 0 })), true)
    for (const fields of [{ startLat: null }, { startLon: null }, { sport: 'treadmill' }]) {
      assert.equal(canHaveWeather(placed(fields)), false)
      assert.equal((await lookUp([placed(fields)])).requests.length, 0)
    }
  })

  it('stays empty when the answer is an error, not a list, for another day or not complete', async () => {
    const run = placed({ startAt: ago(1) })
    for (const answer of [
      (url) => Response.json(byHour(url), { status: 500 }),
      () => Response.json({ hourly: { time: ago(1).slice(0, 16) } }),
      (url) => Response.json(byHour(url, { time: ['2020-01-01T00:00'] })),
      (url) => Response.json(byHour(url, { dew_point_2m: [null] })),
      (url) => Response.json(byHour(url, { apparent_temperature: undefined })),
    ]) {
      const { result } = await lookUp([run], { answer })
      assert.deepEqual(result, [run])
    }
  })

  it('does not lose the other runs when one hour is missing', async () => {
    const runs = [placed({ startAt: '2026-12-28T05:00:00.000Z', elapsedSec: 0 }), placed({ startAt: '2026-12-28T07:00:00.000Z', elapsedSec: 0 })]
    const answer = (url) => {
      const body = byHour(url)
      body.hourly.dew_point_2m[5] = null
      return Response.json(body)
    }
    assert.deepEqual(temperatures((await lookUp(runs, { answer })).result), [null, 7])
  })

  it('is not asked for when the time is up, and can be cut off while it is', async () => {
    const run = placed({ startAt: ago(1) })
    assert.equal((await lookUp([run], { deadlineAt: Date.now() - 1 })).requests.length, 0)
    const { requests } = await lookUp([run], { deadlineAt: Date.now() + 5000 })
    assert.ok(requests[0].init.signal instanceof AbortSignal)
  })
})
