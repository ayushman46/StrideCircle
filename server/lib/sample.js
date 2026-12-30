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
 * The signed session says who it was and when it began, and that gives the same runner with the same ids.
 */
export const createSampleOpener = ({ store, buildDemoRunner }) => {
  const opening = new Map()
  const open = async ({ uid, iat }) => {
    const known = await store.getUser(uid)
    if (known) return known
    const createdAt = new Date(iat).toISOString()
    return storeSample(store, buildDemoRunner(createdAt), { id: uid, createdAt })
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
