import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { InfiniteQueryObserver } from '@tanstack/react-query'
import { keys } from '../../src/lib/keys.js'
import { listOf, listTrouble, pastMonth, RUNS_PAGE } from '../../src/lib/runs.js'
import { createTestApp, NOW as SERVER_NOW, signedIn } from '../server/helpers/app.js'
import { makeRun } from '../server/helpers/data.js'
import { answered, openSite } from './draw-page.js'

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

  it('shows a run once when a later page brings a copy of it, and puts a run that came late in its place', () => {
    // The phone's recording `b` was on the first page. The watch's copy of it, which started earlier, arrived after.
    const copy = [{ runs: [run('a', 1), run('b', 2)], next: 'x' }, { runs: [{ ...run('w', 2.001), copyIds: ['b'] }, run('c', 3)], next: null }]
    assert.deepEqual(listOf(copy).map((item) => item.id), ['a', 'w', 'c'])
    // The other way round: the first page showed the kept copy with `b` inside it, and a later page has `b` alone.
    const apart = [{ runs: [{ ...run('w', 2), copyIds: ['b'] }], next: 'x' }, { runs: [run('b', 2.001)], next: null }]
    assert.deepEqual(listOf(apart).map((item) => item.id), ['b'])
    // A run that belongs above the end of the first page goes there.
    const late = [{ runs: [run('a', 1), run('c', 3)], next: 'x' }, { runs: [{ ...run('w', 2), copyIds: ['m'] }, run('d', 4)], next: null }]
    assert.deepEqual(listOf(late).map((item) => item.id), ['a', 'w', 'c', 'd'])
  })
})

// The website's own request for the list, answered by the real API, with the page drawn from what arrived.
describe('the Runs page and a history of 620 runs', () => {
  const texts = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const rows = (html) => html.split('class="run-row').length - 1
  let site
  let watching
  let offline = false
  const asked = []
  const realFetch = globalThis.fetch
  const open = async () => {
    const app = createTestApp()
    const browser = await signedIn(app, { runs: [] })
    const { user } = await browser.me()
    const runs = Array.from({ length: 620 }, (_, index) =>
      makeRun({ providerRunId: `r${index}`, startAt: new Date(Date.parse(SERVER_NOW) - (index + 1) * DAY).toISOString() }))
    for (let from = 0; from < runs.length; from += 500) await app.store.upsertRuns(user.id, runs.slice(from, from + 500))
    globalThis.fetch = async (address) => {
      asked.push(address)
      if (offline) throw new TypeError('fetch failed')
      const { status, text } = await browser.get(address.replace(/^\/api/, ''))
      return new Response(text, { status, headers: { 'Content-Type': 'application/json' } })
    }
    const client = answered()
    const { runsQuery } = await site.load('lib/queries.js')
    watching = new InfiniteQueryObserver(client, runsQuery)
    const leave = watching.subscribe(() => {})
    // Without this the half hour the pages are kept for would keep the test alive too.
    const stop = () => (leave(), client.clear())
    await watching.refetch()
    return { client, stop, draw: () => site.draw('pages/Runs.jsx', client) }
  }
  before(async () => {
    site = await openSite()
  })
  after(async () => {
    globalThis.fetch = realFetch
    await site.close()
  })

  it('reads 50 at a time, offers more for as long as there are older runs, and reaches the very first', async () => {
    const { client, stop, draw } = await open()
    assert.equal(RUNS_PAGE, 50)
    assert.match(asked[0], /^\/api\/runs\?limit=50$/)
    let html = await draw()
    assert.equal(rows(html), 50)
    assert.match(texts(html), /Show more runs/)
    for (let page = 2; watching.getCurrentResult().hasNextPage; page += 1) {
      await watching.fetchNextPage()
      assert.equal(listOf(client.getQueryData(keys.runs).pages).length, Math.min(620, page * 50))
      if (page === 11) assert.match(texts(await draw()), /Show more runs/, 'past the newest 500')
    }
    html = await draw()
    assert.equal(rows(html), 620)
    assert.doesNotMatch(texts(html), /Show more runs|Try again/)
    assert.equal(asked.length, 13)
    assert.ok(asked.slice(1).every((address) => /cursor=\d+_/.test(address)))
    stop()
  })

  it('says that more runs could not be loaded, keeps the list, and tries that page again', async () => {
    const { client, stop, draw } = await open()
    offline = true
    await watching.fetchNextPage()
    offline = false
    let said = texts(await draw())
    assert.equal(listTrouble(watching.getCurrentResult()), 'more')
    assert.match(said, /We could not load more runs\. The ones above are still right\. Try again/)
    assert.doesNotMatch(said, /could not refresh|out of date|Show more runs/)
    assert.equal(rows(await draw()), 50)

    // "Try again" is the same request once more: the next page, from where the list ends.
    asked.length = 0
    await watching.fetchNextPage()
    assert.equal(asked.length, 1)
    assert.match(asked[0], /cursor=\d+_/)
    assert.equal(listOf(client.getQueryData(keys.runs).pages).length, 100)
    said = texts(await draw())
    assert.equal(listTrouble(watching.getCurrentResult()), null)
    assert.match(said, /Show more runs/)
    assert.doesNotMatch(said, /could not/)

    // A list that could not be read again is another matter, and is said at the top as before.
    offline = true
    await watching.refetch()
    offline = false
    said = texts(await draw())
    assert.equal(listTrouble(watching.getCurrentResult()), 'refresh')
    assert.match(said, /We could not refresh this page, so it may be out of date\./)
    assert.doesNotMatch(said, /could not load more runs/)
    assert.equal(rows(await draw()), 100)
    stop()
  })

  it('has nothing to say while all is well, or before anything is shown', () => {
    assert.equal(listTrouble({ isError: false, data: { pages: [] } }), null)
    assert.equal(listTrouble({ isError: true, data: undefined, isFetchNextPageError: false }), null)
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
