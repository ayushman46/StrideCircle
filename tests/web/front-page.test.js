import assert from 'node:assert/strict'
import { after, describe, it, mock } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// The front page as HTML: what the build leaves for a visitor without a session (vite.config.js, drawnFront).
// Nothing here may load React before the first build. The build draws the page with React as visitors get it, and one
// process cannot hold that together with React for development, which a test would load.
const root = fileURLToPath(new URL('../../', import.meta.url))
const before = { STORE: process.env.STORE, TZ: process.env.TZ }
const restore = () => {
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}
after(restore)

/** The real build, kept in memory. `envDir: false` keeps it away from every .env file. */
async function buildFor(store, zone) {
  restore()
  if (store) process.env.STORE = store
  if (zone) process.env.TZ = zone
  const { output } = await build({ root, envDir: false, logLevel: 'silent', build: { write: false } })
  restore()
  const text = (name) => {
    const file = output.find((item) => item.fileName === name)
    return file ? String(file.source) : null
  }
  const landing = output.find((file) => /^assets\/Landing-.*\.js$/.test(file.fileName))?.code
  const scripts = output.filter((file) => file.type === 'chunk').map((file) => file.fileName)
  return { landing, scripts, names: output.map((file) => file.fileName), app: text('app.html'), front: text('front.html') }
}

const sample = await buildFor('sample')
const head = (html) => html.slice(0, html.indexOf('</head>'))
const body = (html) => html.slice(html.indexOf('<body>'))
/** What somebody reads: the tags and React's own marks taken out. */
const words = (html) =>
  html.replace(/<!--.*?-->/g, '').replace(/<\/?(span|mark|strong|b|tspan)\b[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0]+/g, ' ')
const DATE = /\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/

describe('the pages the build leaves', () => {
  it('are app.html, front.html, my-runs.html and plan-check.html, and no index.html that a host would serve at "/" by itself', () => {
    assert.ok(sample.app && sample.front)
    assert.deepEqual(sample.names.filter((name) => name.endsWith('.html')).sort(), ['app.html', 'front.html', 'my-runs.html', 'plan-check.html'])
    assert.equal(sample.names.includes('index.html'), false)
  })

  it('keeps app.html empty, for the scripts to fill', () => {
    assert.match(sample.app, /<div id="root"><\/div>/)
    assert.doesNotMatch(sample.app, /Is that too far today\?<\/h1>/)
  })

  it('draws nothing into front.html unless the site has only the sample runner', async () => {
    for (const store of [undefined, 'supabase', 'memory']) {
      const built = await buildFor(store)
      assert.equal(built.front, built.app, String(store))
      assert.match(built.app, /<div id="root"><\/div>/)
    }
  })
})

describe('the front page in the HTML, on a site with only the sample runner', () => {
  const text = words(body(sample.front))

  it('says what the page says, before any script', () => {
    for (const sentence of [
      'Your plan says 14 km. Is that too far today?',
      'A free second opinion for runners, beside Runna, Garmin Coach or any other plan.',
      'Up to 11.4 km is a sensible limit today.',
      'For a day with no pain and no illness. This box cannot know how you feel.',
      'This is a guide, not a guarantee.',
      'There are two more answers: why a run went the way it did, and what time you can race. See them for a sample runner.',
      'Try a sample runner',
      'Linking a watch is not open yet.',
      'What it does not do',
      'What works today',
      'Linking your own watch is not open yet, so there is nothing to sign up for.',
      'Check your plan before you run it',
      'A guide for ordinary running, not medical advice.',
    ]) assert.ok(text.includes(sentence), sentence)
    assert.equal(sample.front.match(/<h1[ >]/g).length, 1)
  })

  it('shows what Plan check says of an invented plan, in the words of the real check, without carrying the code that reads plans', async () => {
    const { PLAN_EXAMPLE } = await import('../../src/lib/planexample.js')
    const { lines, longest, ...answers } = PLAN_EXAMPLE
    assert.deepEqual(Object.keys(answers), ['headline', 'why', 'change'])
    for (const said of [...lines.map((line) => line.join('')), `was ${longest}, in the week before the plan.`, ...Object.values(answers)]) assert.ok(text.includes(said), said)
    // One run is marked, and the answer and the change are about that run.
    const [[, marked]] = lines.filter((line) => line.length > 1)
    assert.equal(lines.filter((line) => line.length > 1).length, 1)
    for (const said of [answers.headline, answers.change]) assert.ok(said.includes(marked.replace(' km', '.0 km')), said)
    assert.ok(sample.landing.includes(answers.headline))
    assert.ok(!sample.scripts.some((name) => /plancheck|plan-read/i.test(name) && sample.front.includes(name)))
    assert.ok(!sample.landing.includes('Weekly totals are not checked'), 'the words of Plan check are not in the page')
  })

  it('offers Plan check as a link that works before any script, and links the study it names', () => {
    assert.match(body(sample.front), /<a class="button" href="\/plan-check"[^>]*>Check your plan<\/a>/)
    assert.ok(sample.front.includes('<a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110">Read the study</a>'))
  })

  it('says nothing that is only true where a watch can be linked, or for somebody who is signed in', () => {
    for (const wrong of ['Link your watch', 'Watches that work now', 'Check your own next run', 'Open Today', 'invite code', 'Settings', 'Loading']) {
      assert.ok(!text.includes(wrong), wrong)
    }
    assert.doesNotMatch(sample.front, /class="tabs"|stop-notice|aria-busy/)
  })

  it('holds its buttons back until a script can answer them, and keeps the words beside them in view', () => {
    const buttons = [...sample.front.matchAll(/<div class="([^"]*)"><button type="button"/g)].map((found) => found[1])
    assert.deepEqual(buttons, ['actions early', 'actions early'])
    assert.doesNotMatch(sample.front, /class="[^"]*\b(waiting|unknown)\b/)
  })

  it('names no calendar day, which the build cannot know', () => {
    assert.doesNotMatch(text, DATE)
    assert.ok(text.includes('This comes from your 5 km race, 27:32.'))
  })

  it('holds both boxes with the made-up runner\'s numbers', () => {
    const boxes = [...sample.front.matchAll(/<input [^>]*>/g)].map(([tag]) => tag)
    assert.equal(boxes.length, 2)
    assert.match(boxes[0], /type="text"[^>]* value="10\.4"/)
    assert.match(boxes[1], /type="text"[^>]* value="14"/)
  })

  it('needs nothing the content policy blocks: no script or style of its own, no style attribute', () => {
    // A link leads away only when it is pressed. Nothing else may name another site.
    assert.doesNotMatch(sample.front.replace(/<a href="https:/g, '<a href="'), /<script(?![^>]*\bsrc=)[^>]*>|<style|\sstyle=|\son[a-z]+=|(src|href)="https?:|<template/i)
    // The page itself, and the small file that makes room for the card of a kept plan before the first paint.
    assert.deepEqual(sample.front.match(/<script [^>]*src="[^"]+/g).map((tag) => /assets\/([a-z]+)-/.exec(tag)[1]).sort(), ['index', 'room'])
  })

  it('asks in the HTML for the styles and scripts of the page, and each of them is in the build', () => {
    const sheets = [...head(sample.front).matchAll(/<link rel="stylesheet" crossorigin href="\/([^"]+)">/g)].map((found) => found[1])
    const scripts = [...head(sample.front).matchAll(/<link rel="modulepreload" crossorigin href="\/([^"]+)">/g)].map((found) => found[1])
    assert.ok(sheets.some((name) => /^assets\/index-/.test(name)) && sheets.some((name) => /^assets\/Landing-/.test(name)), sheets.join())
    assert.ok(scripts.some((name) => /^assets\/Landing-/.test(name)), scripts.join())
    for (const name of [...sheets, ...scripts]) assert.ok(sample.names.includes(name), name)
    // Nothing of another page.
    assert.doesNotMatch(scripts.join(), /Today|Runs|Settings|Connect|Privacy/)
  })

  it('has the same title, description, preview and icons as app.html', () => {
    const tags = (html) => head(html).split('\n').map((line) => line.trim()).filter((line) => /^<(title|meta) /.test(line) || /rel="(icon|apple-touch-icon|manifest)"/.test(line))
    assert.deepEqual(tags(sample.front), tags(sample.app))
    assert.ok(tags(sample.front).length > 15)
    assert.ok(head(sample.front).startsWith(head(sample.app).trimEnd()))
    assert.match(sample.front, /<noscript>/)
  })

  it('is the same on every day and in every time zone, so the build can be repeated', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2028-02-29T23:30:00Z') })
    try {
      const other = await buildFor('sample', 'Pacific/Kiritimati')
      assert.equal(other.front, sample.front)
      assert.deepEqual(other.names, sample.names)
    } finally {
      mock.timers.reset()
    }
  })
})
