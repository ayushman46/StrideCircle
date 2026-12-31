import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { loadLatestRuns } from '../../server/lib/runner.js'
import { parseCursor } from '../../server/lib/validate.js'
import { createMemoryStore } from '../../server/store/memory.js'
import { createSampleStore } from '../../server/store/sample.js'
import { createSupabaseStore } from '../../server/store/supabase.js'
import { mergeRuns } from '../../shared/engine/index.js'
import { cursorOf, newestFirst, readCursor } from '../../shared/runs-page.js'
import { listOf } from '../../src/lib/runs.js'
import { createTestApp, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'
import { createFakeSupabase } from './helpers/fake-supabase.js'
import { inventRunner, storeRunner } from './helpers/runners.js'

// The Runs list is read a page at a time, to the end of any history. A page ends at a mark: the start and the id of
// its last run. The next page is whatever stands behind that mark now, so a run that arrives in between moves nothing.

const NOW = '2026-12-30T10:00:00.000Z'
const HOUR = 3_600_000
const NOBODY = '00000000-0000-4000-8000-000000000000'
const now = () => new Date(NOW)
const stores = {
  memory: () => createMemoryStore({ now }),
  sample: () => createSampleStore({ now }),
  supabase: () => createSupabaseStore({ getClient: () => createFakeSupabase({ now }) }),
}
const startOf = (hoursAgo) => new Date(Date.parse(NOW) - hoursAgo * HOUR).toISOString()
// The sample store holds invented runners only, so every store gets one of those.
const invented = (name, hoursAgo, fields = {}) => makeRun({ provider: 'demo', providerRunId: name, startAt: startOf(hoursAgo), ...fields })
/** Three runs to every start, so that a page of 50 always ends between two runs that began in the same millisecond. */
const history = (count) => Array.from({ length: count }, (_, index) => invented(`r${index}`, 30 + Math.floor(index / 3) * 7))

const open = async (create, runs) => {
  const store = create()
  const user = await store.createUser({ displayName: 'Sample', isDemo: true })
  for (let from = 0; from < runs.length; from += 500) await store.upsertRuns(user.id, runs.slice(from, from + 500))
  return { store, user }
}
/** Every page from the top, as the Runs page asks for them. `between` runs once after each page. */
const walk = async (store, user, limit, between = async () => {}) => {
  const pages = []
  for (let after = null, guard = 0; guard < 500; guard += 1) {
    const page = await loadLatestRuns(store, user, limit, after)
    pages.push(page.runs)
    if (!page.next) return pages
    after = readCursor(page.next)
    await between(pages.length)
  }
  throw new Error('the list never ended')
}
const names = (runs) => runs.map((run) => run.providerRunId)
/** The pages as the website joins them into its list. */
const shown = (pages) => listOf(pages.map((runs) => ({ runs })))

for (const [name, create] of Object.entries(stores)) {
  describe(`a long history, a page at a time: ${name}`, () => {
    it('reaches every run, once, in the order of the list, past the newest 500 and past 1,000', async () => {
      const { store, user } = await open(create, history(1130))
      const all = await store.listRuns(user.id)
      const pages = await walk(store, user, 50)
      assert.deepEqual(pages.flat().map((run) => run.id), all.map((run) => run.id))
      assert.deepEqual(pages.map((page) => page.length), [...Array(22).fill(50), 30])
      // Fifteen of the pages end between two runs with the same start, where the id alone says which comes next.
      const cut = pages.slice(0, -1).filter((page, index) => page.at(-1).startAt === pages[index + 1][0].startAt)
      assert.equal(cut.length, 15)
    })

    it('says that it ended when it ends on a full page', async () => {
      const { store, user } = await open(create, history(6))
      assert.equal((await loadLatestRuns(store, user, 6)).next, null)
      assert.equal((await loadLatestRuns(store, user, 7)).next, null)
      const first = await loadLatestRuns(store, user, 5)
      assert.equal(first.next, cursorOf(first.runs.at(-1)))
      assert.deepEqual(await loadLatestRuns(store, user, 5, readCursor(first.next)), { runs: (await store.listRuns(user.id)).slice(5), next: null })
      assert.deepEqual(await loadLatestRuns(store, user, 5, { id: NOBODY, startAt: startOf(99_999) }), { runs: [], next: null })
    })

    it('neither repeats nor loses a run when new ones arrive between two pages', async () => {
      const { store, user } = await open(create, history(120))
      const before = await store.listRuns(user.id)
      const arrived = []
      const pages = await walk(store, user, 50, async (read) => {
        // A run from just now, one that a watch uploaded late into what was already read, and one older than everything.
        const late = [
          invented(`new${read}`, 1 + read), invented(`late${read}`, 31, { distanceM: 3000 + read }),
          invented(`old${read}`, 5000 + read),
        ]
        arrived.push(...late)
        await store.upsertRuns(user.id, late)
      })
      const seen = pages.flat()
      assert.equal(new Set(seen.map((run) => run.id)).size, seen.length, 'no run twice')
      // Everything that was there at the start is there, in its order, and of the new ones only those behind the mark.
      assert.deepEqual(names(seen).filter((id) => /^r/.test(id)), names(before))
      assert.deepEqual(names(seen).filter((id) => !/^r/.test(id)), names(arrived).filter((id) => /^old/.test(id)))
      assert.deepEqual([...seen].sort(newestFirst), seen)
    })

    it('still finds its place when the run at the mark was deleted', async () => {
      const { store, user } = await open(create, history(30))
      const all = await store.listRuns(user.id)
      const first = await loadLatestRuns(store, user, 10)
      await store.deleteRuns(user.id, [first.runs.at(-1).id, all[10].id])
      assert.deepEqual((await loadLatestRuns(store, user, 10, readCursor(first.next))).runs, all.slice(11, 21))
    })

    it('asks the database no more for the first page than before, and no more for the next', async () => {
      const { store, user } = await open(create, history(200))
      const asked = []
      const counting = { ...store, listRuns: (userId, options) => (asked.push(options), store.listRuns(userId, options)) }
      const first = await loadLatestRuns(counting, user, 50)
      assert.equal(asked.length, 2)
      assert.deepEqual(asked[0], { beforeIso: undefined, limit: 60 })
      await loadLatestRuns(counting, user, 50, readCursor(first.next))
      assert.equal(asked.length, 4)
      assert.equal(asked[2].limit, 60)
      // A short history is one read.
      asked.length = 0
      const few = await open(create, history(20))
      await loadLatestRuns({ ...few.store, listRuns: (userId, options) => (asked.push(options), few.store.listRuns(userId, options)) }, few.user, 50)
      assert.equal(asked.length, 1)
    })
  })
}

describe('pages of a history that two watches recorded', () => {
  for (const name of ['memory', 'supabase']) {
    it(`show each run once, whichever copy a page ends on: ${name}`, async () => {
      const store = stores[name]()
      const user = await store.createUser({ displayName: 'Ann', isDemo: false })
      await storeRunner(store, user.id, inventRunner(NOW, { seed: 7, days: 500, perWeek: 5, copies: 0.6, checks: 0 }))
      const stored = (await store.listRuns(user.id)).sort(newestFirst)
      const whole = mergeRuns(stored).sort(newestFirst)
      assert.ok(stored.length - whole.length > 100, 'many runs have two copies')
      for (const limit of [1, 7, 50]) {
        const pages = await walk(store, user, limit)
        assert.deepEqual(shown(pages).map((run) => run.id), whole.map((run) => run.id), `pages of ${limit}`)
        assert.equal(pages.flat().length, whole.length, 'and no run is sent twice')
      }
    })

    it(`do not show a copy as a run of its own when another run began between the two: ${name}`, async () => {
      const store = stores[name]()
      const user = await store.createUser({ displayName: 'Ann', isDemo: false })
      // Each morning: one watch starts, a short repeat is recorded on it half a minute later, and the second watch,
      // whose copy has more detail and is the one kept, starts after a minute and a half.
      const mornings = Array.from({ length: 40 }, (_, day) => {
        const at = (seconds) => new Date(Date.parse(NOW) - (day + 1) * 24 * HOUR + seconds * 1000).toISOString()
        return [
          makeRun({ provider: 'coros', providerRunId: `first${day}`, startAt: at(0), detail: 'summary', efforts: [], splits: [] }),
          makeRun({ provider: 'coros', providerRunId: `repeat${day}`, startAt: at(30), distanceM: 400, elapsedSec: 100, timerSec: 100, efforts: [] }),
          makeRun({ provider: 'polar', providerRunId: `second${day}`, startAt: at(90), distanceM: 8040 }),
        ]
      })
      await store.upsertRuns(user.id, mornings.flat())
      const whole = mergeRuns((await store.listRuns(user.id)).sort(newestFirst)).sort(newestFirst)
      assert.deepEqual(names(whole).slice(0, 4), ['second0', 'repeat0', 'second1', 'repeat1'])
      for (const limit of [1, 2, 3, 7]) {
        const pages = await walk(store, user, limit)
        assert.deepEqual(names(shown(pages)), names(whole), `pages of ${limit}`)
        assert.equal(pages.flat().length, whole.length, 'and no run is sent twice')
      }
    })

    // A phone app's recordings, summaries only. The watch's copies of the same runs have more detail and are the
    // ones kept once they are there, and the watch uploads late: between the reading of two pages.
    const phone = (name, hoursAgo, seconds = 0, fields = {}) => makeRun({
      provider: 'polar', providerRunId: name, startAt: new Date(Date.parse(NOW) - hoursAgo * HOUR + seconds * 1000).toISOString(),
      detail: 'summary', efforts: [], splits: [], ...fields,
    })
    const watch = (name, hoursAgo, seconds, fields = {}) => phone(name, hoursAgo, seconds, { provider: 'coros', detail: 'samples', ...fields })
    const late = async (before, arriving, limit = 2) => {
      const store = stores[name]()
      const user = await store.createUser({ displayName: 'Ann', isDemo: false })
      await store.upsertRuns(user.id, before)
      // All of them after the first page, or a few after every page.
      const pages = await walk(store, user, limit, async (read) => store.upsertRuns(user.id, typeof arriving === 'function' ? arriving(read) : read === 1 ? arriving : []))
      const whole = mergeRuns((await store.listRuns(user.id)).sort(newestFirst)).sort(newestFirst)
      return { pages, list: shown(pages), whole }
    }

    it(`show a run once when the watch's copy of the run a page ended on arrives, started earlier: ${name}`, async () => {
      const days = [1, 2, 3, 4].map((day) => phone(`day${day}`, 24 * day))
      const { pages, list, whole } = await late(days, [watch('day2-watch', 48, -60)])
      assert.deepEqual(pages.map(names), [['day1', 'day2'], ['day2-watch', 'day3'], ['day4']])
      assert.deepEqual(names(list), ['day1', 'day2-watch', 'day3', 'day4'])
      assert.deepEqual(list.map((run) => run.id), whole.map((run) => run.id))
    })

    it(`do not lose a run nobody has seen when the watch's copy of it starts later than where the page ended: ${name}`, async () => {
      const before = [phone('day1', 24), phone('warmup', 48, 0, { distanceM: 1000 }), phone('main', 48, -90), phone('day3', 72)]
      const { pages, list, whole } = await late(before, [watch('main-watch', 48, 60, { distanceM: 8010 })])
      assert.deepEqual(names(pages[0]), ['day1', 'warmup'])
      assert.deepEqual(names(list), ['day1', 'main-watch', 'warmup', 'day3'])
      assert.deepEqual(list.map((run) => run.id), whole.map((run) => run.id))
    })

    it(`show every run once whatever arrives between pages, for 60 invented histories: ${name}`, async () => {
      let next = 11
      const random = () => (next = (next * 48271) % 2147483647) / 2147483647
      let moved = 0
      for (let round = 0; round < 60; round += 1) {
        const days = Array.from({ length: 12 }, (_, day) => day + 1)
        const before = days.map((day) => phone(`day${day}`, 24 * day, 0, { distanceM: 5000 + day * 400 }))
        // The watch's copy of some days, up to two and a half minutes before or after the phone's.
        const arriving = days.filter(() => random() < 0.7).sort(() => random() - 0.5).map((day) =>
          watch(`day${day}-watch`, 24 * day, Math.round((random() - 0.5) * 300), { distanceM: 5010 + day * 400 }))
        const limit = 1 + Math.floor(random() * 4)
        const { pages, list, whole } = await late(before, () => arriving.splice(0, 1 + Math.floor(random() * 3)), limit)
        // No two rows are the same run, and every run there is has its row.
        assert.equal(mergeRuns(list).length, list.length, `round ${round}: a run twice`)
        assert.equal(list.length, whole.length, `round ${round}: ${names(list)} for ${names(whole)}`)
        assert.equal(mergeRuns([...whole, ...list]).length, whole.length, `round ${round}: a row for no run`)
        moved += pages.flat().length - list.length
      }
      assert.ok(moved > 10, `the copies did cross the pages: ${moved}`)
    })
  }
})

describe('GET /api/runs', () => {
  const daysAgo = (days, fields = {}) => makeRun({ providerRunId: `d${days}`, startAt: startOf(days * 24), ...fields })

  it('sends the mark for the next page, and nothing when the list is at its end', async () => {
    const browser = await signedIn(createTestApp(), { runs: [5, 1, 3, 9, 7].map((days) => daysAgo(days)) })
    const first = (await browser.get('/runs?limit=2')).json
    assert.deepEqual(names(first.runs), ['d1', 'd3'])
    const second = (await browser.get(`/runs?limit=2&cursor=${encodeURIComponent(first.next)}`)).json
    assert.deepEqual(names(second.runs), ['d5', 'd7'])
    const third = (await browser.get(`/runs?limit=2&cursor=${encodeURIComponent(second.next)}`)).json
    assert.deepEqual([names(third.runs), third.next], [['d9'], null])
    assert.equal((await browser.get('/runs')).json.next, null)
    assert.equal((await browser.get('/runs?cursor=')).json.runs.length, 5)
  })

  it('refuses a mark it did not hand out', async () => {
    const browser = await signedIn(createTestApp())
    const { runs: [run] } = (await browser.get('/runs')).json
    const good = cursorOf(run)
    assert.equal((await browser.get(`/runs?cursor=${good}`)).status, 200)
    const bad = [
      'x', '1', run.id, `_${run.id}`, `${good}x`, `x${good}`, `1e3_${run.id}`, `-5_${run.id}`, `99999999999999999_${run.id}`,
      `${Date.parse(run.startAt)}_not-an-id`, `${good},${good}`, '%00',
    ]
    for (const cursor of bad) {
      const refused = await browser.get(`/runs?cursor=${cursor}`)
      assert.equal(refused.status, 400, cursor)
      assert.equal(refused.json.error.code, 'bad_request', cursor)
    }
  })

  it('reads a mark back as it was written, in small letters as ids are stored', () => {
    const run = { id: '0b0e7a52-9f1c-4c1e-8a3d-5d2f6b7c8d9e', startAt: '2026-12-29T06:00:00.123Z' }
    assert.deepEqual(readCursor(cursorOf(run)), run)
    assert.deepEqual(parseCursor(new URLSearchParams({ cursor: cursorOf(run).toUpperCase() })), run)
    assert.equal(parseCursor(new URLSearchParams()), null)
  })
})
