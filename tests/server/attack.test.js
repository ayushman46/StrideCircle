// Found by attacking a local copy. Each test failed before its fix.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cleanRun } from '../../server/lib/run-shape.js'
import { parseGarminWebhook } from '../../server/providers/garmin.js'
import { createBrowser, createTestApp, signedIn } from './helpers/app.js'
import { makeRun } from './helpers/data.js'

const activity = (more = {}) => ({
  userId: 'garmin-user', activityId: 'act-1',
  summary: { activityType: 'RUNNING', startTimeInSeconds: 1_798_000_000, distanceInMeters: 5000, durationInSeconds: 1500 },
  ...more,
})

describe('what a brand sends cannot break a push or a sync', () => {
  it('reads the rest of a Garmin push when one account id is not text or a number', () => {
    const poison = { toString: 1 } // String() throws on this, and JSON can carry it
    const pushed = parseGarminWebhook({
      activities: [activity()],
      sleeps: [{ userId: poison, calendarDate: '2026-12-29', durationInSeconds: 25_200 },
        { userId: 'garmin-user', calendarDate: '2026-12-29', durationInSeconds: 25_200 }],
      deregistrations: [{ userId: poison }, { userId: ['a', 'b'] }, { userId: 'gone-user' }],
      userPermissionsChange: [{ userId: poison, permissions: [] }],
    })
    assert.equal(pushed.runs.length, 1)
    assert.deepEqual(pushed.sleep.map((night) => night.providerUserId), ['garmin-user'])
    assert.deepEqual(pushed.disconnected, ['gone-user'])
  })

  it('leaves out Garmin account ids too long to be real', () => {
    const long = 'u'.repeat(5000)
    const pushed = parseGarminWebhook({ activities: [activity({ userId: long })], deregistrations: [{ userId: long }] })
    assert.deepEqual([pushed.runs.length, pushed.disconnected.length], [0, 0])
  })

  it('drops a run whose id at the brand is too long for the database to index', () => {
    assert.equal(cleanRun({ ...makeRun(), providerRunId: 'x'.repeat(100_000) }, 'garmin'), null)
    assert.equal(cleanRun({ ...makeRun(), providerRunId: 'x'.repeat(200) }, 'garmin')?.providerRunId.length, 200)
  })

  it('refuses to link a watch account whose id is too long, and stores nothing', async () => {
    const app = createTestApp()
    app.brands.coros.state.account = 'a'.repeat(5000)
    const response = await createBrowser(app).link('coros')
    assert.equal(response.location, '/connect?error=temporary')
    assert.equal(await app.store.findConnection('coros', 'a'.repeat(5000)), null)
  })
})

describe('linking from the sample runner', () => {
  it('deletes the sample runner and what was typed into it once the visitor has a real account', async () => {
    const app = createTestApp()
    const browser = createBrowser(app)
    await browser.post('/demo', {})
    const sampleId = (await browser.me()).user.id
    await browser.post('/checkins', { pain: 2, area: 'knee', note: 'typed into the sample' })
    app.brands.polar.state.account = 'real-account'
    await browser.link('polar')
    const me = await browser.me()
    assert.equal(me.user.isDemo, false)
    assert.equal(await app.store.getUser(sampleId), null)
    assert.deepEqual(await app.store.listCheckIns(sampleId), [])
  })

  it('keeps the sample runner when linking is refused', async () => {
    const app = createTestApp()
    await signedIn(app, { account: 'taken' })
    const browser = createBrowser(app)
    await browser.post('/demo', {})
    const sampleId = (await browser.me()).user.id
    app.brands.coros.state.fail = { finishAuth: new Error('down') }
    assert.equal((await browser.link('coros')).location, '/connect?error=temporary')
    assert.notEqual(await app.store.getUser(sampleId), null)
  })
})
