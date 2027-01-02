import { randomUUID } from 'node:crypto'
import { StoreError } from './errors.js'
import { countAccuracy } from './accuracy.js'
import { day, flag, json, maybe, oneOf, real, text, time, uuid, whole, within } from './checks.js'
import {
  fastSplits, importableRun, mergeStoredRun, rangeBefore, sameRange, uniqueByKey, OUTLINE_FIELDS, RACE_FIELDS, RUN_FIELDS,
} from './run-merge.js'

const copy = (value) => (value === undefined ? undefined : structuredClone(value))
const newestFirst = (field) => (a, b) => (a[field] < b[field] ? 1 : a[field] > b[field] ? -1 : a.id < b.id ? -1 : 1)
const pick = (source, fields) =>
  Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [field, copy(source[field])]))

const CONNECTION_FIELDS = [
  'tokens', 'meta', 'status', 'lastSyncAt', 'syncedTo', 'coarseIds', 'syncFreeAt', 'syncFailures', 'syncRetryAt', 'caughtUpAt',
]
// A link in the nightly line. No tokens: whoever syncs it reads the whole link again after claiming it.
export const LINE_FIELDS = [
  'id', 'userId', 'provider', 'providerUserId', 'status', 'linkId', 'syncClaimedAt', 'syncFreeAt', 'syncFailures', 'syncRetryAt',
  'lastSyncAt', 'syncedTo', 'caughtUpAt',
]
const NOT_SYNCED = { syncClaimedAt: null, syncFreeAt: null, syncFailures: 0, syncRetryAt: null, caughtUpAt: null }
const SAME_CHECK_IN_MS = 60_000
const RACE_COPY_MS = 6 * 60_000
const isLinked = (row) => Boolean(row) && row.status !== 'unlinked'
const missingId = (value) => value === null || value === undefined
const linkOrder = (row) => `${row.createdAt} ${row.provider} ${row.providerUserId}`

const BRANDS = ['coros', 'polar', 'fitbit', 'garmin']
const RUN_BRANDS = [...BRANDS, 'demo']
const TIMES_OF_A_LINK = ['lastSyncAt', 'syncedTo', 'syncFreeAt', 'syncRetryAt', 'caughtUpAt']
const WHOLE_OF_A_RUN = ['elapsedSec', 'timerSec', 'pausedSec', 'pauseCount', 'avgHr', 'maxHr', 'sleepMin', 'officialTimeSec']
const REAL_OF_A_RUN = ['elevationGainM', 'startLat', 'startLon', 'raceDistanceM']

// The checks the schema makes on a run (sql/001_stride_circle.sql). Only the fields that are there are looked at.
const checkedRun = (fields) => {
  const run = { ...fields }
  const has = (field) => run[field] !== undefined
  if (has('startAt')) run.startAt = time(run.startAt, 'startAt')
  if (has('utcOffsetMin')) run.utcOffsetMin = whole(run.utcOffsetMin, 'utcOffsetMin')
  if (has('name')) run.name = text(run.name, 'name')
  if (has('sport')) run.sport = oneOf(run.sport, ['run', 'trail', 'treadmill'], 'sport')
  if (has('distanceM')) run.distanceM = real(run.distanceM, 'distanceM')
  if (has('detail')) run.detail = oneOf(run.detail, ['samples', 'splits', 'summary'], 'detail')
  if (has('isRace')) run.isRace = flag(run.isRace, 'isRace')
  for (const field of WHOLE_OF_A_RUN) if (has(field)) run[field] = maybe.whole(run[field], field)
  for (const field of REAL_OF_A_RUN) if (has(field)) run[field] = maybe.real(run[field], field)
  for (const field of ['efforts', 'splits']) if (has(field)) run[field] = json(run[field], field)
  if (has('weather')) run.weather = maybe.json(run.weather, 'weather')
  return run
}

// Every call that takes ids, and where: an id that is not one makes the database fail, not answer "not found".
const ID_PLACES = {
  getUser: [0], nameUser: [0], mergeProfile: [0], endSessions: [0], deleteUser: [0], listConnections: [0], getConnection: [0, 1],
  updateConnection: [0], unlinkConnection: [0, 1], deleteConnection: [0, 1], claimSync: [0], upsertRuns: [0], listRuns: [0],
  listRaceRuns: [0], getRun: [0, 1], updateRun: [0, 1], deleteRuns: [0], deleteRunsByProvider: [0], listCheckIns: [0],
  deleteCheckIn: [0, 1], listPredictions: [0], listRangesBefore: [0], listConsents: [0], upsertSleep: [0], listSleep: [0],
  deleteSleep: [0], deleteSleepByProvider: [0], markVisit: [0], listVisits: [0], listNotices: [0], markNoticeRead: [0, 1],
}
const withCheckedIds = (store) => {
  for (const [name, places] of Object.entries(ID_PLACES)) {
    const inner = store[name]
    store[name] = async function checked(...args) {
      for (const place of places) uuid(args[place])
      return inner.apply(this, args)
    }
  }
  return store
}

/**
 * Keeps everything in this process. For local work and tests only.
 * `idFor` gets words that describe the new row, so the sample store can give the same row the same id again.
 */
export const createMemoryStore = ({ now = () => new Date(), idFor = () => randomUUID() } = {}) => {
  const users = new Map()
  const connections = new Map()
  const runs = new Map()
  const checkIns = new Map()
  const createdAt = new Map() // check-in id -> when it was saved, which is not when it says it happened
  const predictions = new Map()
  const consents = []
  const sleep = new Map()
  const visits = new Map()
  const clients = new Map()
  const limits = new Map()
  const notices = new Map()
  const noticeReads = new Map()

  const timestamp = () => new Date(now()).toISOString()
  const requireUser = (userId) => {
    if (!users.has(userId)) throw new StoreError('missing_user')
  }
  const owned = (map, userId, id) => {
    const row = map.get(id)
    return row && row.userId === userId ? row : null
  }
  const newId = (map, ...words) => {
    const id = idFor(...words)
    return map.has(id) ? randomUUID() : id
  }
  const ofUser = (map, userId) => [...map.values()].filter((row) => row.userId === userId)

  const removeRun = (id) => {
    runs.delete(id)
    for (const checkIn of checkIns.values()) if (checkIn.runId === id) checkIn.runId = null
    for (const [key, row] of predictions) if (row.basis?.runId === id) predictions.delete(key)
  }

  return withCheckedIds({
    async createUser({ id = randomUUID(), createdAt = timestamp(), displayName = null, isDemo = false }) {
      const user = {
        id: uuid(id), displayName: maybe.text(displayName, 'displayName'), isDemo: flag(isDemo, 'isDemo'), profile: null,
        sessionsValidFrom: null, createdAt: time(createdAt, 'createdAt'),
      }
      users.set(user.id, user)
      return copy(user)
    },
    async getUser(id) {
      return copy(users.get(id)) ?? null
    },
    async nameUser(id, displayName) {
      const name = maybe.text(displayName, 'displayName')
      if (users.has(id)) users.get(id).displayName = name
    },
    async mergeProfile(id, patch, defaults = {}) {
      const [given, base] = [json(patch, 'patch'), json(defaults, 'defaults')]
      const user = users.get(id)
      if (!user) return null
      user.profile = { ...base, ...user.profile, ...given }
      return copy(user)
    },
    async endSessions(id, iso) {
      const at = time(iso)
      if (users.has(id)) users.get(id).sessionsValidFrom = at
    },
    async deleteUser(id) {
      for (const row of ofUser(checkIns, id)) createdAt.delete(row.id)
      for (const map of [connections, runs, checkIns, predictions, sleep, visits, notices, noticeReads]) {
        for (const [key, row] of map) if (row.userId === id) map.delete(key)
      }
      for (let i = consents.length - 1; i >= 0; i -= 1) if (consents[i].userId === id) consents.splice(i, 1)
      return users.delete(id)
    },
    async deleteDemoUsersBefore(iso) {
      const before = time(iso)
      const old = [...users.values()].filter((user) => user.isDemo && user.createdAt < before)
      for (const user of old) await this.deleteUser(user.id)
      return old.length
    },

    async upsertConnection({ userId, provider, providerUserId, tokens, meta = {} }) {
      uuid(userId)
      oneOf(provider, BRANDS, 'provider')
      ;[providerUserId, tokens, meta] = [text(providerUserId, 'providerUserId'), text(tokens, 'tokens'), json(meta, 'meta')]
      const existing = [...connections.values()].find(
        (row) => row.provider === provider && row.providerUserId === providerUserId,
      )
      // The database looks at who holds the brand account before it looks for the runner.
      if (existing && existing.userId !== userId) throw new StoreError('already_linked')
      requireUser(userId)
      if (existing) {
        // A link made again starts with a clean slate, so its first sync is not held up by one that failed before.
        Object.assign(existing, {
          tokens, meta: copy(meta), status: 'active', linkId: randomUUID(), coarseIds: [], ...NOT_SYNCED,
        })
        return copy(existing)
      }
      const row = {
        id: randomUUID(), userId, provider, providerUserId, tokens, meta: copy(meta), status: 'active',
        linkId: randomUUID(), coarseIds: [], ...NOT_SYNCED, lastSyncAt: null, syncedTo: null, createdAt: timestamp(),
      }
      connections.set(row.id, row)
      return copy(row)
    },
    async listConnections(userId, { includeUnlinked = false } = {}) {
      return copy(
        ofUser(connections, userId)
          .filter((row) => includeUnlinked || isLinked(row))
          // Two links made in the same instant keep one order, here and in the database: by brand, then by account.
          .sort((a, b) => (linkOrder(a) < linkOrder(b) ? -1 : 1)),
      )
    },
    async getConnection(userId, id) {
      const row = owned(connections, userId, id)
      return isLinked(row) ? copy(row) : null
    },
    async findConnection(provider, providerUserId) {
      const row = [...connections.values()].find(
        (item) => item.provider === provider && item.providerUserId === providerUserId,
      )
      return copy(row) ?? null
    },
    async updateConnection(id, patch, { linkId } = {}) {
      const row = connections.get(id)
      const fields = pick(patch, CONNECTION_FIELDS)
      if ('tokens' in fields) fields.tokens = maybe.text(fields.tokens, 'tokens')
      if ('meta' in fields) fields.meta = json(fields.meta, 'meta')
      if ('coarseIds' in fields) fields.coarseIds = json(fields.coarseIds, 'coarseIds')
      if ('status' in fields) oneOf(fields.status, ['active', 'reconnect', 'unlinked'], 'status')
      if ('syncFailures' in fields) fields.syncFailures = whole(fields.syncFailures, 'syncFailures')
      for (const field of TIMES_OF_A_LINK) if (field in fields) fields[field] = maybe.time(fields[field], field)
      if (linkId) uuid(linkId, 'linkId')
      if (!isLinked(row) || (linkId && row.linkId !== linkId)) return null
      const next = { ...row, ...fields }
      // Tokens are there exactly as long as the link is: the schema holds the two together.
      if ((next.tokens === null) !== (next.status === 'unlinked')) throw new StoreError('database', 'tokens and status do not fit')
      Object.assign(row, fields)
      return copy(row)
    },
    async unlinkConnection(userId, id) {
      const row = owned(connections, userId, id)
      if (!isLinked(row)) return false
      Object.assign(row, {
        status: 'unlinked', tokens: null, meta: {}, linkId: randomUUID(), coarseIds: [], ...NOT_SYNCED,
        lastSyncAt: null, syncedTo: null,
      })
      return true
    },
    async deleteConnection(userId, id) {
      return owned(connections, userId, id) ? connections.delete(id) : false
    },
    /** The nightly line: whoever was brought up to date longest ago comes first. `dueAt` leaves out links that failed and are still waiting. */
    async listActiveConnections({ limit = 100, dueAt = null, offset = 0 } = {}) {
      const before = (a, b) => (a.caughtUpAt ?? '') < (b.caughtUpAt ?? '') || (a.caughtUpAt === b.caughtUpAt && a.id < b.id)
      const due = maybe.time(dueAt, 'dueAt')
      return [...connections.values()]
        .filter((row) => row.status === 'active' && (!due || row.syncRetryAt === null || row.syncRetryAt <= due))
        .sort((a, b) => (before(a, b) ? -1 : 1))
        .slice(offset, offset + limit)
        .map((row) => pick(row, LINE_FIELDS))
    },
    async claimSync(connectionId, nowIso, minIntervalSec) {
      const at = time(nowIso)
      whole(minIntervalSec, 'minIntervalSec')
      const row = connections.get(connectionId)
      if (!isLinked(row)) return false
      if (row.syncFreeAt !== null && row.syncFreeAt > at) return false
      row.syncClaimedAt = at
      row.syncFreeAt = new Date(Date.parse(at) + minIntervalSec * 1000).toISOString()
      return true
    },

    async upsertRuns(userId, incoming) {
      const result = { added: 0, updated: 0 }
      // Nothing to save asks the database nothing, so it does not notice that the runner is gone either.
      if (!incoming.length) return result
      const wanted = uniqueByKey(incoming, (item) => `${item.provider}:${item.providerRunId}`).map((item) => ({
        ...item, provider: oneOf(item.provider, RUN_BRANDS, 'provider'), providerRunId: text(item.providerRunId, 'providerRunId'),
        ...checkedRun(importableRun(item)),
      }))
      requireUser(userId)
      for (const run of wanted) {
        const existing = [...runs.values()].find(
          (row) => row.userId === userId && row.provider === run.provider && row.providerRunId === run.providerRunId,
        )
        if (existing) {
          const merged = mergeStoredRun(existing, run)
          if (!merged) continue
          Object.assign(existing, copy(merged))
          result.updated += 1
        } else {
          const id = newId(runs, 'run', userId, run.provider, run.providerRunId)
          runs.set(id, {
            id, userId, provider: run.provider, providerRunId: run.providerRunId,
            ...copy(importableRun(run)), isRace: false, raceDistanceM: null, officialTimeSec: null,
          })
          result.added += 1
        }
      }
      return result
    },
    /** Newest first. `sinceIso` is the earliest start that counts, `beforeIso` the first that no longer does. */
    async listRuns(userId, { sinceIso, beforeIso, limit, outline = false } = {}) {
      const [since, before] = [maybe.time(sinceIso || null, 'sinceIso'), maybe.time(beforeIso || null, 'beforeIso')]
      const rows = ofUser(runs, userId)
        .filter((run) => (!since || run.startAt >= since) && (!before || run.startAt < before))
        .sort(newestFirst('startAt'))
      const wanted = copy(limit === undefined ? rows : rows.slice(0, limit))
      if (!outline) return wanted
      return wanted.map((run) => ({
        ...pick(run, ['id', 'userId', 'provider', 'providerRunId', ...OUTLINE_FIELDS]), splits: fastSplits(run.splits),
      }))
    },
    /** Every race, with any other run that began within 6 minutes of it: a second brand's copy of the same run. */
    async listRaceRuns(userId) {
      const mine = ofUser(runs, userId)
      const races = mine.filter((run) => run.isRace).map((run) => Date.parse(run.startAt))
      return copy(mine.filter((run) => races.some((at) => Math.abs(Date.parse(run.startAt) - at) <= RACE_COPY_MS)).sort(newestFirst('startAt')))
    },
    async getRun(userId, id) {
      return copy(owned(runs, userId, id))
    },
    async updateRun(userId, id, patch) {
      const fields = checkedRun(pick(patch, [...RUN_FIELDS, ...RACE_FIELDS]))
      const run = owned(runs, userId, id)
      if (!run) return null
      Object.assign(run, fields)
      return copy(run)
    },
    async deleteRuns(userId, ids) {
      const gone = ids.filter((id) => owned(runs, uuid(userId), uuid(id)))
      for (const id of gone) removeRun(id)
      return gone.length
    },
    async deleteRunsByProvider(userId, provider) {
      const gone = ofUser(runs, userId).filter((run) => run.provider === provider)
      for (const run of gone) removeRun(run.id)
      return gone.length
    },

    /**
     * The same answers again within a minute give the check-in that is already there: a double tap, or a request
     * sent twice. Only when that one is the newest and nobody has cleared it: after "no pain", or after a doctor cleared
     * the first, the same words are a new report, and have to count. Fails with `full` when the runner already holds `max`.
     * `restored` is for a check-in that was saved before, so it is never taken for a repeat.
     */
    async addCheckIn({ userId, runId = null, at, pain, area = null, side = null, effort = null, note = null }, { max = Infinity, restored = false } = {}) {
      uuid(userId)
      at = time(at, 'at')
      const fresh = {
        runId: maybe.uuid(runId, 'runId'), pain: whole(pain, 'pain', 0, 3), area: maybe.text(area, 'area'),
        side: maybe.oneOf(side, ['left', 'right', 'both'], 'side'), effort: maybe.whole(effort, 'effort', 1, 10),
        note: note === null ? null : within(text(note, 'note'), 500, 'note'),
      }
      // A check-in on a run that is not there fails as one for a runner who is not: the same broken link in the database.
      if (!users.has(userId) || (fresh.runId && !runs.has(fresh.runId))) throw new StoreError('missing_user')
      const mine = ofUser(checkIns, userId)
      const madeAt = new Date(now()).getTime()
      const last = mine.at(-1) // the map keeps them in the order they were saved
      const isRepeat = last && !restored && last.clearedAt === null &&
        madeAt - createdAt.get(last.id) < SAME_CHECK_IN_MS &&
        Math.abs(Date.parse(last.at) - Date.parse(at)) <= SAME_CHECK_IN_MS &&
        Object.keys(fresh).every((field) => last[field] === fresh[field])
      if (isRepeat) return copy(last)
      if (mine.length >= max) throw new StoreError('full')
      const id = newId(checkIns, 'check-in', userId, runId, at)
      const row = { id, userId, ...fresh, at, clearedAt: null }
      checkIns.set(row.id, row)
      createdAt.set(row.id, madeAt)
      return copy(row)
    },
    /**
     * Marks a check-in as cleared by a doctor, at `atIso`. The first time counts: once set, it stays. Gives the
     * check-in, or null when the runner has none with this id.
     */
    async clearCheckIn(userId, id, atIso) {
      const row = owned(checkIns, userId, id)
      if (!row) return null
      row.clearedAt ??= time(atIso, 'at')
      return copy(row)
    },
    /** Newest first. `runIds` gives the check-ins on those runs, whenever they were made, and `area` those for one place. */
    async listCheckIns(userId, { sinceIso, beforeIso, runIds, area } = {}) {
      const [since, before] = [maybe.time(sinceIso || null, 'sinceIso'), maybe.time(beforeIso || null, 'beforeIso')]
      for (const id of runIds ?? []) uuid(id, 'runId')
      return copy(
        ofUser(checkIns, userId)
          .filter((row) => (!since || row.at >= since) && (!before || row.at < before))
          .filter((row) => (!runIds || runIds.includes(row.runId)) && (!area || row.area === area))
          .sort(newestFirst('at')),
      )
    },
    async deleteCheckIn(userId, id) {
      if (!owned(checkIns, userId, id)) return false
      createdAt.delete(id)
      return checkIns.delete(id)
    },

    // A range is saved when it differs from the one saved last for that distance. Nothing is ever replaced: a race
    // is checked against the last range from before it. `slack` lets a range nobody saw move a little without a new row.
    async savePrediction({ userId, distanceM, madeAt, lowSec, midSec, highSec, confidence = null, basis = null }, { slack = 0 } = {}) {
      uuid(userId)
      ;[distanceM, madeAt] = [real(distanceM, 'distanceM'), time(madeAt, 'madeAt')]
      const fresh = {
        lowSec: whole(lowSec, 'lowSec'), midSec: whole(midSec, 'midSec'), highSec: whole(highSec, 'highSec'),
        confidence: maybe.text(confidence, 'confidence'), basis: maybe.json(basis, 'basis'),
      }
      if (!missingId(fresh.basis?.runId)) uuid(fresh.basis.runId, 'basis.runId')
      real(slack, 'slack')
      requireUser(userId)
      if (fresh.basis?.runId && !runs.has(fresh.basis.runId)) return false
      const last = ofUser(predictions, userId).filter((row) => row.distanceM === distanceM).sort(newestFirst('madeAt'))[0]
      if (last && sameRange(last, fresh, slack)) return false
      const id = newId(predictions, 'prediction', userId, distanceM, madeAt)
      predictions.set(id, { id, userId, distanceM, madeAt, ...copy(fresh) })
      return true
    },
    async listPredictions(userId) {
      return copy(ofUser(predictions, userId).sort(newestFirst('madeAt')))
    },
    /** For each of `races` ({ startAt, distanceM }), the last range saved before it started. */
    async listRangesBefore(userId, races) {
      races = races.map((race) => ({ startAt: time(race.startAt, 'startAt'), distanceM: real(race.distanceM, 'distanceM') }))
      const mine = ofUser(predictions, userId)
      const found = new Set(races.filter((race) => race.distanceM > 0).map((race) => rangeBefore(mine, race)).filter(Boolean))
      return copy([...found].sort(newestFirst('madeAt')))
    },

    async addConsent({ userId, kind, granted, version, at }) {
      uuid(userId)
      const row = {
        userId, kind: oneOf(kind, ['adult', 'storage'], 'kind'), granted: flag(granted, 'granted'), version: text(version, 'version'),
        at: time(at, 'at'),
      }
      requireUser(userId)
      consents.push(row)
      return copy(row)
    },
    async listConsents(userId) {
      return copy(consents.filter((row) => row.userId === userId))
    },

    async upsertSleep(userId, provider, nights) {
      // As with runs: no nights, no question to the database.
      if (!nights.length) return []
      oneOf(provider, RUN_BRANDS, 'provider')
      const wanted = uniqueByKey(nights, (night) => night.date)
        .map((night) => ({ date: day(night.date, 'date'), minutes: whole(night.minutes, 'minutes', 0, 1440) }))
      requireUser(userId)
      const ids = wanted.map(({ date, minutes }) => {
        const key = `${userId}:${provider}:${date}`
        const id = sleep.get(key)?.id ?? randomUUID()
        sleep.set(key, { id, userId, provider, date, minutes })
        return id
      })
      return ids
    },
    async listSleep(userId, { sinceIso } = {}) {
      const since = sinceIso ? day(sinceIso.slice(0, 10), 'sinceIso') : null
      return ofUser(sleep, userId)
        .filter((night) => !since || night.date >= since)
        .sort((a, b) => (a.date === b.date ? (a.provider < b.provider ? -1 : 1) : a.date < b.date ? -1 : 1))
        .map(({ id, provider, date, minutes }) => ({ id, provider, date, minutes }))
    },
    async deleteSleep(userId, ids) {
      for (const id of ids) uuid(id)
      const gone = [...sleep].filter(([, night]) => night.userId === userId && ids.includes(night.id))
      for (const [key] of gone) sleep.delete(key)
      return gone.length
    },
    async deleteSleepByProvider(userId, provider) {
      const gone = [...sleep].filter(([, night]) => night.userId === userId && night.provider === provider)
      for (const [key] of gone) sleep.delete(key)
      return gone.length
    },

    async markVisit(userId, visited) {
      day(visited, 'day')
      requireUser(userId)
      visits.set(`${userId}:${visited}`, { userId, day: visited })
    },
    async listVisits(userId) {
      return ofUser(visits, userId).map((visit) => visit.day).sort()
    },

    async addNotice({ userId = null, title, body, at = timestamp() }) {
      if (userId !== null) uuid(userId)
      ;[title, body, at] = [within(text(title, 'title'), 200, 'title', 1), within(text(body, 'body'), 4000, 'body', 1), time(at, 'at')]
      if (userId) requireUser(userId)
      const row = { id: randomUUID(), userId, title, body, at }
      notices.set(row.id, row)
      return { id: row.id, title, body, at, isPersonal: userId !== null, readAt: null }
    },
    async listNotices(userId) {
      return [...notices.values()]
        .filter((row) => row.userId === null || row.userId === userId)
        .sort(newestFirst('at'))
        .map(({ id, userId: owner, title, body, at }) => ({
          id, title, body, at, isPersonal: owner !== null, readAt: noticeReads.get(`${userId}:${id}`)?.at ?? null,
        }))
    },
    async markNoticeRead(userId, noticeId, iso) {
      const at = time(iso)
      // Reading a notice that is not there fails as reading one for a runner who is not.
      if (!users.has(userId) || !notices.has(noticeId)) throw new StoreError('missing_user')
      const key = `${userId}:${noticeId}`
      if (!noticeReads.has(key)) noticeReads.set(key, { userId, at })
    },

    async getProviderClient(key) {
      return copy(clients.get(key)) ?? null
    },
    async saveProviderClient(key, value) {
      clients.set(text(key, 'key'), json(value, 'value'))
    },

    async countHit(key, windowSec, by = 1) {
      ;[key, windowSec, by] = [text(key, 'key'), whole(windowSec, 'windowSec'), whole(by, 'by')]
      const at = new Date(now()).getTime()
      const open = limits.get(key)
      const entry = open && open.resetsAt > at ? open : { hits: 0, resetsAt: at + windowSec * 1000 }
      entry.hits += by
      limits.set(key, entry)
      return entry.hits
    },
    /** How many were counted under these keys, in windows that are still open. Looking does not start a window. */
    async getHits(keys, nowIso) {
      const open = keys.map((key) => limits.get(key)).filter((entry) => entry && entry.resetsAt > Date.parse(nowIso))
      return open.reduce((sum, entry) => sum + entry.hits, 0)
    },
    async setWait(key, untilIso) {
      limits.set(text(key, 'key'), { hits: 0, resetsAt: Date.parse(time(untilIso)) })
    },
    async getWait(key) {
      const entry = limits.get(key)
      return entry ? new Date(entry.resetsAt).toISOString() : null
    },
    async deleteLimitsBefore(iso) {
      const gone = [...limits].filter(([, entry]) => entry.resetsAt < Date.parse(time(iso)))
      for (const [key] of gone) limits.delete(key)
      return gone.length
    },

    async accuracySummary() {
      const real = [...users.values()].filter((user) => !user.isDemo)
      return countAccuracy(
        real.map((user) => ({
          races: ofUser(runs, user.id).filter((run) => run.isRace),
          // In the order the database reads them, which decides between two ranges saved at the same moment.
          predictions: ofUser(predictions, user.id).sort(newestFirst('madeAt')),
        })),
      )
    },
  })
}
