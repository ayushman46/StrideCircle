import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { MutationObserver, QueryClient, QueryObserver } from '@tanstack/react-query'
import { request } from '../../src/lib/api.js'
import { keys } from '../../src/lib/keys.js'
import { mayHaveRunner } from '../../src/lib/known.js'
import { queryClient as client } from '../../src/lib/queryClient.js'
import {
  applyCheckIn, applyClearedCheckIn, applyProfile, applyRemovedCheckIn, applyRun, assumeStranger, fetchMe, forgetRunner, markSignedOut,
  refreshRunner, returnToPage,
} from '../../src/lib/session.js'
import { createSampleStore } from '../../server/store/sample.js'
import { createBrowser, createTestApp, NOW } from '../server/helpers/app.js'

const realFetch = globalThis.fetch
const reply = (status, body) => {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status })
}
const meFor = (id) => ({
  user: id ? { id, isDemo: false, profile: { declaredLongestKm: 8 } } : null,
  connections: id ? [{ id: 'k1' }] : [],
  consents: { storage: Boolean(id), adult: Boolean(id) },
  onboarded: Boolean(id),
  demoAvailable: true,
})
const PRIVATE = [keys.today(null), keys.today(12), keys.runs, keys.run('r1'), keys.records, keys.race(5000), keys.checkIns, keys.plan]

const signIn = (id) => {
  client.setQueryData(keys.me, meFor(id))
  client.setQueryData(keys.providers, { providers: [] })
  for (const key of PRIVATE) client.setQueryData(key, { secret: id })
}
const heldPrivately = () => client.getQueryCache().findAll({ queryKey: keys.runner }).length

beforeEach(() => client.clear())
afterEach(() => {
  globalThis.fetch = realFetch
  client.clear()
})

describe('after something is saved', () => {
  it('drops the answers that are not on screen, so the next page cannot show an old limit', async () => {
    signIn('a')
    refreshRunner(client)
    for (const key of [keys.today(null), keys.today(12), keys.run('r1'), keys.records, keys.race(5000), keys.checkIns, keys.plan]) {
      assert.equal(client.getQueryData(key), undefined, JSON.stringify(key))
    }
    assert.ok(client.getQueryState(keys.runs).isInvalidated, 'the list stays, but is asked for again')
    assert.ok(client.getQueryData(keys.me))
  })

  it('keeps the page that is on screen, and asks for it again', async () => {
    signIn('a')
    let asked = 0
    const stop = new QueryObserver(client, { queryKey: keys.plan, queryFn: async () => ({ asked: (asked += 1) }), staleTime: Infinity }).subscribe(() => {})
    refreshRunner(client)
    assert.ok(client.getQueryData(keys.plan))
    await new Promise((resolve) => { setTimeout(resolve, 20) })
    assert.deepEqual(client.getQueryData(keys.plan), { asked: 1 })
    stop()
  })
})

describe('an answer that never comes', () => {
  // Listens to the signal and does nothing else, as a request on a lost connection does.
  const silent = (_url, { signal } = {}) =>
    new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => reject(signal.reason)) })

  it('ends in words, and is not asked for three times', async () => {
    globalThis.fetch = silent
    const error = await request('/today', { waitMs: 10 }).catch((caught) => caught)
    assert.equal(error.code, 'slow')
    assert.match(error.message, /too long to answer/)
    const { retry } = client.getDefaultOptions().queries
    assert.equal(retry(0, error), false)
    assert.equal(retry(0, { status: 503 }), true)
  })

  it('is not blamed for a page that was left', async () => {
    globalThis.fetch = silent
    const stop = new AbortController()
    const asked = request('/today', { signal: stop.signal, waitMs: 1000 }).catch((caught) => caught)
    stop.abort()
    assert.notEqual((await asked).code, 'slow')
  })
})

describe('a second press', () => {
  it('finds the button busy, because the page hears of the first one before the next event', async () => {
    const observer = new MutationObserver(client, { mutationFn: () => new Promise(() => {}) })
    let pending = false
    observer.subscribe((result) => { pending = result.isPending })
    observer.mutate()
    await Promise.resolve()
    assert.equal(pending, true)
  })
})

describe('forgetting a runner', () => {
  it('drops every private answer and every saved form, and keeps what is public', async () => {
    signIn('a')
    await new MutationObserver(client, { mutationFn: async (note) => ({ note }) }).mutate('my knee hurts')
    assert.equal(client.getMutationCache().getAll().length, 1)
    forgetRunner(client)
    assert.equal(heldPrivately(), 0)
    assert.equal(client.getMutationCache().getAll().length, 0)
    assert.ok(client.getQueryData(keys.providers))
  })

  it('takes the consents away too, so the next person starts with empty boxes', () => {
    signIn('a')
    markSignedOut(client)
    const me = client.getQueryData(keys.me)
    assert.equal(me.user, null)
    assert.deepEqual(me.connections, [])
    assert.deepEqual(me.consents, { storage: false, adult: false })
    assert.equal(me.demoAvailable, true)
    assert.equal(heldPrivately(), 0)
  })

  it('happens by itself when any request says the session is over', async () => {
    signIn('a')
    reply(401, { error: { code: 'signed_out', message: 'Connect your watch to sign in.' } })
    await assert.rejects(client.fetchQuery({ queryKey: keys.today(3), queryFn: () => request('/today') }))
    assert.equal(client.getQueryData(keys.me).user, null)
    assert.equal(heldPrivately(), 0)

    signIn('a')
    const save = new MutationObserver(client, { mutationFn: () => request('/checkins', { method: 'POST', body: {} }) })
    await assert.rejects(save.mutate())
    assert.equal(client.getQueryData(keys.me).user, null)
    assert.equal(heldPrivately(), 0)
  })

  it('happens when another tab opened a different runner or logged out', async () => {
    for (const next of ['b', null]) {
      signIn('a')
      reply(200, meFor(next))
      await client.fetchQuery({ queryKey: keys.me, queryFn: fetchMe, staleTime: 0 })
      assert.equal(client.getQueryData(keys.me).user?.id ?? null, next)
      assert.equal(heldPrivately(), 0)
    }
  })

  it('does not happen when it is still the same runner', async () => {
    signIn('a')
    reply(200, meFor('a'))
    await client.fetchQuery({ queryKey: keys.me, queryFn: fetchMe, staleTime: 0 })
    assert.equal(heldPrivately(), PRIVATE.length)
  })

  it('is not undone by an answer or a save that was still on its way', async () => {
    signIn('a')
    let arrive
    globalThis.fetch = () => new Promise((resolve) => {
      arrive = () => resolve(new Response('{"secret":"late"}'))
    })
    const observer = new QueryObserver(client, { queryKey: keys.today(21), queryFn: () => request('/today') })
    const stop = observer.subscribe(() => {})
    markSignedOut(client)
    arrive()
    await new Promise((resolve) => setTimeout(resolve, 5))
    applyCheckIn(client, { checkIn: { id: 'c1', runId: 'r1' }, pain: {} })
    applyProfile(client, { profile: { declaredLongestKm: 9 } }, { declaredLongestKm: 9 })
    applyRun(client, { run: { id: 'r1' } })
    assert.equal(client.getQueryData(keys.me).user, null)
    assert.equal(heldPrivately(), 0)
    stop()
  })
})

describe('showing a save at once', () => {
  it('puts a check-in in the list, with its pain answer, and on its run', () => {
    client.setQueryData(keys.checkIns, { checkIns: [{ id: 'old' }], pain: { status: 'none' } })
    client.setQueryData(keys.run('r1'), { run: { id: 'r1' }, checkIn: null })
    applyCheckIn(client, { checkIn: { id: 'new', runId: 'r1' }, pain: { status: 'see_physio' } })
    const list = client.getQueryData(keys.checkIns)
    assert.deepEqual(list.checkIns.map((item) => item.id), ['new', 'old'])
    assert.equal(list.pain.status, 'see_physio')
    assert.equal(client.getQueryData(keys.run('r1')).checkIn.id, 'new')
    applyRemovedCheckIn(client, 'new')
    assert.deepEqual(client.getQueryData(keys.checkIns).checkIns.map((item) => item.id), ['old'])
  })

  it('a yes to chest pain stops every page at once, and the word that a doctor cleared it brings them back at once', () => {
    signIn('a')
    const stop = { status: 'stop', headline: 'Stop running and get medical help now.', detail: 'Call.\nMore.', count: 1, checkInIds: ['c1'] }
    client.setQueryData(keys.checkIns, { checkIns: [{ id: 'old' }], pain: { status: 'none' } })
    applyCheckIn(client, { checkIn: { id: 'c1', area: 'chest', clearedAt: null }, pain: stop })
    // The account and the stop that every page asks for say the same, before either is fetched again.
    const carried = { headline: stop.headline, detail: stop.detail, count: 1, checkInIds: ['c1'] }
    assert.deepEqual(client.getQueryData(keys.me).stop, carried)
    assert.deepEqual(client.getQueryData(keys.stop), { stop: carried })
    // The same check-in answered twice, by a retry, is in the list once.
    applyCheckIn(client, { checkIn: { id: 'c1', area: 'chest', clearedAt: null }, pain: stop })
    assert.deepEqual(client.getQueryData(keys.checkIns).checkIns.map((item) => item.id), ['c1', 'old'])

    applyClearedCheckIn(client, { checkIn: { id: 'c1', area: 'chest', clearedAt: '2026-06-30T12:00:00.000Z' }, pain: { status: 'none' } })
    assert.equal(client.getQueryData(keys.me).stop, null)
    assert.deepEqual(client.getQueryData(keys.stop), { stop: null })
    // It stays in the list, marked.
    assert.deepEqual(client.getQueryData(keys.checkIns).checkIns.map((item) => [item.id, item.clearedAt ?? null]), [['c1', '2026-06-30T12:00:00.000Z'], ['old', null]])
    // Any other pain is no stop.
    applyCheckIn(client, { checkIn: { id: 'c2' }, pain: { status: 'see_physio' } })
    assert.equal(client.getQueryData(keys.me).stop, null)
  })

  it('answers left open are asked for again every few minutes, the long lists and the account are not', () => {
    const every = client.getDefaultOptions().queries.refetchInterval
    for (const key of [keys.today(null), keys.today(12), keys.race(5000), keys.plan, keys.run('r1'), keys.checkIns, keys.stop]) {
      assert.equal(every({ queryKey: key }), 4 * 60_000, key.join(' '))
    }
    // The account says when each watch may be asked for runs, and the page counts on that staying put until it has asked.
    for (const key of [keys.me, keys.runs, keys.records, keys.providers, keys.accuracy]) assert.equal(every({ queryKey: key }), false, key.join(' '))
  })

  it('updates the profile and a race mark in place', () => {
    signIn('a')
    applyProfile(client, { profile: { goalDistanceM: 10000 } }, { goalDistanceM: 10000 })
    const { user, onboarded } = client.getQueryData(keys.me)
    assert.deepEqual(user.profile, { declaredLongestKm: 8, goalDistanceM: 10000 })
    assert.equal(onboarded, true)
    client.setQueryData(keys.run('r1'), { run: { id: 'r1', isRace: false }, explanation: {} })
    applyRun(client, { run: { id: 'r1', isRace: true } })
    assert.equal(client.getQueryData(keys.run('r1')).run.isRace, true)
  })
})

describe('counting the first questions as seen', () => {
  it('happens for an answer, not for the time zone alone', () => {
    client.setQueryData(keys.me, { ...meFor('a'), onboarded: false })
    applyProfile(client, { profile: { utcOffsetMin: 330 } }, {})
    assert.equal(client.getQueryData(keys.me).onboarded, false)
    assert.equal(client.getQueryData(keys.me).user.profile.utcOffsetMin, 330)
    applyProfile(client, { profile: { planWanted: false } }, { planWanted: false })
    assert.equal(client.getQueryData(keys.me).onboarded, true)
  })
})

describe('no connection', () => {
  it('fails with words instead of waiting in silence', async () => {
    const { queries, mutations } = client.getDefaultOptions()
    assert.equal(queries.networkMode, 'always')
    assert.equal(mutations.networkMode, 'always')
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch')
    }
    await assert.rejects(request('/today'), /Check your connection, then try again/)
  })

  it('passes on what the server says about too many requests, and has words when the server has none', async () => {
    reply(429, { error: { code: 'too_many', message: 'That is a lot of requests. Wait a few minutes and try again.' } })
    await assert.rejects(request('/sync', { method: 'POST' }), { status: 429, message: /Wait a few minutes/ })
    globalThis.fetch = async () => new Response('<html>504</html>', { status: 504 })
    await assert.rejects(request('/sync', { method: 'POST' }), { status: 504, message: /try again/ })
  })
})

describe('a page the browser brings back from memory (Back in Safari)', () => {
  it('shows no answer from before, and asks again who is signed in', async () => {
    signIn('a')
    reply(200, meFor('a'))
    const onScreen = new QueryObserver(client, { queryKey: keys.today(null), queryFn: () => new Promise(() => {}) })
    const stop = onScreen.subscribe(() => {})
    try {
      returnToPage(client)
      for (const key of PRIVATE) assert.equal(client.getQueryData(key), undefined, key.join('/'))
      assert.equal(onScreen.getCurrentResult().isPending, true)
      assert.equal(client.getQueryState(keys.me).isInvalidated, true)
      assert.deepEqual(client.getQueryData(keys.providers), { providers: [] })
    } finally {
      stop()
    }
  })
})

describe('the front page that arrives already drawn (src/front.jsx)', () => {
  it('was drawn with what a sample-only server tells a visitor without a session', async () => {
    const app = createTestApp({
      store: createSampleStore({ now: () => new Date(NOW) }),
      env: { STORE: 'sample', NODE_ENV: 'production', TOKEN_ENCRYPTION_KEY: undefined, DEMO_MODE: undefined },
    })
    const said = await createBrowser(app).me()
    const fresh = new QueryClient()
    assumeStranger(fresh)
    const assumed = fresh.getQueryData(keys.me)
    assert.deepEqual({ ...said, ...assumed }, said)
    assert.deepEqual([assumed.user, assumed.stop, assumed.sampleOnly, assumed.demoAvailable], [null, null, true, true])
  })

  it('still asks /api/me, and what that says wins', async () => {
    assumeStranger(client)
    assert.equal(client.getQueryState(keys.me).dataUpdatedAt, 0)
    reply(200, meFor('u1'))
    const watcher = new QueryObserver(client, { queryKey: keys.me, queryFn: (context) => fetchMe({ client, ...context }) })
    const stop = watcher.subscribe(() => {})
    assert.equal(watcher.getCurrentResult().data.sampleOnly, true)
    await client.refetchQueries({ queryKey: keys.me, stale: true })
    stop()
    assert.equal(client.getQueryData(keys.me).user.id, 'u1')
  })

  it('keeps what was drawn when /api/me cannot be reached', async () => {
    assumeStranger(client)
    globalThis.fetch = async () => { throw new TypeError('offline') }
    await client.fetchQuery({ queryKey: keys.me, queryFn: (context) => fetchMe({ client, ...context }), retry: false }).catch(() => {})
    assert.deepEqual([client.getQueryData(keys.me).user, client.getQueryData(keys.me).sampleOnly], [null, true])
  })
})

describe('the note that this browser has had a runner', () => {
  const held = new Map()
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const put = (value) => Object.defineProperty(globalThis, 'localStorage', { value, configurable: true })
  beforeEach(() => {
    held.clear()
    put({ getItem: (key) => held.get(key) ?? null, setItem: (key, value) => held.set(key, value), removeItem: (key) => held.delete(key) })
  })
  afterEach(() => {
    if (before) Object.defineProperty(globalThis, 'localStorage', before)
    else delete globalThis.localStorage
  })
  const ask = (me) => {
    reply(200, me)
    return fetchMe({ client })
  }

  it('comes with a runner, holds one time and nothing else, and ends with the session', async () => {
    assert.equal(mayHaveRunner(), false)
    await ask(meFor('a'))
    assert.equal(mayHaveRunner(), true)
    assert.equal(held.size, 1)
    assert.match([...held.values()][0], /^\d+$/)
    const days = (count) => Date.now() + count * 86_400_000
    assert.deepEqual([mayHaveRunner(days(29)), mayHaveRunner(days(31))], [true, false])
    await ask({ ...meFor('a'), user: { id: 'a', isDemo: true } })
    assert.deepEqual([mayHaveRunner(days(0.9)), mayHaveRunner(days(1.1))], [true, false])
  })

  it('goes when nobody is signed in, and stays when the account cannot be reached', async () => {
    await ask(meFor('a'))
    reply(503, {})
    await fetchMe({ client }).catch(() => {})
    assert.equal(mayHaveRunner(), true)
    await ask(meFor(null))
    assert.equal(mayHaveRunner(), false)
    await ask(meFor('a'))
    markSignedOut(client)
    assert.equal(held.size, 0)
  })

  it('is done without where the browser allows no storage', async () => {
    put({ getItem() { throw new Error('no') }, setItem() { throw new Error('no') }, removeItem() { throw new Error('no') } })
    await ask(meFor('a'))
    assert.equal(mayHaveRunner(), false)
  })
})

describe('a tab that comes back into view', () => {
  it('asks again for what gives advice, however new it is, and not for the long lists', () => {
    signIn('a')
    const { refetchOnWindowFocus: again } = client.getDefaultOptions().queries
    const of = (key) => again(client.getQueryCache().find({ queryKey: key }))
    for (const key of [keys.today(null), keys.plan, keys.race(5000), keys.checkIns, keys.me]) assert.equal(of(key), 'always', key.join('/'))
    for (const key of [keys.runs, keys.records, keys.providers]) assert.equal(of(key), true, key.join('/'))
    client.setQueryData(keys.me, meFor(null))
    assert.equal(of(keys.me), true)
  })
})
