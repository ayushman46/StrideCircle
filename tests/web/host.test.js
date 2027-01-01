import assert from 'node:assert/strict'
import { after, describe, it } from 'node:test'
import { hostName } from '../../shared/host.js'
import { answered, openSite } from './draw-page.js'

const before = { HOSTED_BY: process.env.HOSTED_BY, VERCEL: process.env.VERCEL }
const setHost = (values) => {
  for (const name of Object.keys(before)) {
    if (values[name] === undefined) delete process.env[name]
    else process.env[name] = values[name]
  }
}
after(() => setHost(before))

/** The privacy page and the consent text as they are built with these settings. */
const drawn = async (values) => {
  setHost(values)
  const site = await openSite()
  try {
    return [await site.draw('pages/Privacy.jsx', answered()), await site.draw('components/HealthData.jsx', answered())]
  } finally {
    await site.close()
  }
}

describe('who runs the website', () => {
  it('is the company in HOSTED_BY, or else Vercel where Vercel says so', () => {
    assert.equal(hostName({ HOSTED_BY: ' Google Cloud ', VERCEL: '1' }), 'Google Cloud')
    assert.equal(hostName({ HOSTED_BY: '', VERCEL: '1' }), 'Vercel')
    assert.equal(hostName({}), null)
  })

  for (const [what, values, name] of [
    ['another host', { HOSTED_BY: 'Google Cloud' }, 'Google Cloud'],
    ['Vercel', { VERCEL: '1' }, 'Vercel'],
    ['a host nobody named', {}, 'Our hosting company'],
  ]) {
    it(`is named on the privacy page and in the consent text, built for ${what}`, async () => {
      for (const page of await drawn(values)) {
        assert.ok(page.includes(`<strong>${name}</strong> runs the website`), name)
        assert.equal(page.includes('Vercel'), name === 'Vercel')
        assert.match(page, /<strong>Neon<\/strong> (stores|keeps) the database, in Singapore\./)
      }
    })
  }
})
