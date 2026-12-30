import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { waysIn } from '../../src/lib/access.js'

const visitor = { user: null, demoAvailable: true }

describe('what a visitor can do first', () => {
  it('leads with linking a watch, and offers the sample second', () => {
    assert.deepEqual(waysIn(visitor), { linkingOpen: true, main: 'link', other: 'sample' })
    assert.deepEqual(waysIn({ ...visitor, sampleOnly: false }), { linkingOpen: true, main: 'link', other: 'sample' })
  })

  it('offers no sample when there is none', () => {
    assert.deepEqual(waysIn({ user: null, demoAvailable: false }), { linkingOpen: true, main: 'link', other: null })
  })

  it('leads with the sample while no watch can be linked', () => {
    assert.deepEqual(waysIn({ ...visitor, sampleOnly: true }), { linkingOpen: false, main: 'sample', other: 'link' })
  })

  it('sends a signed-in runner to Today, whatever the site is open for', () => {
    const user = { id: '1', isDemo: true }
    assert.deepEqual(waysIn({ user, demoAvailable: true }), { linkingOpen: true, main: 'today', other: null })
    assert.deepEqual(waysIn({ user, sampleOnly: true }), { linkingOpen: false, main: 'today', other: null })
  })

  it('keeps linking open when the account did not load or the flag is not a plain yes', () => {
    assert.deepEqual(waysIn(undefined), { linkingOpen: true, main: 'link', other: null })
    assert.equal(waysIn({ ...visitor, sampleOnly: null }).linkingOpen, true)
  })
})
