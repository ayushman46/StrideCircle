import { isUtcOffset } from './validate.js'

/**
 * The sample runner for a visitor `offsetMin` minutes east of UTC: built around the visitor's day, not the
 * server's. Just after midnight in India it is still yesterday in UTC, and the plan would start a day early.
 * The runner is built as if UTC were the visitor's clock, then every time is moved back to where it really is.
 */
export const buildSample = (buildDemoRunner, nowIso, offsetMin = 0) => {
  if (!isUtcOffset(offsetMin) || offsetMin === 0) return buildDemoRunner(nowIso)
  const shiftMs = offsetMin * 60_000
  const moved = (iso) => new Date(Date.parse(iso) - shiftMs).toISOString()
  const demo = buildDemoRunner(new Date(Date.parse(nowIso) + shiftMs).toISOString())
  return {
    ...demo,
    profile: { ...demo.profile, utcOffsetMin: offsetMin },
    runs: demo.runs.map((run) => ({ ...run, startAt: moved(run.startAt), utcOffsetMin: offsetMin })),
    checkIns: demo.checkIns.map((item) => ({ ...item, at: moved(item.at) })),
    predictions: demo.predictions.map((item) => ({ ...item, madeAt: moved(item.madeAt ?? item.at) })),
  }
}

/** Stores an invented runner. `id` and `createdAt` are given only when one is built again (STORE=sample). */
export const storeSample = async (store, demo, { id, createdAt } = {}) => {
  const created = await store.createUser({ id, createdAt, displayName: demo.displayName, isDemo: true })
  try {
    await store.mergeProfile(created.id, demo.profile)
    await store.upsertRuns(created.id, demo.runs.map((run) => ({ ...run, provider: 'demo' })))
    await store.upsertSleep(created.id, 'demo', demo.sleep)

    const byBrandId = new Map((await store.listRuns(created.id)).map((run) => [run.providerRunId, run.id]))
    // Imports never set race fields, so the sample's races are marked the way a runner would.
    for (const { providerRunId, isRace, raceDistanceM = null, officialTimeSec = null } of demo.runs) {
      if (isRace) await store.updateRun(created.id, byBrandId.get(providerRunId), { isRace, raceDistanceM, officialTimeSec })
    }
    for (const { providerRunId, ...checkIn } of demo.checkIns) {
      await store.addCheckIn({ ...checkIn, userId: created.id, runId: byBrandId.get(providerRunId) ?? null })
    }
    for (const prediction of demo.predictions) {
      await store.savePrediction({ ...prediction, madeAt: prediction.madeAt ?? prediction.at, userId: created.id })
    }
  } catch (error) {
    await store.deleteUser(created.id)
    throw error
  }
  return store.getUser(created.id)
}

/**
 * For STORE=sample. A visitor's next request can reach a server instance that has never seen their runner.
 * The signed session says who it was, when it began and in which time zone, and that gives the same runner with
 * the same ids.
 */
export const createSampleOpener = ({ store, buildDemoRunner }) => {
  const opening = new Map()
  const open = async ({ uid, iat, tz }) => {
    const known = await store.getUser(uid)
    if (known) return known
    const createdAt = new Date(iat).toISOString()
    return storeSample(store, buildSample(buildDemoRunner, createdAt, tz), { id: uid, createdAt })
  }
  return (session) => {
    if (!session.sample) return null
    // Pages ask for several things at once. They all wait for one build, so none sees half a runner.
    if (!opening.has(session.uid)) {
      opening.set(session.uid, open(session).finally(() => opening.delete(session.uid)))
    }
    return opening.get(session.uid)
  }
}
