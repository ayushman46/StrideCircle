import { randomUUID } from 'node:crypto'
import { StoreError } from './errors.js'
import { countAccuracy } from './accuracy.js'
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

  return {
    async createUser({ id = randomUUID(), createdAt = timestamp(), displayName = null, isDemo = false }) {
      const user = { id, displayName, isDemo, profile: null, sessionsValidFrom: null, createdAt }
      users.set(user.id, user)
      return copy(user)
    },
    async getUser(id) {
      return copy(users.get(id)) ?? null
    },
    async nameUser(id, displayName) {
      if (users.has(id)) users.get(id).displayName = displayName
    },
    async mergeProfile(id, patch, defaults = {}) {
      const user = users.get(id)
      if (!user) return null
      user.profile = copy({ ...defaults, ...user.profile, ...patch })
      return copy(user)
    },
    async endSessions(id, iso) {
      if (users.has(id)) users.get(id).sessionsValidFrom = iso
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
      const old = [...users.values()].filter((user) => user.isDemo && user.createdAt < iso)
      for (const user of old) await this.deleteUser(user.id)
      return old.length
    },

    async upsertConnection({ userId, provider, providerUserId, tokens, meta = {} }) {
      requireUser(userId)
      const existing = [...connections.values()].find(
        (row) => row.provider === provider && row.providerUserId === providerUserId,
      )
      if (existing) {
        if (existing.userId !== userId) throw new StoreError('already_linked')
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
          .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)),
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
      if (!isLinked(row) || (linkId && row.linkId !== linkId)) return null
      Object.assign(row, pick(patch, CONNECTION_FIELDS))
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
      return [...connections.values()]
        .filter((row) => row.status === 'active' && (!dueAt || row.syncRetryAt === null || row.syncRetryAt <= dueAt))
        .sort((a, b) => (before(a, b) ? -1 : 1))
        .slice(offset, offset + limit)
        .map((row) => pick(row, LINE_FIELDS))
    },
    async claimSync(connectionId, nowIso, minIntervalSec) {
      const row = connections.get(connectionId)
      if (!isLinked(row)) return false
      const at = new Date(nowIso).toISOString()
      if (row.syncFreeAt !== null && row.syncFreeAt > at) return false
      row.syncClaimedAt = at
      row.syncFreeAt = new Date(Date.parse(at) + minIntervalSec * 1000).toISOString()
      return true
    },

    async upsertRuns(userId, incoming) {
      requireUser(userId)
      const result = { added: 0, updated: 0 }
      for (const run of uniqueByKey(incoming, (item) => `${item.provider}:${item.providerRunId}`)) {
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
      const rows = ofUser(runs, userId)
        .filter((run) => (!sinceIso || run.startAt >= sinceIso) && (!beforeIso || run.startAt < beforeIso))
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
      const run = owned(runs, userId, id)
      if (!run) return null
      Object.assign(run, pick(patch, [...RUN_FIELDS, ...RACE_FIELDS]))
      return copy(run)
    },
    async deleteRuns(userId, ids) {
      const gone = ids.filter((id) => owned(runs, userId, id))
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
     * sent twice. Fails with `full` when the runner already holds `max`.
     */
    async addCheckIn({ userId, runId = null, at, pain, area = null, side = null, effort = null, note = null }, { max = Infinity } = {}) {
      requireUser(userId)
      const mine = ofUser(checkIns, userId)
      const fresh = { runId, pain, area, side, effort, note }
      const madeAt = new Date(now()).getTime()
      // The one saved last, when two fit: the database picks that one too.
      const twin = mine.findLast(
        (row) =>
          madeAt - createdAt.get(row.id) < SAME_CHECK_IN_MS &&
          Math.abs(Date.parse(row.at) - Date.parse(at)) <= SAME_CHECK_IN_MS &&
          Object.keys(fresh).every((field) => row[field] === fresh[field]),
      )
      if (twin) return copy(twin)
      if (mine.length >= max) throw new StoreError('full')
      const id = newId(checkIns, 'check-in', userId, runId, at)
      const row = { id, userId, ...fresh, at }
      checkIns.set(row.id, row)
      createdAt.set(row.id, madeAt)
      return copy(pick(row, ['id', 'userId', 'runId', 'at', 'pain', 'area', 'side', 'effort', 'note']))
    },
    /** Newest first. `runIds` gives the check-ins on those runs, whenever they were made. */
    async listCheckIns(userId, { sinceIso, beforeIso, runIds } = {}) {
      return copy(
        ofUser(checkIns, userId)
          .filter((row) => (!sinceIso || row.at >= sinceIso) && (!beforeIso || row.at < beforeIso))
          .filter((row) => !runIds || runIds.includes(row.runId))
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
      requireUser(userId)
      if (basis?.runId && !runs.has(basis.runId)) return false
      const fresh = { lowSec, midSec, highSec, confidence, basis }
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
      const mine = ofUser(predictions, userId)
      const found = new Set(races.filter((race) => race.distanceM > 0).map((race) => rangeBefore(mine, race)).filter(Boolean))
      return copy([...found].sort(newestFirst('madeAt')))
    },

    async addConsent({ userId, kind, granted, version, at }) {
      requireUser(userId)
      const row = { userId, kind, granted, version, at }
      consents.push(row)
      return copy(row)
    },
    async listConsents(userId) {
      return copy(consents.filter((row) => row.userId === userId))
    },

    async upsertSleep(userId, provider, nights) {
      requireUser(userId)
      const ids = uniqueByKey(nights, (night) => night.date).map(({ date, minutes }) => {
        const key = `${userId}:${provider}:${date}`
        const id = sleep.get(key)?.id ?? randomUUID()
        sleep.set(key, { id, userId, provider, date, minutes })
        return id
      })
      return ids
    },
    async listSleep(userId, { sinceIso } = {}) {
      const since = sinceIso?.slice(0, 10)
      return ofUser(sleep, userId)
        .filter((night) => !since || night.date >= since)
        .sort((a, b) => (a.date === b.date ? (a.provider < b.provider ? -1 : 1) : a.date < b.date ? -1 : 1))
        .map(({ id, provider, date, minutes }) => ({ id, provider, date, minutes }))
    },
    async deleteSleep(userId, ids) {
      const gone = [...sleep].filter(([, night]) => night.userId === userId && ids.includes(night.id))
      for (const [key] of gone) sleep.delete(key)
      return gone.length
    },
    async deleteSleepByProvider(userId, provider) {
      const gone = [...sleep].filter(([, night]) => night.userId === userId && night.provider === provider)
      for (const [key] of gone) sleep.delete(key)
      return gone.length
    },

    async markVisit(userId, day) {
      requireUser(userId)
      visits.set(`${userId}:${day}`, { userId, day })
    },
    async listVisits(userId) {
      return ofUser(visits, userId).map((visit) => visit.day).sort()
    },

    async addNotice({ userId = null, title, body, at = timestamp() }) {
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
      requireUser(userId)
      const key = `${userId}:${noticeId}`
      if (!noticeReads.has(key)) noticeReads.set(key, { userId, at: iso })
    },

    async getProviderClient(key) {
      return copy(clients.get(key)) ?? null
    },
    async saveProviderClient(key, value) {
      clients.set(key, copy(value))
    },

    async countHit(key, windowSec, by = 1) {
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
      limits.set(key, { hits: 0, resetsAt: Date.parse(untilIso) })
    },
    async getWait(key) {
      const entry = limits.get(key)
      return entry ? new Date(entry.resetsAt).toISOString() : null
    },
    async deleteLimitsBefore(iso) {
      const gone = [...limits].filter(([, entry]) => entry.resetsAt < Date.parse(iso))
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
  }
}
