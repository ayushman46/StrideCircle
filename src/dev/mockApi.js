// Development only. Turned on with VITE_MOCK_API=1 and never part of a production build.
// Pick a state with ?mock=<name>. The choice is kept for the browser tab.
//   ok, over, needs_input, returning, see_physio, watch, empty, reconnect, sync, more_to_come, waiting, error, signed_out, accuracy,
//   long (two years of runs, for the pages of the Runs list)
import {
  checkInTime,
  explainRun,
  honestRecords,
  painPattern,
  raceRange,
  safeDistance,
  scorePredictions,
  simplePlan,
  weeklyAction,
} from '../../shared/engine/index.js'
import { newestFirst, pageOf, readCursor, runsAfter } from '../../shared/runs-page.js'
import { SAMPLE_NOW, sampleRuns } from '../sample/sampleRunner.js'

const DAY = 86_400_000
const PROVIDERS = [
  { id: 'coros', name: 'COROS', status: 'ready', note: null, sendsHistory: true },
  { id: 'polar', name: 'Polar', status: 'ready', note: 'Only runs uploaded after you link it arrive.', sendsHistory: false },
  { id: 'fitbit', name: 'Fitbit', status: 'needs_setup', note: null, sendsHistory: true },
  { id: 'garmin', name: 'Garmin', status: 'awaiting_approval', note: null, sendsHistory: false },
]

const isoAgo = (days) => new Date(Date.now() - days * DAY).toISOString()

function scenario() {
  const asked = new URLSearchParams(window.location.search).get('mock')
  if (asked) window.sessionStorage.setItem('mock', asked)
  return window.sessionStorage.getItem('mock') ?? 'ok'
}

/** Two years of runs before the sample's own, every third day. Each seventh has a second run at the same moment. */
function buildOlderRuns(runs) {
  return Array.from({ length: 260 }, (_, index) => ({
    ...runs[index % runs.length],
    id: `older-${index}`,
    startAt: new Date(Date.parse(runs.at(-1).startAt) - (index - (index % 7 === 6 ? 1 : 0) + 1) * 3 * DAY).toISOString(),
    isRace: false,
    raceDistanceM: null,
    officialTimeSec: null,
  }))
}

function buildRuns(mode) {
  if (['needs_input', 'empty', 'waiting'].includes(mode)) return []
  const shift = Date.now() - Date.parse(SAMPLE_NOW) - (mode === 'returning' ? 45 * DAY : 0)
  const runs = sampleRuns.map((run) => ({
    ...run,
    startAt: new Date(Date.parse(run.startAt) + shift).toISOString(),
    efforts: run.efforts.map((effort) => ({
      ...effort,
      watchSec: effort.nonstopSec - 41,
      watchPausedSec: 63,
    })),
  }))
  const race = {
    ...runs[2],
    id: 'race-1',
    startAt: isoAgo(48),
    distanceM: 10_020,
    timerSec: 3_422,
    elapsedSec: 3_422,
    isRace: true,
    raceDistanceM: 10_000,
    officialTimeSec: 3_420,
  }
  const all = [...runs, race, { ...race, id: 'race-2', startAt: isoAgo(80), officialTimeSec: 3_702 }]
  if (mode === 'long') all.push(...buildOlderRuns(runs))
  // Newest first, as the real API sends them.
  return all.sort(newestFirst)
}

const checkIn = (id, days, pain, area = 'achilles', side = 'left') => ({
  id,
  runId: null,
  at: isoAgo(days),
  pain,
  area: pain ? area : null,
  side: pain ? side : null,
  effort: 5,
  note: null,
})

function buildCheckIns(mode) {
  if (mode === 'see_physio') return [checkIn('c1', 1, 2), checkIn('c2', 5, 1), checkIn('c3', 9, 1)]
  if (mode === 'watch') return [checkIn('c1', 2, 1, 'calf', 'right')]
  return [checkIn('c1', 4, 0)]
}

const waitUntil = (minutes, runs) => ({ reason: 'hourly', until: new Date(Date.now() + minutes * 60_000).toISOString(), runs })

export function createState() {
  const mode = scenario()
  return {
    mode,
    signedIn: mode !== 'signed_out',
    onboarded: false,
    ai: false,
    profile: {
      declaredLongestKm: null,
      declaredLongestAt: null,
      declaredRace: null,
      pastInjuries: [],
      goalDistanceM: null,
      planWanted: false,
    },
    runs: buildRuns(mode),
    checkIns: buildCheckIns(mode),
    connections: [
      {
        id: 'k1',
        provider: 'coros',
        status: mode === 'reconnect' ? 'reconnect' : 'active',
        lastSyncAt: isoAgo(0.1),
        needsReconnect: mode === 'reconnect',
        moreToCome: mode === 'more_to_come',
        wait: mode === 'waiting' ? waitUntil(35, 'none') : null,
      },
    ],
  }
}

class Refusal extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

const findRun = (state, id) => {
  const run = state.runs.find((item) => item.id === id)
  if (!run) throw new Refusal(404, 'not_found', 'We could not find that run.')
  return run
}

function me(state) {
  const user = state.signedIn
    ? { id: 'u1', displayName: 'Sample', isDemo: state.mode === 'demo', profile: state.profile }
    : null
  return {
    user,
    connections: user ? state.connections : [],
    consents: { storage: Boolean(user), adult: Boolean(user), ai: Boolean(user) && state.ai },
    onboarded: state.onboarded,
    demoAvailable: true,
  }
}

function syncResults(state) {
  if (state.mode === 'more_to_come') {
    return [{ provider: 'coros', status: 'ok', added: 40, message: 'Up to date.', moreToCome: true }]
  }
  if (state.mode === 'waiting') {
    return [{ provider: 'coros', status: 'too_soon', added: 0, message: 'Synced a short while ago. Try again later.', wait: waitUntil(35, 'none') }]
  }
  if (state.mode !== 'sync') {
    return [{ provider: 'coros', status: 'too_soon', added: 0, message: 'Synced a short while ago. Try again later.' }]
  }
  return [
    { provider: 'coros', status: 'ok', added: 2, message: 'Up to date.' },
    { provider: 'garmin', status: 'push_only', added: 0, message: 'New runs arrive on their own once your watch has sent them to its own app.' },
    { provider: 'polar', status: 'reconnect', added: 0, message: 'This link has expired. Connect the watch again.' },
    { provider: 'fitbit', status: 'error', added: 0, message: 'We could not reach the watch brand. Try again later.' },
  ]
}

// Each entry: method, path pattern, handler(state, { params, search, body }), needs a signed-in runner.
const ROUTES = [
  ['GET', '/me', me, false],
  ['GET', '/providers', () => ({ providers: PROVIDERS }), false],
  [
    'GET',
    '/accuracy',
    (state) =>
      state.mode === 'accuracy' ? { ready: true, races: 34, inside: 25 } : { ready: false, races: null, inside: null },
    false,
  ],
  [
    'POST',
    '/demo',
    (state) => {
      state.signedIn = true
      state.mode = 'demo'
      state.connections = []
      return { ok: true }
    },
    false,
  ],
  [
    'GET',
    '/today',
    (state, { search }) => {
      const nowIso = new Date().toISOString()
      const plannedKm = Number(search.get('plannedKm')) || (state.mode === 'over' ? 14 : null)
      const { runs, profile, checkIns } = state
      const run = runs[0]
      return {
        safe: safeDistance({ runs, profile, checkIns, nowIso, plannedKm }),
        weekly: weeklyAction({ runs, profile, checkIns, nowIso }),
        pain: painPattern({ checkIns, runs, nowIso, profile }),
        lastRun: run
          ? { run, explanation: explainRun({ run, runs, checkIns }), checkedIn: checkIns.some((c) => c.runId === run.id) }
          : null,
        sync: { lastSyncAt: state.connections[0]?.lastSyncAt ?? null },
      }
    },
  ],
  // A page and the mark for the next one, cut by the server's own rule.
  [
    'GET',
    '/runs',
    (state, { search }) => pageOf(runsAfter(state.runs, readCursor(search.get('cursor'))), Number(search.get('limit')) || 50),
  ],
  [
    'GET',
    '/runs/:id',
    (state, { params }) => {
      const run = findRun(state, params.id)
      return {
        run,
        explanation: explainRun({ run, runs: state.runs, checkIns: state.checkIns }),
        checkIn: state.checkIns.find((item) => item.runId === run.id) ?? null,
      }
    },
  ],
  ['PUT', '/runs/:id', (state, { params, body }) => ({ run: Object.assign(findRun(state, params.id), body) })],
  [
    'POST',
    '/runs/:id/wording',
    (state, { params }) => ({
      text: explainRun({ run: findRun(state, params.id), runs: state.runs, checkIns: state.checkIns }).detail,
      source: 'ai',
      reason: null,
    }),
  ],
  ['GET', '/records', (state) => honestRecords({ runs: state.runs })],
  [
    'GET',
    '/race',
    (state, { search }) => {
      const races = state.runs.filter((run) => run.isRace)
      const predictions = races.map((run) => ({
        distanceM: 10_000,
        lowSec: 3_340,
        midSec: 3_430,
        highSec: 3_580,
        madeAt: new Date(Date.parse(run.startAt) - DAY).toISOString(),
      }))
      return {
        race: raceRange({
          runs: state.runs,
          profile: state.profile,
          distanceM: Number(search.get('distanceM')) || 5000,
          nowIso: new Date().toISOString(),
        }),
        history: scorePredictions({ predictions, races }),
      }
    },
  ],
  [
    'GET',
    '/plan',
    ({ runs, profile, checkIns }) => ({
      plan: simplePlan({ runs, profile, checkIns, nowIso: new Date().toISOString() }),
    }),
  ],
  [
    'GET',
    '/checkins',
    ({ runs, checkIns, profile }) => ({ checkIns, pain: painPattern({ checkIns, runs, profile, nowIso: new Date().toISOString() }) }),
  ],
  [
    'POST',
    '/checkins',
    (state, { body }) => {
      const nowIso = new Date().toISOString()
      const run = state.runs.find((item) => item.id === body.runId) ?? null
      const newest = state.runs.reduce((a, b) => (a && a.startAt > b.startAt ? a : b), null)
      const saved = { ...body, id: `c${Date.now()}`, at: checkInTime({ pain: body.pain, area: body.area, run, newest, nowIso }) }
      state.checkIns = [saved, ...state.checkIns]
      const { runs, checkIns, profile } = state
      return { checkIn: saved, pain: painPattern({ checkIns, runs, profile, nowIso }) }
    },
  ],
  [
    'DELETE',
    '/checkins/:id',
    (state, { params }) => {
      state.checkIns = state.checkIns.filter((item) => item.id !== params.id)
      return { ok: true }
    },
  ],
  [
    'PUT',
    '/profile',
    (state, { body }) => {
      state.profile = { ...state.profile, ...body }
      if (Object.keys(body).some((key) => key !== 'utcOffsetMin')) state.onboarded = true
      return { profile: state.profile }
    },
  ],
  [
    'PUT',
    '/consents',
    (state, { body }) => {
      state.ai = body.ai
      return { consents: me(state).consents }
    },
  ],
  ['POST', '/sync', (state) => ({ results: syncResults(state) })],
  [
    'DELETE',
    '/connections/:id',
    (state, { params, search }) => {
      state.connections = state.connections.filter((item) => item.id !== params.id)
      if (search.get('runs') === 'delete') state.runs = []
      return { ok: true }
    },
  ],
  ['POST', '/logout', signOut, false],
  ['DELETE', '/me', signOut],
]

function signOut(state) {
  state.signedIn = false
  window.sessionStorage.setItem('mock', 'signed_out')
  return { ok: true }
}

function match(pattern, path) {
  const want = pattern.split('/')
  const have = path.split('/')
  if (want.length !== have.length) return null
  const params = {}
  for (const [index, part] of want.entries()) {
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(have[index])
    else if (part !== have[index]) return null
  }
  return params
}

/** What the mock answers. Exported for the test that holds it to what the server sends. */
export function answer(state, method, url, body) {
  const path = url.pathname.replace(/^\/api/, '')
  if (state.mode === 'error' && path !== '/me') {
    throw new Refusal(500, 'server_error', 'Something went wrong on our side. Wait a moment, then try again.')
  }
  for (const [wanted, pattern, handler, isPrivate = true] of ROUTES) {
    const params = wanted === method ? match(pattern, path) : null
    if (!params) continue
    if (isPrivate && !state.signedIn) throw new Refusal(401, 'signed_out', 'Link your watch to see this.')
    return handler(state, { params, search: url.searchParams, body })
  }
  throw new Refusal(404, 'not_found', 'We could not find that.')
}

const reply = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

export function installMockApi() {
  const state = createState()
  const realFetch = window.fetch.bind(window)

  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, window.location.origin)
    if (!url.pathname.startsWith('/api/')) return realFetch(input, init)
    await new Promise((done) => setTimeout(done, 250))
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    try {
      const body = init.body ? JSON.parse(init.body) : {}
      return reply(200, structuredClone(answer(state, init.method ?? 'GET', url, body)))
    } catch (error) {
      return reply(error.status ?? 500, { error: { code: error.code ?? 'mock_failed', message: error.message } })
    }
  }

  // Linking leaves the site for real. Here it goes straight to the first question.
  document.addEventListener(
    'click',
    (event) => {
      if (!event.target.closest?.('a[href^="/api/connect/"]')) return
      event.preventDefault()
      window.sessionStorage.setItem('mock', 'ok')
      window.location.assign('/welcome')
    },
    true,
  )
}
