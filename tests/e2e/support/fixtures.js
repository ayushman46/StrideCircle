import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test as base, expect } from '@playwright/test'
import { chooseBrowser } from './browser.js'
import { startDoor } from './door.js'
import { createFakeBrands, SIGN_IN_HOSTS } from './fake-brands.js'
import { START } from './runner.js'
import { startSite } from './site.js'

export { expect }

/** What one browser says about every site like ours, and no other browser does. Chromium says nothing of the kind. */
const OWN_REMARKS = {
  // A slow machine draws the first text a few seconds after the page. Chromium's own warning about this still counts.
  // And of the test tool itself, which measures the page while its scripts are held back.
  firefox: [
    /preloaded with link preload was not used within a few seconds/,
    /Layout was forced before the page was fully loaded.*debugger eval code/,
    // Every site here is on 127.0.0.1, so signing in at the pretend brand looks like being passed on through it.
    /“127\.0\.0\.1” has been classified as a bounce tracker/,
    // Of its own streams, when Plan check unpacks a .gz file: bugzilla.mozilla.org/show_bug.cgi?id=2093538, fixed in
    // Firefox 163. Take this out when Playwright brings that one.
    /The execution of microtasks on this page was reordered to avoid unsafe execution.*\/plan-check"/,
  ],
  // Said of any page that is kept apart from other windows but does not ask for shared memory.
  // And, as in Firefox, of a page fetched ahead of its use on a slow machine. And that a label which measured itself again while
  // the page was laid out (src/lib/measure.js) is measured one frame later: nothing is lost.
  webkit: [
    /^warning: This document is not cross-origin isolated/, /was preloaded using link preload but not used within a few seconds/,
    /^uncaught: ResizeObserver loop completed with undelivered notifications\.$/,
  ],
}

export const test = base.extend({
  /** Extra settings for the server, such as STORE=sample. */
  siteEnv: [{}, { option: true }],

  brands: [async ({}, use) => { // eslint-disable-line no-empty-pattern
    const work = process.env.E2E_WORK_DIR
    const brands = await createFakeBrands().start({
      key: readFileSync(join(work, 'key.pem')), cert: readFileSync(join(work, 'cert.pem')),
    })
    await use(brands)
    await brands.stop()
  }, { scope: 'worker' }],

  // The browser finds the brands' real names at our fake, and no other address on the internet at all.
  browser: [async ({ playwright, brands, headless, browserName }, use) => {
    if (browserName !== 'chromium') {
      // Firefox and WebKit have no rule for where a name lives, so they go through a proxy that knows. See door.js.
      const door = await startDoor({ hosts: SIGN_IN_HOSTS, securePort: brands.securePort })
      // WebKit goes through it for our own site too: it drops Secure cookies over plain http, and the door takes that word off.
      const bypass = browserName === 'webkit' ? undefined : '127.0.0.1'
      const browser = await playwright[browserName].launch({ headless, proxy: { server: door.server, bypass } })
      await use(browser)
      await browser.close()
      await door.stop()
      return
    }
    const rules = [
      ...SIGN_IN_HOSTS.map((host) => `MAP ${host} 127.0.0.1:${brands.securePort}`), 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1',
    ]
    const browser = await playwright.chromium.launch({
      ...chooseBrowser(), headless, args: [`--host-resolver-rules=${rules.join(', ')}`],
    })
    await use(browser)
    await browser.close()
  }, { scope: 'worker' }],

  /** React as it is for development, for the tests of the front page that arrives as HTML. See global-setup.js. */
  reactDev: [false, { option: true }],

  site: async ({ brands, siteEnv, reactDev }, use) => {
    brands.reset()
    // Built for what it runs as, like a real deployment.
    const built = siteEnv.STORE === 'sample' ? (reactDev ? 'dist-sample-dev' : 'dist-sample') : 'dist'
    const site = await startSite({ brands, dist: join(process.env.E2E_WORK_DIR, built), startMs: START, env: siteEnv })
    brands.state.now = site.nowMs
    await use(site)
    await site.stop()
  },

  baseURL: async ({ site }, use) => use(site.url),

  /** What this test expects to go wrong. Anything else in the console or the server log fails the test. */
  expected: async ({}, use) => use({ console: [], server: [] }), // eslint-disable-line no-empty-pattern

  context: async ({ context, site, brands, expected, browserName }, use) => {
    const problems = []
    await context.clock.install({ time: site.nowMs() })
    // Chrome may put a blocked script or style in the console in many words. This says it in one way.
    await context.addInitScript(() => document.addEventListener('securitypolicyviolation', (event) => {
      console.error(`Content security policy blocked ${event.effectiveDirective}: ${event.blockedURI}`)
    }))
    context.on('console', (message) => {
      if (['error', 'warning'].includes(message.type())) problems.push(`${message.type()}: ${message.text()} ${message.location().url}`)
    })
    context.on('weberror', (error) => problems.push(`uncaught: ${error.error().message}`))
    context.on('request', (request) => {
      const { protocol, hostname } = new URL(request.url())
      if (/^https?:$/.test(protocol) && hostname !== '127.0.0.1' && !SIGN_IN_HOSTS.includes(hostname)) {
        problems.push(`request to ${hostname}`)
      }
    })
    await use(context)
    const surprising = (list, allowed) => list.filter((item) => !allowed.some((pattern) => pattern.test(item)))
    expect.soft(surprising(problems, [...expected.console, ...(OWN_REMARKS[browserName] ?? [])]), 'browser console').toEqual([])
    expect.soft(surprising(site.logs.map((entry) => JSON.stringify(entry)), expected.server), 'server log').toEqual([])
    expect.soft(brands.state.unexpected, 'calls the fake brands do not know').toEqual([])
  },

  /** Moves the site, the brands and the browser forward together. */
  skip: async ({ site, page }, use) => use(async (ms) => {
    site.skip(ms)
    await page.clock.fastForward(ms)
  }),
})
