import { randomUUID } from 'node:crypto'
import { StoreError } from './errors.js'
import { countAccuracy } from './accuracy.js'
import { importableRun, mergeStoredRun, uniqueByKey, RACE_FIELDS, RUN_FIELDS } from './run-merge.js'

const copy = (value) => (value === undefined ? undefined : structuredClone(value))
const newestFirst = (field) => (a, b) => (a[field] < b[field] ? 1 : a[field] > b[field] ? -1 : a.id < b.id ? -1 : 1)
const pick = (source, fields) =>
  Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [field, copy(source[field])]))

const USER_FIELDS = ['displayName', 'profile']
const CONNECTION_FIELDS = ['tokens', 'meta', 'status', 'lastSyncAt', 'syncedTo', 'coarseIds']
const isLinked = (row) => Boolean(row) && row.status !== 'unlinked'

/** Keeps everything in this process. For local work and tests only. */
export const createMemoryStore = ({ now = () => new Date() } = {}) => {
  const users = new Map()
  const connections = new Map()
  const runs = new Map()
  const checkIns = new Map()
  const predictions = new Map()
  const consents = []
  const sleep = new Map()
  const visits = new Map()
  const clients = new Map()

  const timestamp = () => new Date(now()).toISOString()
  const requireUser = (userId) => {
    if (!users.has(userId)) throw new StoreError('missing_user')
  }
  const owned = (map, userId, id) => {
    const row = map.get(id)
    return row && row.userId === userId ? row : null
  }
  const ofUser = (map, userId) => [...map.values()].filter((row) => row.userId === userId)

  const removeRun = (id) => {
    runs.delete(id)
    for (const checkIn of checkIns.values()) if (checkIn.runId === id) checkIn.runId = null
  }

  return {
    async createUser({ displayName = null, isDemo = false }) {
      const user = { id: randomUUID(), displayName, isDemo, profile: null, createdAt: timestamp() }
      users.set(user.id, user)
      return copy(user)
    },
    async getUser(id) {
      return copy(users.get(id)) ?? null
    },
    async updateUser(id, patch) {
      const user = users.get(id)
      if (!user) return null
      Object.assign(user, pick(patch, USER_FIELDS))
      return copy(user)
    },
    async deleteUser(id) {
      for (const map of [connections, runs, checkIns, predictions, sleep, visits]) {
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
        Object.assign(existing, { tokens, meta: copy(meta), status: 'active', linkId: randomUUID(), coarseIds: [] })
        return copy(existing)
      }
      const row = {
        id: randomUUID(), userId, provider, providerUserId, tokens, meta: copy(meta), status: 'active',
        linkId: randomUUID(), coarseIds: [], syncClaimedAt: null, lastSyncAt: null, syncedTo: null, createdAt: timestamp(),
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
        status: 'unlinked', tokens: null, meta: {}, linkId: randomUUID(), coarseIds: [],
        syncClaimedAt: null, lastSyncAt: null, syncedTo: null,
      })
      return true
    },
    async deleteConnection(userId, id) {
      return owned(connections, userId, id) ? connections.delete(id) : false
    },
    async listActiveConnections({ limit = 100 } = {}) {
      return copy(
        [...connections.values()]
          .filter((row) => row.status === 'active')
          .sort((a, b) => ((a.syncClaimedAt ?? '') < (b.syncClaimedAt ?? '') ? -1 : 1))
          .slice(0, limit),
      )
    },
    async claimSync(connectionId, nowIso, minIntervalSec) {
      const row = connections.get(connectionId)
      if (!isLinked(row)) return false
      const cutoff = new Date(Date.parse(nowIso) - minIntervalSec * 1000).toISOString()
      if (row.syncClaimedAt !== null && row.syncClaimedAt > cutoff) return false
      row.syncClaimedAt = new Date(nowIso).toISOString()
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
          const id = randomUUID()
          runs.set(id, {
            id, userId, provider: run.provider, providerRunId: run.providerRunId,
            ...copy(importableRun(run)), isRace: false, raceDistanceM: null, officialTimeSec: null,
          })
          result.added += 1
        }
      }
      return result
    },
    async listRuns(userId, { sinceIso, limit } = {}) {
      const rows = ofUser(runs, userId).filter((run) => !sinceIso || run.startAt >= sinceIso).sort(newestFirst('startAt'))
      return copy(limit ? rows.slice(0, limit) : rows)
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

    async addCheckIn({ userId, runId = null, at, pain, area = null, side = null, effort = null, note = null }) {
      requireUser(userId)
      const row = { id: randomUUID(), userId, runId, at, pain, area, side, effort, note }
      checkIns.set(row.id, row)
      return copy(row)
    },
    async listCheckIns(userId, { sinceIso } = {}) {
      return copy(ofUser(checkIns, userId).filter((row) => !sinceIso || row.at >= sinceIso).sort(newestFirst('at')))
    },
    async deleteCheckIn(userId, id) {
      return owned(checkIns, userId, id) ? checkIns.delete(id) : false
    },

    // The first prediction of a day stays. Replacing it could swap a prediction made before
    // a race for one made after it.
    async savePrediction({ userId, distanceM, madeAt, lowSec, midSec, highSec, confidence = null, basis = null }) {
      requireUser(userId)
      const day = new Date(madeAt).toISOString().slice(0, 10)
      const key = `${userId}:${distanceM}:${day}`
      if (predictions.has(key)) return false
      predictions.set(key, {
        id: randomUUID(), userId, distanceM, day, madeAt, lowSec, midSec, highSec, confidence, basis: copy(basis),
      })
      return true
    },
    async listPredictions(userId) {
      return copy(ofUser(predictions, userId).sort(newestFirst('madeAt')))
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

    async upsertSleep(userId, nights) {
      requireUser(userId)
      for (const { date, minutes } of nights) sleep.set(`${userId}:${date}`, { userId, date, minutes })
    },
    async listSleep(userId, { sinceIso } = {}) {
      const since = sinceIso?.slice(0, 10)
      return ofUser(sleep, userId)
        .filter((night) => !since || night.date >= since)
        .sort((a, b) => (a.date < b.date ? -1 : 1))
        .map(({ date, minutes }) => ({ date, minutes }))
    },

    async markVisit(userId, day) {
      requireUser(userId)
      visits.set(`${userId}:${day}`, { userId, day })
    },
    async listVisits(userId) {
      return ofUser(visits, userId).map((visit) => visit.day).sort()
    },

    async getProviderClient(key) {
      return copy(clients.get(key)) ?? null
    },
    async saveProviderClient(key, value) {
      clients.set(key, copy(value))
    },

    async accuracySummary() {
      const real = [...users.values()].filter((user) => !user.isDemo)
      return countAccuracy(
        real.map((user) => ({
          races: ofUser(runs, user.id).filter((run) => run.isRace),
          predictions: ofUser(predictions, user.id),
        })),
      )
    },
  }
}
