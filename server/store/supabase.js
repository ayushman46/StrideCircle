import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { eachLimit } from '../lib/time.js'
import { StoreError } from './errors.js'
import { countAccuracy } from './accuracy.js'
import { importableRun, mergeStoredRun, uniqueByKey, RACE_FIELDS, RUN_FIELDS } from './run-merge.js'

const PAGE = 1000 // PostgREST returns at most 1000 rows unless asked for more pages.
const CHUNK = 100
const MAX_PASSES = 6 // each extra pass means that somebody else saved the same run in between
const ANSWER_MS = 8000

const COLUMN = {
  userId: 'user_id', displayName: 'display_name', sessionsValidFrom: 'sessions_valid_from', isDemo: 'is_demo', createdAt: 'created_at',
  providerUserId: 'provider_user_id', syncClaimedAt: 'sync_claimed_at', lastSyncAt: 'last_sync_at', syncedTo: 'synced_to',
  providerRunId: 'provider_run_id', startAt: 'start_at', utcOffsetMin: 'utc_offset_min', distanceM: 'distance_m',
  elapsedSec: 'elapsed_sec', timerSec: 'timer_sec', pausedSec: 'paused_sec', pauseCount: 'pause_count',
  elevationGainM: 'elevation_gain_m', avgHr: 'avg_hr', maxHr: 'max_hr', startLat: 'start_lat', startLon: 'start_lon',
  sleepMin: 'sleep_min', isRace: 'is_race', raceDistanceM: 'race_distance_m', officialTimeSec: 'official_time_sec',
  linkId: 'link_id', coarseIds: 'coarse_ids', runId: 'run_id', madeAt: 'made_at', lowSec: 'low_sec', midSec: 'mid_sec', highSec: 'high_sec',
}
const column = (field) => COLUMN[field] ?? field
const toRow = (source, fields) =>
  Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [column(field), source[field]]))

const TIME_FIELDS = new Set(['createdAt', 'sessionsValidFrom', 'syncClaimedAt', 'lastSyncAt', 'syncedTo', 'startAt', 'madeAt', 'at'])
const fromRow = (row, fields) =>
  Object.fromEntries(
    fields.map((field) => {
      const value = row[column(field)] ?? null
      return [field, value !== null && TIME_FIELDS.has(field) ? new Date(value).toISOString() : value]
    }),
  )

const USER = ['id', 'displayName', 'isDemo', 'profile', 'sessionsValidFrom', 'createdAt']
const CONNECTION = [
  'id', 'userId', 'provider', 'providerUserId', 'tokens', 'meta', 'status', 'linkId', 'coarseIds',
  'syncClaimedAt', 'lastSyncAt', 'syncedTo', 'createdAt',
]
const LINKED = ['active', 'reconnect']
const RUN = ['id', 'userId', 'provider', 'providerRunId', ...RUN_FIELDS, ...RACE_FIELDS]
const CHECK_IN = ['id', 'userId', 'runId', 'at', 'pain', 'area', 'side', 'effort', 'note']
const NIGHT = ['id', 'provider', 'date', 'minutes']
const PREDICTION = ['id', 'userId', 'distanceM', 'day', 'madeAt', 'lowSec', 'midSec', 'highSec', 'confidence', 'basis']
const CONSENT = ['userId', 'kind', 'granted', 'version', 'at']

const toNotice = (row, readAt = null) => ({
  ...fromRow(row, ['id', 'title', 'body', 'at']), isPersonal: row.user_id !== null, readAt: readAt && new Date(readAt).toISOString(),
})

const chunks = (items, size) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size))

const groupBy = (items, keyOf) => {
  const groups = new Map()
  for (const item of items) {
    const key = keyOf(item)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  }
  return groups
}

/** `getClient` returns a service-role Supabase client. It is called on first use, not at start-up. */
export const createSupabaseStore = ({ getClient }) => {
  let client
  const from = (table) => {
    client ??= getClient()
    return client.from(table)
  }

  const call = (name, args) => {
    client ??= getClient()
    return client.rpc(name, args)
  }

  // Database messages can quote row values, so only the error code is kept.
  const run = async (query) => {
    const { data, error } = await query
    if (!error) return data
    if (error.code === '23503') throw new StoreError('missing_user', error.code)
    throw new StoreError('database', error.code || 'unknown')
  }

  /** Reads every page. `build` makes a fresh query in a stable order each time. */
  const readAll = async (build, limit = Infinity) => {
    const rows = []
    while (rows.length < limit) {
      const size = Math.min(PAGE, limit - rows.length)
      const page = await run(build().range(rows.length, rows.length + size - 1))
      rows.push(...page)
      if (page.length < size) break
    }
    return rows
  }

  const one = async (query, fields) => {
    const row = await run(query.maybeSingle())
    return row ? fromRow(row, fields) : null
  }
  const removed = async (query) => (await run(query.select('id'))).length

  return {
    async createUser({ displayName = null, isDemo = false }) {
      const row = await run(
        from('sc_users').insert({ display_name: displayName, is_demo: isDemo }).select().single(),
      )
      return fromRow(row, USER)
    },
    async getUser(id) {
      return one(from('sc_users').select('*').eq('id', id), USER)
    },
    async nameUser(id, displayName) {
      await run(from('sc_users').update({ display_name: displayName }).eq('id', id))
    },
    // One update inside the database. Reading the profile here first would let two saves undo each other.
    async mergeProfile(id, patch, defaults = {}) {
      const [row] = await run(call('sc_merge_profile', { p_user_id: id, p_patch: patch, p_defaults: defaults }))
      return row ? fromRow(row, USER) : null
    },
    async endSessions(id, iso) {
      await run(from('sc_users').update({ sessions_valid_from: iso }).eq('id', id))
    },
    async deleteUser(id) {
      return (await removed(from('sc_users').delete().eq('id', id))) > 0
    },
    async deleteDemoUsersBefore(iso) {
      return removed(from('sc_users').delete().eq('is_demo', true).lt('created_at', iso))
    },

    async upsertConnection({ userId, provider, providerUserId, tokens, meta = {} }) {
      const mine = () =>
        one(
          from('sc_connections')
            .update({ tokens, meta, status: 'active', link_id: randomUUID(), coarse_ids: [] })
            .eq('provider', provider)
            .eq('provider_user_id', providerUserId)
            .eq('user_id', userId)
            .select(),
          CONNECTION,
        )
      const updated = await mine()
      if (updated) return updated
      const { data, error } = await from('sc_connections')
        .insert({ user_id: userId, provider, provider_user_id: providerUserId, tokens, meta })
        .select()
        .single()
      if (!error) return fromRow(data, CONNECTION)
      if (error.code === '23505') {
        // Someone linked this brand account a moment ago: fine if it was this runner, refused if not.
        const raced = await mine()
        if (raced) return raced
        throw new StoreError('already_linked')
      }
      throw new StoreError(error.code === '23503' ? 'missing_user' : 'database', error.code || 'unknown')
    },
    async listConnections(userId, { includeUnlinked = false } = {}) {
      const rows = await readAll(() => {
        const query = from('sc_connections').select('*').eq('user_id', userId)
        return (includeUnlinked ? query : query.in('status', LINKED)).order('created_at').order('id')
      })
      return rows.map((row) => fromRow(row, CONNECTION))
    },
    async getConnection(userId, id) {
      return one(from('sc_connections').select('*').eq('user_id', userId).eq('id', id).in('status', LINKED), CONNECTION)
    },
    async findConnection(provider, providerUserId) {
      return one(
        from('sc_connections').select('*').eq('provider', provider).eq('provider_user_id', providerUserId),
        CONNECTION,
      )
    },
    async updateConnection(id, patch, { linkId } = {}) {
      const row = toRow(patch, ['tokens', 'meta', 'status', 'lastSyncAt', 'syncedTo', 'coarseIds'])
      const query = from('sc_connections').update(row).eq('id', id).in('status', LINKED)
      return one((linkId ? query.eq('link_id', linkId) : query).select(), CONNECTION)
    },
    async unlinkConnection(userId, id) {
      const row = {
        status: 'unlinked', tokens: null, meta: {}, link_id: randomUUID(), coarse_ids: [],
        sync_claimed_at: null, last_sync_at: null, synced_to: null,
      }
      const query = from('sc_connections').update(row).eq('user_id', userId).eq('id', id).in('status', LINKED)
      return (await run(query.select('id'))).length === 1
    },
    async deleteConnection(userId, id) {
      return (await removed(from('sc_connections').delete().eq('user_id', userId).eq('id', id))) > 0
    },
    async listActiveConnections({ limit = 100 } = {}) {
      const rows = await readAll(
        () =>
          from('sc_connections')
            .select('*')
            .eq('status', 'active')
            .order('sync_claimed_at', { ascending: true, nullsFirst: true })
            .order('id'),
        limit,
      )
      return rows.map((row) => fromRow(row, CONNECTION))
    },
    // One conditional update: Postgres locks the row, so only one caller can match it.
    async claimSync(connectionId, nowIso, minIntervalSec) {
      const cutoff = new Date(Date.parse(nowIso) - minIntervalSec * 1000).toISOString()
      const rows = await run(
        from('sc_connections')
          .update({ sync_claimed_at: nowIso })
          .eq('id', connectionId)
          .in('status', LINKED)
          .or(`sync_claimed_at.is.null,sync_claimed_at.lte."${cutoff}"`)
          .select('id'),
      )
      return rows.length === 1
    },

    async upsertRuns(userId, incoming) {
      const result = { added: 0, updated: 0 }
      const byProvider = groupBy(
        uniqueByKey(incoming, (item) => `${item.provider}:${item.providerRunId}`),
        (item) => item.provider,
      )
      for (const [provider, all] of byProvider) {
        for (const group of chunks(all, CHUNK)) {
          let waiting = group
          // Later passes only see runs that something else wrote between our read and our write.
          for (let pass = 0; waiting.length; pass += 1) {
            if (pass === MAX_PASSES) throw new StoreError('busy')
            const known = await run(
              from('sc_runs')
                .select('*')
                .eq('user_id', userId)
                .eq('provider', provider)
                .in('provider_run_id', waiting.map((item) => item.providerRunId)),
            )
            const existing = new Map(known.map((row) => [row.provider_run_id, { ...fromRow(row, RUN), rev: row.rev }]))
            const again = []
            // Race columns are never part of an import, so they stay as the runner set them.
            const fresh = waiting.filter((item) => !existing.has(item.providerRunId))
            const inserted = fresh.length
              ? await run(
                  from('sc_runs')
                    .upsert(
                      fresh.map((item) => ({
                        user_id: userId, provider, provider_run_id: item.providerRunId, ...toRow(importableRun(item), RUN_FIELDS),
                      })),
                      { onConflict: 'user_id,provider,provider_run_id', ignoreDuplicates: true },
                    )
                    .select('provider_run_id'),
                )
              : []
            result.added += inserted.length
            const done = new Set(inserted.map((row) => row.provider_run_id))
            again.push(...fresh.filter((item) => !done.has(item.providerRunId)))

            const changed = waiting.flatMap((item) => {
              const stored = existing.get(item.providerRunId)
              const fields = stored && mergeStoredRun(stored, item)
              return fields ? [{ item, stored, fields }] : []
            })
            await eachLimit(changed, 8, async ({ item, stored, fields }) => {
              // Only while the run is still the one we merged with. Otherwise merge again with what is there now.
              const row = { ...toRow(fields, RUN_FIELDS), rev: randomUUID() }
              const query = from('sc_runs').update(row).eq('id', stored.id).eq('rev', stored.rev)
              if ((await run(query.select('id'))).length) result.updated += 1
              else again.push(item)
            })
            waiting = again
          }
        }
      }
      return result
    },
    async listRuns(userId, { sinceIso, limit } = {}) {
      const rows = await readAll(() => {
        const query = from('sc_runs').select('*').eq('user_id', userId)
        return (sinceIso ? query.gte('start_at', sinceIso) : query).order('start_at', { ascending: false }).order('id')
      }, limit)
      return rows.map((row) => fromRow(row, RUN))
    },
    async getRun(userId, id) {
      return one(from('sc_runs').select('*').eq('user_id', userId).eq('id', id), RUN)
    },
    async updateRun(userId, id, patch) {
      const row = { ...toRow(patch, [...RUN_FIELDS, ...RACE_FIELDS]), rev: randomUUID() }
      return one(from('sc_runs').update(row).eq('user_id', userId).eq('id', id).select(), RUN)
    },
    async deleteRuns(userId, ids) {
      let count = 0
      for (const group of chunks(ids, CHUNK)) {
        count += await removed(from('sc_runs').delete().eq('user_id', userId).in('id', group))
      }
      return count
    },
    async deleteRunsByProvider(userId, provider) {
      return removed(from('sc_runs').delete().eq('user_id', userId).eq('provider', provider))
    },

    async addCheckIn({ userId, runId = null, at, pain, area = null, side = null, effort = null, note = null }) {
      const row = await run(
        from('sc_check_ins').insert({ user_id: userId, run_id: runId, at, pain, area, side, effort, note }).select().single(),
      )
      return fromRow(row, CHECK_IN)
    },
    async listCheckIns(userId, { sinceIso } = {}) {
      const rows = await readAll(() => {
        const query = from('sc_check_ins').select('*').eq('user_id', userId)
        return (sinceIso ? query.gte('at', sinceIso) : query).order('at', { ascending: false }).order('id')
      })
      return rows.map((row) => fromRow(row, CHECK_IN))
    },
    async deleteCheckIn(userId, id) {
      return (await removed(from('sc_check_ins').delete().eq('user_id', userId).eq('id', id))) > 0
    },

    // The first prediction of a day stays. Replacing it could swap a prediction made before
    // a race for one made after it.
    async savePrediction({ userId, distanceM, madeAt, lowSec, midSec, highSec, confidence = null, basis = null }) {
      const basisRunId = basis?.runId ?? null
      const save = from('sc_predictions')
        .upsert(
          {
            user_id: userId, distance_m: distanceM, day: new Date(madeAt).toISOString().slice(0, 10), made_at: madeAt,
            low_sec: lowSec, mid_sec: midSec, high_sec: highSec, confidence, basis, basis_run_id: basisRunId,
          },
          { onConflict: 'user_id,distance_m,day', ignoreDuplicates: true },
        )
        .select('id')
      try {
        return (await run(save)).length === 1
      } catch (error) {
        // The run it rests on was deleted a moment ago, so there is nothing to save. Not so if the runner is gone.
        if (error.code === 'missing_user' && basisRunId && (await this.getUser(userId))) return false
        throw error
      }
    },
    async listPredictions(userId) {
      const rows = await readAll(() =>
        from('sc_predictions').select('*').eq('user_id', userId).order('made_at', { ascending: false }).order('id'),
      )
      return rows.map((row) => fromRow(row, PREDICTION))
    },

    async addConsent({ userId, kind, granted, version, at }) {
      const row = await run(
        from('sc_consents').insert({ user_id: userId, kind, granted, version, at }).select().single(),
      )
      return fromRow(row, CONSENT)
    },
    async listConsents(userId) {
      const rows = await readAll(() => from('sc_consents').select('*').eq('user_id', userId).order('id'))
      return rows.map((row) => fromRow(row, CONSENT))
    },

    async upsertSleep(userId, provider, nights) {
      const rows = uniqueByKey(nights, (night) => night.date).map(({ date, minutes }) => ({ user_id: userId, provider, date, minutes }))
      if (!rows.length) return []
      const saved = await run(from('sc_sleep').upsert(rows, { onConflict: 'user_id,provider,date' }).select('id'))
      return saved.map((row) => row.id)
    },
    async listSleep(userId, { sinceIso } = {}) {
      const rows = await readAll(() => {
        const query = from('sc_sleep').select('*').eq('user_id', userId)
        return (sinceIso ? query.gte('date', sinceIso.slice(0, 10)) : query).order('date').order('provider')
      })
      return rows.map((row) => fromRow(row, NIGHT))
    },
    async deleteSleep(userId, ids) {
      let count = 0
      for (const group of chunks(ids, CHUNK)) {
        count += await removed(from('sc_sleep').delete().eq('user_id', userId).in('id', group))
      }
      return count
    },
    async deleteSleepByProvider(userId, provider) {
      return removed(from('sc_sleep').delete().eq('user_id', userId).eq('provider', provider))
    },

    async markVisit(userId, day) {
      await run(from('sc_visits').upsert({ user_id: userId, day }, { onConflict: 'user_id,day', ignoreDuplicates: true }))
    },
    async listVisits(userId) {
      return (await readAll(() => from('sc_visits').select('day').eq('user_id', userId).order('day'))).map((row) => row.day)
    },

    async addNotice({ userId = null, title, body, at }) {
      return toNotice(await run(from('sc_notices').insert({ user_id: userId, title, body, ...(at && { at }) }).select().single()))
    },
    async listNotices(userId) {
      const [rows, reads] = await Promise.all([
        readAll(() =>
          from('sc_notices').select('*').or(`user_id.is.null,user_id.eq.${userId}`).order('at', { ascending: false }).order('id'),
        ),
        readAll(() => from('sc_notice_reads').select('*').eq('user_id', userId).order('notice_id')),
      ])
      const readAt = new Map(reads.map((row) => [row.notice_id, row.at]))
      return rows.map((row) => toNotice(row, readAt.get(row.id)))
    },
    async markNoticeRead(userId, noticeId, iso) {
      const row = { user_id: userId, notice_id: noticeId, at: iso }
      await run(from('sc_notice_reads').upsert(row, { onConflict: 'notice_id,user_id', ignoreDuplicates: true }))
    },

    async getProviderClient(key) {
      return (await run(from('sc_provider_clients').select('value').eq('key', key).maybeSingle()))?.value ?? null
    },
    async saveProviderClient(key, value) {
      await run(from('sc_provider_clients').upsert({ key, value }, { onConflict: 'key' }))
    },

    async countHit(key, windowSec) {
      return run(call('sc_count_hit', { p_key: key, p_window_sec: windowSec }))
    },
    async setWait(key, untilIso) {
      await run(from('sc_limits').upsert({ key, hits: 0, resets_at: untilIso }, { onConflict: 'key' }))
    },
    async getWait(key) {
      const row = await run(from('sc_limits').select('resets_at').eq('key', key).maybeSingle())
      return row ? new Date(row.resets_at).toISOString() : null
    },
    async deleteLimitsBefore(iso) {
      return (await run(from('sc_limits').delete().lt('resets_at', iso).select('key'))).length
    },

    async accuracySummary() {
      const races = await readAll(() =>
        from('sc_runs').select('*, sc_users!inner(is_demo)').eq('is_race', true).eq('sc_users.is_demo', false).order('id'),
      )
      const racesByUser = groupBy(races.map((row) => fromRow(row, RUN)), (race) => race.userId)
      const runners = []
      for (const ids of chunks([...racesByUser.keys()], CHUNK)) {
        const rows = await readAll(() => from('sc_predictions').select('*').in('user_id', ids).order('id'))
        const predictions = groupBy(rows.map((row) => fromRow(row, PREDICTION)), (item) => item.userId)
        for (const id of ids) runners.push({ races: racesByUser.get(id), predictions: predictions.get(id) ?? [] })
      }
      return countAccuracy(runners)
    },
  }
}

/** A database that does not answer must not hold a request until the platform ends it. */
const fetchInTime = async (url, init) => {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(ANSWER_MS) })
  } catch (error) {
    // Under this name the client gives up. Any other error on a read makes it try three more times.
    throw error?.name === 'TimeoutError' ? Object.assign(new Error('No answer'), { name: 'AbortError' }) : error
  }
}

/** Live updates are not used. The client still looks for a WebSocket when it starts, which Node 20 does not have. */
class NoWebSocket {}

export const createServiceClient = (env) => {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('STORE=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.')
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchInTime },
    realtime: { transport: NoWebSocket },
  })
}
