import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { linkStatus, MORE_TO_COME, moreToCome, sayResult } from '../../src/lib/sync.js'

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
