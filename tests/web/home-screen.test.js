import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import '../../src/lib/older-browsers.js'
import { OLDEST_BROWSERS } from '../../vite.config.js'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url))
const manifest = JSON.parse(read('public/manifest.webmanifest'))
const html = String(read('index.html'))
const tokens = String(read('src/styles/tokens.css'))

/** Width and height of a PNG, from the first lines of the file. */
const pngSize = (file) => `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`

describe('the site as an icon on the home screen', () => {
  it('is named in the page, by a file the page is allowed to read', () => {
    assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/)
    assert.doesNotThrow(() => read('public/manifest.webmanifest'))
  })

  it('opens on a page of the site that exists, and never on the page somebody happened to save it from', () => {
    const routes = [...String(read('src/App.jsx')).matchAll(/path="([\w-]+)"/g)].map((found) => `/${found[1]}`)
    assert.ok(routes.includes(manifest.start_url), `${manifest.start_url} is not a page`)
    assert.equal(manifest.scope, '/')
    assert.equal(manifest.display, 'standalone')
  })

  it('carries the name the page gives an iPhone', () => {
    const title = /<meta name="apple-mobile-web-app-title" content="([^"]*)"/.exec(html)[1]
    assert.equal(manifest.name, title)
    assert.equal(manifest.short_name, title)
  })

  it('has the colour of the page behind it, so that opening it does not flash', () => {
    const ground = /--ground: (#[0-9a-f]{6});/.exec(tokens)[1]
    assert.equal(manifest.background_color, ground)
    assert.equal(manifest.theme_color, ground)
    assert.match(html, new RegExp(`<meta name="theme-color" media="\\(prefers-color-scheme: light\\)" content="${ground}"`))
  })

  it('has every icon it names, in the size it says, and one that survives being cut to a circle', () => {
    for (const icon of manifest.icons) {
      assert.equal(pngSize(read(`public${icon.src}`)), icon.sizes, icon.src)
      assert.equal(icon.type, 'image/png')
    }
    assert.deepEqual(manifest.icons.map((icon) => `${icon.sizes} ${icon.purpose}`), ['192x192 any', '512x512 any', '512x512 maskable'])
    assert.equal(pngSize(read('public/apple-touch-icon.png')), '180x180')
  })

  it('keeps nothing for use without a connection: no service worker is registered', () => {
    assert.doesNotMatch(String(read('src/main.jsx')), /serviceWorker/)
    assert.equal(manifest.serviceworker, undefined)
  })
})

describe('the oldest browsers', () => {
  it('are named once for the build, and the document says the same', () => {
    const doc = String(read('docs/ARCHITECTURE.md'))
    for (const name of OLDEST_BROWSERS) {
      const [, browser, version] = /^([a-z]+)([\d.]+)$/.exec(name)
      assert.match(doc, new RegExp(`\`${browser}${version.replace('.', '\\.')}\``), `${name} is not in docs/ARCHITECTURE.md`)
    }
  })

  it('get URL.canParse, which Safari 16 and Chrome before 120 do not have', () => {
    const real = URL.canParse
    try {
      delete URL.canParse
      assert.equal(typeof URL.canParse, 'undefined')
      // The fill-in is read again by its text, because a module is only loaded once.
      new Function(String(read('src/lib/older-browsers.js')))()
      assert.equal(URL.canParse('https://stridecircle.example/today'), true)
      assert.equal(URL.canParse('/today', 'https://stridecircle.example'), true)
      assert.equal(URL.canParse(''), false)
      assert.equal(URL.canParse('not an address'), false)
    } finally {
      URL.canParse = real
    }
  })
})
