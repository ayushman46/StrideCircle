import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { listOf, pastMonth, RUNS_PAGE } from '../../src/lib/runs.js'

const NOW = Date.parse('2026-06-30T12:00:00Z')
const DAY = 86_400_000
const run = (id, daysAgo) => ({ id, startAt: new Date(NOW - daysAgo * DAY).toISOString() })

describe('the Runs list, a page at a time', () => {
  it('puts the pages read so far in one list, each run once', () => {
    assert.deepEqual(listOf([]), [])
    const pages = [{ runs: [run('a', 1), run('b', 2)], next: 'x' }, { runs: [run('c', 3)], next: null }]
    assert.deepEqual(listOf(pages).map((item) => item.id), ['a', 'b', 'c'])
    // A brand corrected the start of `b` after the first page was read, so the second page holds it too.
    const twice = [{ runs: [run('a', 1), run('b', 2)], next: 'x' }, { runs: [run('b', 2.5), run('c', 3)], next: null }]
    assert.deepEqual(listOf(twice).map((item) => item.id), ['a', 'b', 'c'])
  })

  it('counts the runs of the past 30 days, and says "or more" only while it cannot know', () => {
    const month = Array.from({ length: 50 }, (_, index) => run(`r${index}`, index / 2))
    // Fifty runs read, all of them recent, and more to read: the next page may hold more of this month.
    assert.deepEqual(pastMonth(month, true, NOW), { count: 50, orMore: true })
    // The same fifty with nothing behind them is the whole count.
    assert.deepEqual(pastMonth(month, false, NOW), { count: 50, orMore: false })
    // One run older than 30 days is on the page: everything newer has been read, so the count is whole.
    assert.deepEqual(pastMonth([...month, run('old', 31)], true, NOW), { count: 50, orMore: false })
    assert.deepEqual(pastMonth([run('edge', 30), run('old', 30.01)], true, NOW), { count: 1, orMore: false })
    assert.deepEqual(pastMonth([], false, NOW), { count: 0, orMore: false })
  })

  it('asks for 50 at a time and has no end to how far back it goes', () => {
    assert.equal(RUNS_PAGE, 50)
    const page = readFileSync(new URL('../../src/pages/Runs.jsx', import.meta.url), 'utf8')
    assert.match(page, /hasNextPage/)
    assert.match(page, /fetchNextPage\(\)/)
    assert.doesNotMatch(page, /\b500\b|MOST/)
  })
})

describe('the dev mock sends what the server sends', () => {
  const session = new Map()
  globalThis.window = {
    location: { search: '?mock=see_physio' },
    sessionStorage: { getItem: (key) => session.get(key) ?? null, setItem: (key, value) => session.set(key, value) },
  }
  const ask = async (path) => {
    const { answer, createState } = await import('../../src/dev/mockApi.js')
    ask.state ??= createState()
    return answer(ask.state, 'GET', new URL(`http://localhost${path}`), {})
  }

  it('hands the runs out in pages with the same mark', async () => {
    const all = (await ask('/api/runs')).runs
    assert.equal((await ask('/api/runs')).next, null)
    const seen = []
    let pages = 0
    for (let cursor = ''; cursor !== null; pages += 1) {
      const page = await ask(`/api/runs?limit=4&cursor=${encodeURIComponent(cursor)}`)
      assert.deepEqual(Object.keys(page), ['runs', 'next'])
      seen.push(...page.runs)
      cursor = page.next
    }
    assert.equal(pages, Math.ceil(all.length / 4))
    assert.deepEqual(seen, all)
  })

  it('sends the offset with every start of a run', async () => {
    const [today, records, race] = [await ask('/api/today'), await ask('/api/records'), await ask('/api/race?distanceM=10000')]
    const starts = [
      ...today.pain.runsBefore, ...records.records.flatMap((record) => [record.nonstop, record.watch]).filter(Boolean),
      ...race.history.items, race.race.basis,
    ]
    assert.ok(today.pain.runsBefore.length && records.records.length && race.history.items.length)
    for (const item of starts) assert.equal(item.utcOffsetMin, 60, JSON.stringify(item))
    assert.equal(today.safe.longestUtcOffsetMin, 60)
  })
})
