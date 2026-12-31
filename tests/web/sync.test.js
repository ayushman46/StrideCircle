import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { clockTime, linkStatus, MORE_TO_COME, moreToCome, nextCheckIn, runsToCome, sayResult, sayWait } from '../../src/lib/sync.js'

const NOW = Date.parse('2026-12-31T12:00:00.000Z')
const LIMIT = 'Some runs are still to come. This brand lets us fetch only so many a day, so the rest arrive over the next few nights.'

describe('what a sync came to', () => {
  it('counts the new runs and leaves out "Up to date."', () => {
    assert.equal(sayResult({ provider: 'coros', status: 'ok', added: 1, message: 'Up to date.' }), 'COROS: 1 new run.')
    assert.equal(sayResult({ provider: 'polar', status: 'ok', added: 3, message: 'Up to date.' }), 'Polar: 3 new runs.')
    assert.equal(sayResult({ provider: 'coros', status: 'ok', added: 0 }), 'COROS: no new runs.')
  })

  it('passes on the server’s message as given when more runs are to come', () => {
    assert.equal(
      sayResult({ provider: 'coros', status: 'ok', added: 40, message: LIMIT, moreToCome: true }),
      `COROS: 40 new runs. ${LIMIT}`,
    )
  })

  it('still says so when the server sends the flag without a message', () => {
    for (const message of [undefined, null, '', 'Up to date.']) {
      assert.equal(
        sayResult({ provider: 'coros', status: 'ok', added: 10, message, moreToCome: true }),
        `COROS: 10 new runs. ${MORE_TO_COME}`,
      )
    }
  })

  it('says what went wrong in the server’s words, or in ours when it sends none', () => {
    assert.equal(
      sayResult({ provider: 'coros', status: 'too_soon', added: 0, message: 'Synced a short while ago. Try again later.' }),
      'COROS: Synced a short while ago. Try again later.',
    )
    assert.equal(sayResult({ provider: 'fitbit', status: 'error', added: 0 }), 'Fitbit: we could not check for runs. Try again later.')
  })
})

describe('a linked watch', () => {
  const link = { id: 'k1', provider: 'coros', status: 'active', lastSyncAt: '2026-12-31T10:00:00.000Z', needsReconnect: false }

  it('says when it was last checked, or that nothing has come yet', () => {
    assert.equal(linkStatus(link, NOW), 'Last checked 2 hours ago')
    assert.equal(linkStatus({ ...link, lastSyncAt: null }, NOW), 'Nothing received yet')
    assert.equal(linkStatus({ ...link, status: 'reconnect', needsReconnect: true }, NOW), 'Needs linking again')
  })

  it('says more runs are to come only when the server says so', () => {
    assert.equal(moreToCome({ ...link, moreToCome: true }), MORE_TO_COME)
    for (const connection of [link, { ...link, moreToCome: false }, { ...link, moreToCome: 'yes' }, undefined, null]) {
      assert.equal(moreToCome(connection), null)
    }
  })

  it('does not promise runs from a link that has to be made again', () => {
    assert.equal(moreToCome({ ...link, needsReconnect: true, moreToCome: true }), null)
  })

  it('opens with the same words a sync uses', () => {
    assert.ok(LIMIT.startsWith(MORE_TO_COME.split('. ')[0]))
  })
})

describe('a brand that makes us wait', () => {
  const wait = { reason: 'hourly', until: '2026-12-31T12:20:00.000Z', runs: 'none' }
  const link = { id: 'k1', provider: 'coros', status: 'active', lastSyncAt: null, needsReconnect: false, moreToCome: false, wait }
  const madrid = (extra, now = NOW) => sayWait({ ...link, wait: { ...wait, ...extra } }, now, 'Europe/Madrid')

  it('says why, and the time on the viewer’s clock', () => {
    assert.equal(madrid(), 'COROS lets us check once an hour. Your runs should arrive after 13:20.')
    assert.equal(sayWait(link, NOW, 'Asia/Kolkata'), 'COROS lets us check once an hour. Your runs should arrive after 17:50.')
    assert.equal(madrid({ reason: 'files', runs: 'some' }), 'COROS lets us fetch only so many runs a day. More runs should arrive after 13:20.')
    assert.equal(madrid({ reason: 'asked' }), 'COROS asked us to wait. Your runs should arrive after 13:20.')
  })

  it('promises no runs when all we know of are here', () => {
    assert.equal(madrid({ runs: 'all' }), 'COROS lets us check once an hour. We can check for new runs again after 13:20.')
  })

  it('neither blames the brand nor promises runs after a check that did not finish', () => {
    for (const runs of ['none', 'some', 'all']) {
      assert.equal(madrid({ reason: 'unfinished', runs }), 'The last check did not finish. We can check for new runs again after 13:20.')
    }
  })

  it('adds the day when that is not today for the viewer', () => {
    const late = '2026-12-31T23:30:00.000Z'
    assert.equal(clockTime(late, NOW, 'UTC'), '23:30')
    assert.equal(clockTime(late, NOW, 'Europe/Madrid'), '00:30 on Friday 1 January')
  })

  it('says nothing once the time has come, or for words it does not know', () => {
    assert.equal(madrid({}, Date.parse(wait.until)), null)
    for (const other of [{ reason: 'other' }, { runs: 'other' }, { until: 'soon' }, { until: null }]) assert.equal(madrid(other), null)
    for (const connection of [undefined, {}, { ...link, wait: null }]) assert.equal(sayWait(connection, NOW), null)
  })

  it('answers a pressed button with the reason and the time', () => {
    const say = (result) => sayResult({ provider: 'coros', added: 0, message: 'Synced a short while ago. Try again later.', ...result }, NOW, 'UTC')
    assert.equal(say({ status: 'too_soon', wait }), 'COROS lets us check once an hour. Your runs should arrive after 12:20.')
    assert.equal(
      say({ status: 'too_soon', wait: { ...wait, runs: 'all' } }),
      'COROS: Synced a short while ago. Try again later. COROS lets us check once an hour. We can check for new runs again after 12:20.',
    )
    assert.equal(
      say({ status: 'ok', added: 10, message: LIMIT, moreToCome: true, wait: { ...wait, reason: 'files', runs: 'some' } }),
      'COROS: 10 new runs. Some runs are still to come. COROS lets us fetch only so many runs a day. More runs should arrive after 12:20.',
    )
    assert.equal(
      say({ status: 'error', message: 'Something went wrong on our side, so new runs are not here yet. Try again later.', wait: { ...wait, reason: 'unfinished' } }),
      'COROS: Something went wrong on our side, so new runs are not here yet. Try again later. We can check for new runs again after 12:20.',
    )
    assert.equal(say({ status: 'too_soon', wait: { ...wait, reason: 'unfinished', runs: 'all' } }), 'The last check did not finish. We can check for new runs again after 12:20.')
  })

  it('goes back to the plain words when the time is over', () => {
    const over = Date.parse(wait.until)
    assert.equal(sayResult({ provider: 'coros', status: 'too_soon', message: 'Synced a short while ago.', wait }, over), 'COROS: Synced a short while ago.')
    assert.equal(runsToCome({ ...link, moreToCome: true }, over), MORE_TO_COME)
  })

  it('says it once where the watches are listed, and never for a link that has to be made again', () => {
    assert.equal(runsToCome(link, NOW, 'UTC'), 'COROS lets us check once an hour. Your runs should arrive after 12:20.')
    assert.equal(
      runsToCome({ ...link, moreToCome: true, wait: { ...wait, runs: 'some' } }, NOW, 'UTC'),
      'Some runs are still to come. COROS lets us check once an hour. More runs should arrive after 12:20.',
    )
    for (const connection of [undefined, { ...link, wait: null }, { ...link, needsReconnect: true }]) assert.equal(runsToCome(connection, NOW), null)
  })

  it('checks once soon after the time, never at once and never twice within five minutes', () => {
    const until = Date.parse(wait.until)
    const minute = 60_000
    assert.equal(nextCheckIn([link], NOW), until - NOW + 20_000)
    assert.equal(nextCheckIn([link], until + 60 * minute), 15_000) // a laptop that slept through it
    assert.equal(nextCheckIn([link], until + minute, until + minute), 5 * minute)
    assert.equal(nextCheckIn([link], until + 3 * minute, until + minute), 3 * minute)
    const later = { ...link, wait: { ...wait, until: '2026-12-31T20:00:00.000Z' } }
    assert.equal(nextCheckIn([later, link], NOW), until - NOW + 20_000)
    for (const none of [[], [{ ...link, wait: null }], [{ ...link, wait: undefined }], [{ ...link, needsReconnect: true }], [{ ...link, wait: { until: 'x' } }]]) {
      assert.equal(nextCheckIn(none, NOW), null)
    }
  })
})
