import { mergeRuns } from '../../shared/engine/index.js'
import { medicalStop } from '../../shared/engine/pain.js'
import { cursorOf, newestFirst } from '../../shared/runs-page.js'
import { DAY_MS, isoMinusDays } from './time.js'
import { CHEST, emptyProfile } from './validate.js'

const SAME_START_MS = 180_000 // the window mergeRuns uses
// Twice that window: far enough to hold every copy of a run, whichever copy we started from.
const COPY_MS = 2 * SAME_START_MS

// What the engine looks back over. docs/ARCHITECTURE.md, "What a page reads", gives the reason for each.
/** A run is compared with the 120 days before it, and the latest run can itself be four weeks old. */
export const HISTORY_DAYS = 150
const COMPARED_DAYS = 123 // 122 in the engine, and a day so that no copy of a run is cut off at the edge
const BACK_DAYS = 21 // a return from a break counts for three weeks
const RUNS_BEFORE = 30 // the 12 starts and 10 distances a break is judged by, in up to three brands' copies
const ANSWER_DAYS = 22 // for 21 days after an answer to pain the engine asks for care, and a day to spare
const NAMED_DAYS = 35 // the engine names the runs before a pain that was last reported within 5 weeks
const SPELL_GAP_MS = 21 * DAY_MS // pain in one area belongs to one spell while reports are no further apart
const BEFORE_PAIN_DAYS = 38 // the week before a spell began, the 30 days each of those runs is compared with, and a day to spare

const iso = (ms) => new Date(ms).toISOString()
const unique = (rows) => [...new Map(rows.map((row) => [row.id, row])).values()]

/** Which kept run each dropped duplicate went into: droppedId -> keptId. mergeRuns itself does not say. */
const findKept = (stored, runs) => {
  const keptIds = new Set(runs.map((run) => run.id))
  const kept = new Map()
  for (const run of stored) {
    if (keptIds.has(run.id)) continue
    const apart = (other) => Math.abs(Date.parse(other.startAt) - Date.parse(run.startAt))
    const near = runs
      .filter((other) => other.provider !== run.provider && apart(other) <= SAME_START_MS)
      .sort((a, b) => apart(a) - apart(b))
    // With three copies the kept one can differ a little more from this one, so the nearest is the fallback.
    const match = near.find((other) => mergeRuns([other, run]).length === 1) ?? near[0]
    if (match) kept.set(run.id, match.id)
  }
  return kept
}

/**
 * Runs from two brands that are the same run are merged, and check-ins on the dropped copy point to the kept one.
 * `keptId` gives the run that stands for any stored run id.
 */
const together = (user, storedRuns, checkIns) => {
  const stored = unique(storedRuns).sort(newestFirst)
  const runs = mergeRuns(stored)
  const kept = findKept(stored, runs)
  const keptId = (id) => kept.get(id) ?? id
  return {
    stored,
    runs,
    keptId,
    checkIns: checkIns.map((item) => ({ ...item, runId: keptId(item.runId) })),
    profile: { ...emptyProfile(), ...user.profile },
  }
}

/**
 * When the pain a runner reports now first began, in milliseconds, or null without recent pain. The engine names
 * the runs from the week before that day, so they have to be loaded however long ago it was. Same rule as
 * `findRunsBefore` in shared/engine/pain.js, and a test holds the two together.
 */
const painBegan = (checkIns, nowMs) => {
  const painful = checkIns
    .map((item) => ({ ms: Date.parse(item.at), area: item.area ?? null, pain: item.pain }))
    .filter((item) => item.ms <= nowMs && item.pain >= 1)
    .sort((a, b) => a.ms - b.ms)
  const areas = new Set(painful.filter((item) => item.ms >= nowMs - NAMED_DAYS * DAY_MS).map((item) => item.area))
  let began = null
  for (const area of areas) {
    const same = painful.filter((item) => item.area === area)
    let first = same.length - 1
    while (first > 0 && same[first].ms - same[first - 1].ms <= SPELL_GAP_MS) first -= 1
    began = Math.min(began ?? Infinity, same[first].ms)
  }
  return began
}

/**
 * Whether a check-in without pain, more than three weeks old, already answered every pain from before these check-ins.
 * Not one about an older run, which the engine leaves out: that one is dated at the start of its run. And not one of the
 * first three weeks: a pain reported after it can make a pattern with the pains before it, and those are not read yet.
 */
const isAnswered = (checkIns, runs, sinceIso, nowMs) => {
  const starts = new Map(runs.map((run) => [run.id, Date.parse(run.startAt)]))
  return checkIns.some((item) => {
    const [at, startMs] = [Date.parse(item.at), starts.get(item.runId)]
    if (item.pain !== 0 || item.area === CHEST || at < Date.parse(sinceIso) + ANSWER_DAYS * DAY_MS || at > nowMs - ANSWER_DAYS * DAY_MS) return false
    return item.runId == null || (startMs !== undefined && Math.abs(at - startMs) > SAME_START_MS)
  })
}

/** Reads further back for as long as a spell of pain reaches the oldest check-ins read so far. */
const withWholeSpell = async (store, userId, recent, { sinceIso, nowMs }) => {
  let checkIns = recent
  let from = sinceIso
  for (;;) {
    const began = painBegan(checkIns, nowMs)
    if (began === null || began - Date.parse(from) > SPELL_GAP_MS) return { checkIns, began }
    const earlier = isoMinusDays(from, HISTORY_DAYS)
    checkIns = [...checkIns, ...(await store.listCheckIns(userId, { sinceIso: earlier, beforeIso: from }))]
    from = earlier
  }
}

/**
 * The stop for a runner who said yes to chest pain, trouble breathing or feeling faint, and has not said since that
 * a doctor cleared them. Null for everybody else. One small read, for the pages that give no answer of their own.
 */
export const loadStop = async (store, user) => {
  const stop = medicalStop({ checkIns: await store.listCheckIns(user.id, { area: CHEST }) })
  return stop && { headline: stop.headline, detail: stop.detail, count: stop.count, checkInIds: stop.checkInIds, latestAt: stop.latestAt }
}

/**
 * While a runner is stopped, no run is explained: a slow run may have a reason nobody here can see. The run's own
 * numbers stay on the page. In the shape of every answer, so the pages need no rule of their own.
 */
export const stoppedExplanation = (stop) => ({
  status: 'stop', headline: stop.headline, detail: stop.detail, confidence: 'low', numbers: [], caveat: null, reasons: [],
})

/**
 * What the answers about today need: the last 150 days, not a runner's whole history. Before that it reads only
 * what a rule asks for: the last runs before a break, the runs around the day a lasting pain began, and any chest
 * check-in, which stops all running advice until the runner says a doctor cleared them, however long ago it was.
 * Sore pain, and pain that stopped a run, also last until a check-in without pain. Without one in these months all older check-ins are read.
 */
export const loadRunner = async (store, user, nowIso) => {
  const nowMs = Date.parse(nowIso)
  const sinceIso = isoMinusDays(nowIso, HISTORY_DAYS)
  const [recent, recentCheckIns] = await Promise.all([
    store.listRuns(user.id, { sinceIso }),
    store.listCheckIns(user.id, { sinceIso }),
  ])
  const backFrom = isoMinusDays(nowIso, BACK_DAYS)
  const missing = RUNS_BEFORE - recent.filter((run) => run.startAt < backFrom).length
  const answered = isAnswered(recentCheckIns, recent, sinceIso, nowMs)
  const [older, { checkIns, began }, held] = await Promise.all([
    missing > 0 ? store.listRuns(user.id, { beforeIso: sinceIso, limit: missing }) : [],
    withWholeSpell(store, user.id, recentCheckIns, { sinceIso, nowMs }),
    store.listCheckIns(user.id, answered ? { beforeIso: sinceIso, area: CHEST } : { beforeIso: sinceIso }),
  ])
  // Everything from here on is loaded. Fewer old runs than asked for means there are no more.
  const readFrom = missing <= 0 ? sinceIso : older.length < missing ? null : older.at(-1).startAt
  const wantFrom = began === null ? null : iso(began - BEFORE_PAIN_DAYS * DAY_MS)
  const around =
    readFrom !== null && wantFrom !== null && wantFrom < readFrom
      ? await store.listRuns(user.id, { sinceIso: wantFrom, beforeIso: iso(Math.min(Date.parse(readFrom) + 1, began + COPY_MS)) })
      : []
  return together(user, [...recent, ...older, ...around], unique([...checkIns, ...held]))
}

/**
 * One run with what it is compared with: the four months before it, and the check-ins made on it. Null when the
 * runner has no such run. The id of a merged duplicate gives the run that was kept.
 */
export const loadRun = async (store, user, id) => {
  const wanted = await store.getRun(user.id, id)
  if (!wanted) return null
  const at = Date.parse(wanted.startAt)
  const stored = await store.listRuns(user.id, { sinceIso: iso(at - COMPARED_DAYS * DAY_MS), beforeIso: iso(at + COPY_MS + 1) })
  const copies = stored.filter((run) => Math.abs(Date.parse(run.startAt) - at) <= COPY_MS).map((run) => run.id)
  const runner = together(user, stored, await store.listCheckIns(user.id, { runIds: copies }))
  const run = runner.runs.find((item) => item.id === runner.keptId(wanted.id))
  return run ? { ...runner, run } : null
}

/** Whether the window `loadRunner` reads holds everything this run is compared with. */
export const isInWindow = (run, nowIso) => run.startAt >= isoMinusDays(nowIso, HISTORY_DAYS - COMPARED_DAYS)

/**
 * Each run after merging, with the ids of the copies that went into it and the copy that stands last in the list,
 * its own row when it has none. Ordered by that last copy. `stored` is newest first.
 */
const withCopies = (stored) => {
  const runs = mergeRuns(stored)
  const kept = findKept(stored, runs)
  const found = new Map(runs.map((run) => [run.id, { run, copyIds: [], last: run }]))
  for (const row of stored) {
    const entry = found.get(kept.get(row.id) ?? row.id)
    if (!entry) continue
    if (row.id !== entry.run.id) entry.copyIds.push(row.id)
    if (newestFirst(entry.last, row) < 0) entry.last = row
  }
  return [...found.values()].sort((a, b) => newestFirst(a.last, b.last))
}

/**
 * One page of the Runs list, `{ runs, next }`: the newest `limit` runs after merging the copies of two brands, or
 * with `after`, the mark the page before ended at, the `limit` that stand behind it. `next` is the cursor for the
 * page after this one, null when the list has ended.
 *
 * The stores are asked what they were always asked, newest first from a time on, so they need no rule of their own
 * and cannot differ. A copy of a run on the page before can have started up to six minutes either side of the mark,
 * so reading starts that much above it.
 *
 * A run with copies is placed by the copy that stands last, and the mark is such a copy. So a run is sent on the
 * page where its last copy stands, whichever copy is the one kept, and when a second watch's copy arrives between
 * two pages the run is sent again if that copy stands behind the mark, never dropped. It carries `copyIds`, the ids
 * of its other copies, and by those the website knows a run it already shows (`listOf` in src/lib/runs.js).
 */
export const loadLatestRuns = async (store, user, limit, after = null) => {
  const beforeIso = after ? iso(Date.parse(after.startAt) + COPY_MS + 1) : undefined
  for (let wanted = limit + 10; ; wanted += limit) {
    const newest = await store.listRuns(user.id, { beforeIso, limit: wanted })
    const edge = newest.length < wanted ? null : newest.at(-1)
    // The oldest one read may have a copy from another brand that started a little before it.
    const copies = edge
      ? await store.listRuns(user.id, { sinceIso: iso(Date.parse(edge.startAt) - COPY_MS), beforeIso: iso(Date.parse(edge.startAt) + 1) })
      : []
    const found = withCopies(unique([...newest, ...copies]).sort(newestFirst))
    const behind = after ? found.filter(({ last }) => newestFirst(after, last) < 0) : found
    if (edge && behind.filter(({ last }) => last.startAt >= edge.startAt).length < limit) continue
    const page = behind.slice(0, limit)
    // With `edge`, the store had as many runs as were asked for, and may have more.
    const more = page.length > 0 && (edge !== null || behind.length > limit)
    return {
      runs: page.map(({ run, copyIds }) => (copyIds.length ? { ...run, copyIds } : run)).sort(newestFirst),
      next: more ? cursorOf(page.at(-1).last) : null,
    }
  }
}

/** Every run, in outline: what the records need and nothing else. */
export const loadOutline = async (store, user) => mergeRuns(await store.listRuns(user.id, { outline: true }))

/** Every race the runner marked, whichever brand's copy carries the mark. */
export const loadRaces = async (store, user) => mergeRuns(await store.listRaceRuns(user.id)).filter((run) => run.isRace)
