import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { builtOrigin, canonicalFor, siteOrigin } from '../../src/lib/site.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
delete process.env.VERCEL_PROJECT_PRODUCTION_URL // so that a build on Vercel tests the same thing
const before = process.env.APP_BASE_URL
afterEach(() => {
  if (before === undefined) delete process.env.APP_BASE_URL
  else process.env.APP_BASE_URL = before
})

/** The real build, kept in memory. `envDir: false` keeps it away from every .env file. */
async function buildWith(address) {
  if (address === undefined) delete process.env.APP_BASE_URL
  else process.env.APP_BASE_URL = address
  const { output } = await build({ root, envDir: false, logLevel: 'silent', build: { write: false } })
  return {
    html: String(output.find((file) => file.fileName === 'index.html').source),
    script: output.filter((file) => file.type === 'chunk').map((file) => file.code).join('\n'),
  }
}
const picture = (html) => /<meta property="og:image" content="([^"]*)"/.exec(html)?.[1]

describe('what a shared link shows', () => {
  it('has a full address for its picture when the address of the site is known', async () => {
    const { html, script } = await buildWith('https://stride.example/')
    assert.equal(picture(html), 'https://stride.example/social.png')
    assert.ok(script.includes('https://stride.example'), 'the pages know it too, for their canonical link')
  })

  it('keeps the short one otherwise', async () => {
    assert.equal(picture((await buildWith(undefined)).html), '/social.png')
    assert.equal(picture((await buildWith('not an address')).html), '/social.png')
  })

  it('leaves the canonical link to the pages, because every address gets the same file', async () => {
    const { html } = await buildWith('https://stride.example')
    assert.ok(!html.includes('canonical'))
    assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)" content="#f6f1e9"/)
    assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content="#141815"/)
  })
})

describe('the address of the site', () => {
  it('is the start of APP_BASE_URL, or nothing', () => {
    assert.equal(siteOrigin(' https://stride.example/ '), 'https://stride.example')
    for (const value of [undefined, '', 'stride.example', 'javascript:alert(1)']) assert.equal(siteOrigin(value), null)
  })

  it('is the domain the host says it serves, when an older APP_BASE_URL says something else', () => {
    const stale = 'https://old-name.example'
    assert.equal(builtOrigin({ VERCEL_PROJECT_PRODUCTION_URL: 'stride.example', APP_BASE_URL: stale }), 'https://stride.example')
    assert.equal(builtOrigin({ APP_BASE_URL: 'https://stride.example' }), 'https://stride.example')
    assert.equal(builtOrigin({ VERCEL_PROJECT_PRODUCTION_URL: '', APP_BASE_URL: '' }), null)
  })

  it('makes one full address for each public page', () => {
    const at = (path) => canonicalFor('https://stride.example', path)
    assert.equal(at('/'), 'https://stride.example/')
    assert.equal(at('/privacy/'), 'https://stride.example/privacy')
    for (const path of ['/today', '/runs/5f0c', '/no-such-page']) assert.equal(at(path), null)
    assert.equal(canonicalFor(null, '/privacy'), null)
  })
})
