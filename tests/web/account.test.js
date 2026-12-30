import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { afterDelete, brandList, renewals, unreadNotices, wantsInvite } from '../../src/lib/account.js'

const runner = { user: { id: '1', isDemo: false } }
const sample = { user: { id: '2', isDemo: true } }
const notice = { id: 'n1', title: 'About your data', body: 'What happened.', at: '2026-12-31T00:00:00.000Z' }

describe('what the account asks for', () => {
  it('reads a missing field as nothing to do', () => {
    for (const me of [undefined, null, {}, { user: null }, runner, { ...runner, needsConsent: null, notices: null }]) {
      assert.deepEqual(renewals(me), [])
      assert.deepEqual(unreadNotices(me), [])
      assert.equal(wantsInvite(me), false)
    }
  })

  it('passes on changed consent and unread notices for a real runner', () => {
    assert.deepEqual(renewals({ ...runner, needsConsent: ['storage', 'ai'] }), ['storage', 'ai'])
    assert.deepEqual(unreadNotices({ ...runner, notices: [notice] }), [notice])
  })

  it('never bothers the sample runner, or a site that only has the sample', () => {
    for (const me of [sample, { ...runner, sampleOnly: true }]) {
      assert.deepEqual(renewals({ ...me, needsConsent: ['storage'] }), [])
      assert.deepEqual(unreadNotices({ ...me, notices: [notice] }), [])
    }
    assert.equal(wantsInvite({ user: null, inviteOnly: true, sampleOnly: true }), false)
  })
})

describe('invite codes', () => {
  it('asks a visitor, and somebody in the sample who wants an account of their own', () => {
    assert.equal(wantsInvite({ user: null, inviteOnly: true, invited: false }), true)
    assert.equal(wantsInvite({ ...sample, inviteOnly: true }), true)
  })

  it('does not ask once a code was accepted, or a runner who adds a second watch', () => {
    assert.equal(wantsInvite({ user: null, inviteOnly: true, invited: true }), false)
    assert.equal(wantsInvite({ ...runner, inviteOnly: true }), false)
  })
})

describe('brands that did not confirm', () => {
  it('names them once each and ignores anything that is not a brand', () => {
    assert.equal(brandList(['coros']), 'COROS')
    assert.equal(brandList(['coros', 'polar', 'coros']), 'COROS and Polar')
    assert.equal(brandList(['<b>', 'toString', 'demo', '']), '')
    assert.equal(brandList(undefined), '')
  })

  it('carries them to the front page after everything is deleted', () => {
    assert.equal(afterDelete({ ok: true, unconfirmed: ['coros', 'polar'] }), '/?deleted=1&remove=coros,polar')
    assert.equal(afterDelete({ ok: true, unconfirmed: [] }), '/?deleted=1')
    assert.equal(afterDelete({ ok: true }), '/?deleted=1')
  })
})
