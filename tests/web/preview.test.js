import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { builtOrigin, canonicalFor, FRONT_TITLE, MY_RUNS, PLAN_CHECK, siteOrigin, titleFor } from '../../src/lib/site.js'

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
  const text = (name) => {
    const file = output.find((item) => item.fileName === name)
    return file ? String(file.source) : null
  }
  return {
    html: text('app.html'),
    planCheck: text('plan-check.html'),
    myRuns: text('my-runs.html'),
    sitemap: text('sitemap.xml'),
    robots: text('robots.txt'),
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

  it('leaves the canonical link to the pages that share app.html', async () => {
    const { html } = await buildWith('https://stride.example')
    assert.ok(!html.includes('canonical'))
    assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)" content="#f6f1e9"/)
    assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content="#141815"/)
  })
})

describe('what a shared link to Plan check shows', () => {
  const tag = (html, name) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`, 'g'))
    ?.map((found) => /content="([^"]*)"/.exec(found)[1])
  const title = (html) => /<title>([^<]*)<\/title>/.exec(html)[1]
  const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

  it('is about Plan check, and everything else in the file is as in app.html', async () => {
    const { html, planCheck } = await buildWith('https://stride.example')
    const address = 'https://stride.example/plan-check'
    assert.equal(title(planCheck), 'Plan check | Stride Circle')
    assert.deepEqual(tag(planCheck, 'og:title'), ['Check a plan before you run it'])
    for (const name of ['description', 'og:description']) assert.deepEqual(tag(planCheck, name), [PLAN_CHECK.description], name)
    assert.deepEqual(tag(planCheck, 'og:url'), [address])
    assert.deepEqual(tag(planCheck, 'og:image'), ['https://stride.example/social-plan-check.png'])
    assert.deepEqual(tag(planCheck, 'og:image:alt'), [PLAN_CHECK.pictureAlt])
    assert.deepEqual(planCheck.match(/<link rel="canonical"[^>]*>/g), [`<link rel="canonical" href="${address}" />`])
    // Nothing of the front page is left, and what differs is these eight lines alone.
    for (const name of ['description', 'og:title', 'og:description', 'og:image', 'og:image:alt']) assert.ok(!planCheck.includes(tag(html, name)[0]), name)
    const lines = html.split('\n')
    assert.equal(planCheck.split('\n').filter((line) => !lines.includes(line)).length, 8)
    assert.match(planCheck, /<div id="root"><\/div>/)
  })

  it('names no address for itself when the site has none', async () => {
    const { planCheck } = await buildWith(undefined)
    assert.equal(title(planCheck), 'Plan check | Stride Circle')
    assert.deepEqual(tag(planCheck, 'og:image'), ['/social-plan-check.png'])
    assert.doesNotMatch(planCheck, /canonical|og:url/)
  })

  it('says what the page itself says, and has its picture in the size the HTML gives', () => {
    const page = source('src/pages/PlanCheck.jsx')
    assert.ok(page.includes(`useTitle('${PLAN_CHECK.name}')`))
    assert.ok(page.includes(`<h1>${PLAN_CHECK.heading}</h1>`))
    const png = readFileSync(`${root}public${PLAN_CHECK.picture}`)
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630])
    for (const text of Object.values(PLAN_CHECK)) assert.doesNotMatch(text, /[<>&"!\u2013\u2014]|\bsafe|injur/i)
  })

  it('does the same for the page that reads a runner\'s own files, with the picture of the front page', async () => {
    const { html, myRuns } = await buildWith('https://stride.example')
    const address = 'https://stride.example/my-runs'
    assert.equal(title(myRuns), 'Your own runs | Stride Circle')
    assert.deepEqual(tag(myRuns, 'og:title'), [MY_RUNS.heading])
    for (const name of ['description', 'og:description']) assert.deepEqual(tag(myRuns, name), [MY_RUNS.description], name)
    assert.deepEqual([tag(myRuns, 'og:image'), tag(myRuns, 'og:image:alt')], [tag(html, 'og:image'), tag(html, 'og:image:alt')])
    assert.deepEqual([tag(myRuns, 'og:url'), myRuns.match(/<link rel="canonical"[^>]*>/g)], [[address], [`<link rel="canonical" href="${address}" />`]])
    for (const text of Object.values(MY_RUNS)) assert.doesNotMatch(text, /[<>&"!\u2013\u2014]|\bsafe|injur/i)
  })

  it('leaves the front page its one title, in the HTML and in the browser, which does not promise what is safe', () => {
    assert.equal(title(source('index.html')), FRONT_TITLE)
    assert.equal(titleFor(null), FRONT_TITLE)
    assert.doesNotMatch(FRONT_TITLE, /safe/i)
  })
})

describe('the sitemap', () => {
  it('lists the public pages and no other, and robots.txt says where it is', async () => {
    const { sitemap, robots } = await buildWith('https://stride.example')
    const pages = ['/', '/connect', '/accuracy', '/plan-check', '/my-runs', '/privacy', '/terms']
    assert.deepEqual([...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((found) => found[1]), pages.map((path) => `https://stride.example${path}`))
    assert.equal(robots, 'User-agent: *\nDisallow: /api/\n\nSitemap: https://stride.example/sitemap.xml\n')
  })

  it('is not there when the address of the site is not known', async () => {
    const { sitemap, robots } = await buildWith(undefined)
    assert.deepEqual([sitemap, robots], [null, null])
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
