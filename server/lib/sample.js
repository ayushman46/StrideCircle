import { AREAS, CHEST, isUtcOffset, isUuid } from './validate.js'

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
  const opening = new Map() // what the cookie says -> the runner being opened for it
  const last = new Map() // runner id -> the opening that began last, so they go one after another
  const entries = (value) => (Array.isArray(value) ? value : []).filter((item) => Array.isArray(item) && Number.isFinite(item[0]))
  const isSame = (at, runId) => (item) => item[0] === at && (item[1] || null) === (runId ?? null)

  /**
   * Makes this instance agree with the cookie about the visitor's check-ins (`sampleCookieWith` in session.js): those it
   * carries are added where they are missing, and those it says were removed are deleted. A cookie that says
   * nothing changes nothing, so a request sent before a check-in was saved cannot take it away again.
   */
  const withCheckIns = async (user, { stop, said, gone }) => {
    const [chest, others, removed] = [entries(stop), entries(said), entries(gone)]
    const carried = [
      ...chest.map(([at, runId, pain, effort, clearedAt]) => ({ at, runId, pain, effort, clearedAt, area: CHEST, side: null })),
      ...others.map(([at, runId, pain, effort, area, side]) => ({ at, runId, pain, effort, area: AREAS.includes(area) ? area : null, side: side || null })),
    ].sort((a, b) => a.at - b.at) // the newest is added last, because the store knows a repeat by that one
    if (!carried.length && !removed.length) return user
    const held = await store.listCheckIns(user.id)
    for (const { at, runId, pain, effort, clearedAt, area, side } of carried) {
      const onRun = isUuid(runId) && (await store.getRun(user.id, runId)) ? runId : null
      const known = held.find((item) => Date.parse(item.at) === at && item.runId === onRun)
      // Said on another instance that a doctor cleared them: this copy is cleared with the same time.
      const clear = (item) => (clearedAt && !item.clearedAt ? store.clearCheckIn(user.id, item.id, new Date(clearedAt).toISOString()) : null)
      if (known) {
        await clear(known)
        continue
      }
      // The same answers get the same id on every instance, so this one can be removed wherever the request lands.
      await clear(await store.restoreCheckIn({
        userId: user.id, runId: onRun, at: new Date(at).toISOString(), pain, area, side, effort: effort || null,
      }))
    }
    for (const item of held) if (removed.some(isSame(Date.parse(item.at), item.runId))) await store.deleteCheckIn(user.id, item.id)
    return user
  }
  const open = async (session) => {
    const { uid, iat, tz } = session
    const createdAt = new Date(iat).toISOString()
    const user = (await store.getUser(uid)) ?? (await storeSample(store, buildSample(buildDemoRunner, createdAt, tz), { id: uid, createdAt }))
    return withCheckIns(user, session)
  }
  return (session) => {
    if (!session.sample) return null
    // Pages ask for several things at once. They all wait for one build, so none sees half a runner. Requests whose
    // cookies differ, one from before a check-in and one from after it, are opened one after the other.
    const key = JSON.stringify([session.uid, session.stop ?? 0, session.said ?? 0, session.gone ?? 0])
    if (!opening.has(key)) {
      const before = last.get(session.uid) ?? Promise.resolve()
      const mine = before.catch(() => {}).then(() => open(session)).finally(() => {
        opening.delete(key)
        if (last.get(session.uid) === mine) last.delete(session.uid)
      })
      opening.set(key, mine)
      last.set(session.uid, mine)
    }
    return opening.get(key)
  }
}
