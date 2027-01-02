import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { eachLimit } from '../lib/time.js'
import { StoreError } from './errors.js'
import { LINE_FIELDS } from './memory.js'
import { importableRun, mergeStoredRun, uniqueByKey, OUTLINE_FIELDS, RACE_FIELDS, RUN_FIELDS } from './run-merge.js'

const PAGE = 1000 // PostgREST returns at most 1000 rows unless asked for more pages.
const CHUNK = 100
const MAX_PASSES = 6 // each extra pass means that somebody else saved the same run in between
const ANSWER_MS = 8000
const MAX_INTEGER = 2_147_483_647

const COLUMN = {
  userId: 'user_id', displayName: 'display_name', sessionsValidFrom: 'sessions_valid_from', isDemo: 'is_demo', createdAt: 'created_at',
  providerUserId: 'provider_user_id', syncClaimedAt: 'sync_claimed_at', lastSyncAt: 'last_sync_at', syncedTo: 'synced_to',
  syncFreeAt: 'sync_free_at', syncFailures: 'sync_failures', syncRetryAt: 'sync_retry_at', caughtUpAt: 'caught_up_at',
  providerRunId: 'provider_run_id', startAt: 'start_at', utcOffsetMin: 'utc_offset_min', distanceM: 'distance_m',
  elapsedSec: 'elapsed_sec', timerSec: 'timer_sec', pausedSec: 'paused_sec', pauseCount: 'pause_count',
  elevationGainM: 'elevation_gain_m', avgHr: 'avg_hr', maxHr: 'max_hr', startLat: 'start_lat', startLon: 'start_lon',
  sleepMin: 'sleep_min', isRace: 'is_race', raceDistanceM: 'race_distance_m', officialTimeSec: 'official_time_sec',
  linkId: 'link_id', coarseIds: 'coarse_ids', runId: 'run_id', clearedAt: 'cleared_at', madeAt: 'made_at', lowSec: 'low_sec', midSec: 'mid_sec', highSec: 'high_sec',
}
const column = (field) => COLUMN[field] ?? field
const toRow = (source, fields) =>
  Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [column(field), source[field]]))

const TIME_FIELDS = new Set([
  'createdAt', 'sessionsValidFrom', 'syncClaimedAt', 'syncFreeAt', 'syncRetryAt', 'lastSyncAt', 'syncedTo', 'caughtUpAt', 'startAt',
  'madeAt', 'at', 'clearedAt',
])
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
  'syncClaimedAt', 'syncFreeAt', 'syncFailures', 'syncRetryAt', 'lastSyncAt', 'syncedTo', 'caughtUpAt', 'createdAt',
]
const NOT_SYNCED = { sync_claimed_at: null, sync_free_at: null, sync_failures: 0, sync_retry_at: null, caught_up_at: null }
const LINKED = ['active', 'reconnect']
const RUN = ['id', 'userId', 'provider', 'providerRunId', ...RUN_FIELDS, ...RACE_FIELDS]
const OUTLINE = ['id', 'userId', 'provider', 'providerRunId', ...OUTLINE_FIELDS]
// The same run with `fast_splits` in the place of `splits`, which is most of what a stored run weighs.
const OUTLINE_COLUMNS = OUTLINE.map((field) => (field === 'splits' ? 'splits:fast_splits' : column(field))).join(',')
const LINE_COLUMNS = LINE_FIELDS.map(column).join(',')
const CHECK_IN = ['id', 'userId', 'runId', 'at', 'pain', 'area', 'side', 'effort', 'note', 'clearedAt']
const NIGHT = ['id', 'provider', 'date', 'minutes']
const PREDICTION = ['id', 'userId', 'distanceM', 'madeAt', 'lowSec', 'midSec', 'highSec', 'confidence', 'basis']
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

  /** Reads every page, from row `offset` on. `build` makes a fresh query in a stable order each time. */
  const readAll = async (build, limit = Infinity, offset = 0) => {
    const rows = []
    while (rows.length < limit) {
      const size = Math.min(PAGE, limit - rows.length)
      const page = await run(build().range(offset + rows.length, offset + rows.length + size - 1))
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
            // A link made again starts with a clean slate, so its first sync is not held up by one that failed before.
            .update({ tokens, meta, status: 'active', link_id: randomUUID(), coarse_ids: [], ...NOT_SYNCED })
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
        // Two links made in the same instant keep one order, here and in the memory store.
        return (includeUnlinked ? query : query.in('status', LINKED)).order('created_at').order('provider').order('provider_user_id')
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
      const row = toRow(patch, [
        'tokens', 'meta', 'status', 'lastSyncAt', 'syncedTo', 'coarseIds', 'syncFreeAt', 'syncFailures', 'syncRetryAt', 'caughtUpAt',
      ])
      // An update that changes nothing is not run by the API at all and gives no row back. Read the link then.
      const table = from('sc_connections')
      const query = (Object.keys(row).length ? table.update(row) : table.select('*')).eq('id', id).in('status', LINKED)
      const mine = linkId ? query.eq('link_id', linkId) : query
      return one(Object.keys(row).length ? mine.select() : mine, CONNECTION)
    },
    async unlinkConnection(userId, id) {
      const row = {
        status: 'unlinked', tokens: null, meta: {}, link_id: randomUUID(), coarse_ids: [], ...NOT_SYNCED,
        last_sync_at: null, synced_to: null,
      }
      const query = from('sc_connections').update(row).eq('user_id', userId).eq('id', id).in('status', LINKED)
      return (await run(query.select('id'))).length === 1
    },
    async deleteConnection(userId, id) {
      return (await removed(from('sc_connections').delete().eq('user_id', userId).eq('id', id))) > 0
    },
    /** The nightly line: whoever was brought up to date longest ago comes first. `dueAt` leaves out links that failed and are still waiting. */
    async listActiveConnections({ limit = 100, dueAt = null, offset = 0 } = {}) {
      const rows = await readAll(() => {
        const query = from('sc_connections').select(LINE_COLUMNS).eq('status', 'active')
        return (dueAt ? query.or(`sync_retry_at.is.null,sync_retry_at.lte."${dueAt}"`) : query)
          .order('caught_up_at', { ascending: true, nullsFirst: true })
          .order('id')
      }, limit, offset)
      return rows.map((row) => fromRow(row, LINE_FIELDS))
    },
    // One conditional update: Postgres locks the row, so only one caller can match it.
    async claimSync(connectionId, nowIso, minIntervalSec) {
      const at = new Date(nowIso).toISOString()
      const freeAt = new Date(Date.parse(at) + minIntervalSec * 1000).toISOString()
      const rows = await run(
        from('sc_connections')
          .update({ sync_claimed_at: at, sync_free_at: freeAt })
          .eq('id', connectionId)
          .in('status', LINKED)
          .or(`sync_free_at.is.null,sync_free_at.lte."${at}"`)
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
    /** Newest first. `sinceIso` is the earliest start that counts, `beforeIso` the first that no longer does. */
    async listRuns(userId, { sinceIso, beforeIso, limit, outline = false } = {}) {
      const rows = await readAll(() => {
        let query = from('sc_runs').select(outline ? OUTLINE_COLUMNS : '*').eq('user_id', userId)
        if (sinceIso) query = query.gte('start_at', sinceIso)
        if (beforeIso) query = query.lt('start_at', beforeIso)
        return query.order('start_at', { ascending: false }).order('id')
      }, limit)
      return rows.map((row) => fromRow(row, outline ? OUTLINE : RUN))
    },
    /** Every race, with any other run that began within 6 minutes of it: a second brand's copy of the same run. */
    async listRaceRuns(userId) {
      const rows = await readAll(() => call('sc_race_runs', { p_user_id: userId }).order('start_at', { ascending: false }).order('id'))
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

    /**
     * The same answers again within a minute give the check-in that is already there, when it is the newest and not
     * cleared: a double tap, or a request sent twice. Fails with `full` when the runner already holds `max`. One function in the database does all three.
     */
    async addCheckIn({ userId, runId = null, at, pain, area = null, side = null, effort = null, note = null }, { max = MAX_INTEGER } = {}) {
      const [row] = await run(
        call('sc_add_check_in', {
          p_user_id: userId, p_run_id: runId, p_at: at, p_pain: pain, p_area: area, p_side: side, p_effort: effort, p_note: note,
          p_max: Math.min(max, MAX_INTEGER),
        }),
      )
      if (!row) throw new StoreError('full')
      return fromRow(row, CHECK_IN)
    },
    /** Marks a check-in as cleared by a doctor. The first time counts: once set, it stays. Null when there is none. */
    async clearCheckIn(userId, id, atIso) {
      const held = await one(from('sc_check_ins').select('*').eq('user_id', userId).eq('id', id), CHECK_IN)
      if (!held || held.clearedAt) return held
      return one(from('sc_check_ins').update({ cleared_at: atIso }).eq('user_id', userId).eq('id', id).select(), CHECK_IN)
    },
    /** Newest first. `runIds` gives the check-ins on those runs, whenever they were made. */
    async listCheckIns(userId, { sinceIso, beforeIso, runIds, area } = {}) {
      const read = (ids) =>
        readAll(() => {
          let query = from('sc_check_ins').select('*').eq('user_id', userId)
          if (sinceIso) query = query.gte('at', sinceIso)
          if (beforeIso) query = query.lt('at', beforeIso)
          if (ids) query = query.in('run_id', ids)
          if (area) query = query.eq('area', area)
          return query.order('at', { ascending: false }).order('id')
        })
      const pages = runIds ? await Promise.all(chunks(runIds, CHUNK).map(read)) : [await read()]
      const rows = pages.flat().map((row) => fromRow(row, CHECK_IN))
      return pages.length > 1 ? rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? -1 : 1)) : rows
    },
    async deleteCheckIn(userId, id) {
      return (await removed(from('sc_check_ins').delete().eq('user_id', userId).eq('id', id))) > 0
    },

    // A range is saved when it differs from the one saved last for that distance. Nothing is ever replaced: a race
    // is checked against the last range from before it. `slack` lets a range nobody saw move a little without a new row.
    async savePrediction({ userId, distanceM, madeAt, lowSec, midSec, highSec, confidence = null, basis = null }, { slack = 0 } = {}) {
      const save = call('sc_save_prediction', {
        p_user_id: userId, p_distance_m: distanceM, p_made_at: madeAt, p_low_sec: lowSec, p_mid_sec: midSec, p_high_sec: highSec,
        p_confidence: confidence, p_basis: basis, p_slack: slack,
      })
      try {
        return (await run(save)) === true
      } catch (error) {
        // The run it rests on was deleted a moment ago, so there is nothing to save. Not so if the runner is gone.
        if (error.code === 'missing_user' && basis?.runId && (await this.getUser(userId))) return false
        throw error
      }
    },
    async listPredictions(userId) {
      const rows = await readAll(() =>
        from('sc_predictions').select('*').eq('user_id', userId).order('made_at', { ascending: false }).order('id'),
      )
      return rows.map((row) => fromRow(row, PREDICTION))
    },
    /** For each of `races` ({ startAt, distanceM }), the last range saved before it started. */
    async listRangesBefore(userId, races) {
      const found = new Map()
      for (const group of chunks(races, CHUNK)) {
        const rows = await run(call('sc_ranges_before', { p_user_id: userId, p_races: group }))
        for (const row of rows) found.set(row.id, fromRow(row, PREDICTION))
      }
      return [...found.values()].sort((a, b) => (a.madeAt < b.madeAt ? 1 : a.madeAt > b.madeAt ? -1 : a.id < b.id ? -1 : 1))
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

    async countHit(key, windowSec, by = 1) {
      return run(call('sc_count_hit', { p_key: key, p_window_sec: windowSec, p_by: by }))
    },
    /** How many were counted under these keys, in windows that are still open. Looking does not start a window. */
    async getHits(keys, nowIso) {
      const rows = await run(from('sc_limits').select('hits,resets_at').in('key', keys))
      return rows.filter((row) => Date.parse(row.resets_at) > Date.parse(nowIso)).reduce((sum, row) => sum + row.hits, 0)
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

    // One function in the database, which looks up the last range before each race. Reading every range of every
    // runner here did not finish once a hundred runners had two years of them.
    async accuracySummary() {
      const [row] = await run(call('sc_accuracy', {}))
      return { races: Number(row.races), inside: Number(row.inside), runners: Number(row.runners) }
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
