import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { parseAst } from 'vite'
import { buildCheck as build, copyText, costOf, EXAMPLE_PLAN, verdictOf } from '../../src/lib/plancheck.js'
import { linkOf, needsDay, MAX_LINK, planInLink, SHARE_TEXT } from '../../src/lib/planshare.js'
import { seeded } from '../engine/helpers.js'
import { worked } from '../support/worked.js'
import { answered, openSite } from './draw-page.js'

// Somebody who ran their longest in the week before the plan. Without that answer the page asks.
const buildCheck = (asked) => build({ when: '7', ...asked })

// A plan as a link. Every plan here is invented.

const ORIGIN = 'https://stride.example'
const VISITOR = [[['me'], { user: null, demoAvailable: true }]]
const hashOf = ({ url }) => url.slice(url.indexOf('#'))
const linkFor = (text, more = {}) => linkOf(buildCheck({ text, ...more }), ORIGIN)
/** The runs of a check, a week after the other. In a week they keep the order of the plan. */
const runsOf = ({ rows, unit }) => rows.filter((row) => row.dist !== null && !row.off).sort((a, b) => a.week - b.week)
  .map(({ week, pos, when, dist, race }) => ({ week, pos, when, dist, race, unit }))

/** Whoever opens the link and types the same longest run gets the same answer: the sentences, each run, the flags and the changed plan. */
function sameAnswers(asked, opened) {
  // Not where a run stands in the text or how the plan put it: that is the one thing that differs.
  const told = ({ week, pos, when, dist, race, day, kind, state, before, guide, pct, level, over, near, fit, fitBefore, fitGuide, fitState }) =>
    ({ week, pos, when, dist, race, day, kind, state, before, guide, pct, level, over, near, fit, fitBefore, fitGuide, fitState })
  const bare = (found) => JSON.parse(JSON.stringify(found, (_, value) => (value && typeof value === 'object' && 'dist' in value ? told(value) : value)) ?? 'null')
  const answer = (check) => {
    const { result, headline, basis, waitsFor, needsWhen } = check
    const lists = ['runs', 'flags', 'races', 'beyond', 'unguided']
    return {
      headline, basis, waitsFor, needsWhen,
      ...(result && {
        verdict: bare(verdictOf(result)), cost: bare(costOf(result)), fitted: result.fit.changes.map(told),
        ...Object.fromEntries(lists.map((key) => [key, result[key].map(told)])),
      }),
    }
  }
  for (const own of [{ longest: '4' }, { longest: '9', when: '21' }, { longest: '18', when: null }, { noRecent: true }]) {
    assert.deepEqual(answer(buildCheck({ text: opened.text, left: opened.left, ...own })), answer(buildCheck({ ...asked, ...own })), `${asked.text}\n\n${opened.text}`)
  }
}

/** Every text without a blank to fill in, in the files that test how a plan is read: the plans, and much that is none. */
function everyText() {
  const texts = new Set()
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    if (node.type === 'Literal' && typeof node.value === 'string') texts.add(node.value)
    if (node.type === 'TemplateLiteral' && node.quasis.length === 1) texts.add(node.quasis[0].value.cooked)
    Object.values(node).forEach(walk)
  }
  for (const folder of ['../engine/', './', '../e2e/']) {
    for (const file of readdirSync(new URL(folder, import.meta.url))) {
      if (/^plan.*\.js$/.test(file) && !file.startsWith('plan-share')) walk(parseAst(readFileSync(new URL(folder + file, import.meta.url), 'utf8')))
    }
  }
  return [...texts].filter((text) => /\d/.test(text))
}

describe('a plan in a link', () => {
  it('gives back exactly the same runs, for every plan the other tests read', () => {
    const texts = everyText()
    const answers = [{}, { unit: 'km' }, { unit: 'mi', beside: 'longest', dateOrder: 'dmy', m: 'miles' }, { beside: 'longest', dateOrder: 'mdy', m: 'metres' }]
    let links = 0
    for (const text of texts) {
      let asks = false
      for (const more of answers) {
        // Without a question of its own, an answer changes nothing.
        if (more !== answers[0] && !asks) continue
        const check = buildCheck({ text, ...more })
        if (more === answers[0]) asks = ['unit', 'm', 'beside', 'dates'].includes(check.waitsFor)
        const link = linkOf(check, ORIGIN)
        if (check.waitsFor !== 'longest') {
          assert.equal(link, null, text)
          continue
        }
        if (!link.url) {
          // A line with a date but no distance comes before the first run: the days could not be counted from the same one.
          const first = runsOf(check)[0]
          assert.ok(first.when && (first.week > 1 || first.pos), `${link.problem}\n${text}`)
          continue
        }
        const opened = planInLink(hashOf(link))
        assert.equal(opened.left, link.left)
        const again = buildCheck({ text: opened.text, left: opened.left })
        assert.equal(again.waitsFor, 'longest', 'nothing is asked again')
        const [was, is] = [runsOf(check), runsOf(again)]
        assert.deepEqual(is, was, `${text}\n\n${opened.text}`)
        sameAnswers({ text, ...more }, opened)
        if (was[0].when) assert.equal(again.read.starts?.y, check.read.starts?.y, text)
        // And it is the same link again when it is passed on.
        assert.equal(linkOf(again, ORIGIN).url, link.url)
        links++
      }
    }
    assert.ok(links > 800, `${links} links were opened`)
  })

  it('gives back the same runs of 25 random plans in each of the 13 shapes', () => {
    const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    const source = readFileSync(new URL('../engine/plan-read.test.js', import.meta.url), 'utf8')
    const [, shapes] = /\n {2}const SHAPES = (\{\n[\s\S]*?\n {2}\})\n/.exec(source)
    const iso = (day) => new Date(Date.UTC(2027, 0, 4 + day)).toISOString().slice(0, 10)
    const all = Object.entries(new Function('DAYS', 'iso', `return ${shapes}`)(DAYS, iso))
    assert.ok(all.length >= 13)
    const random = seeded(31)
    // The last line also as a race, as training, and with something after it that cannot be read.
    const ENDS = [' race', ' long run', ' easy', '\nSun City race', '\nThu 45 min easy']
    let links = 0
    let refused = 0
    for (let n = 0; n < 25; n++) {
      const weeks = Array.from({ length: 2 + Math.floor(random() * 11) }, () => DAYS.map((_, d) => (d === 0 || d === 6 || random() < 0.5 ? Math.round((3 + random() * 25) * 2) / 2 : 0)))
      for (const [name, write] of all) {
        for (const end of ['', ENDS[n % ENDS.length]]) {
          const asked = { text: `${write(weeks)}${end}` }
          const check = buildCheck(asked)
          if (check.waitsFor !== 'longest') continue
          const link = linkOf(check, ORIGIN)
          assert.ok(link.url || end, `${name}: ${link.problem}`)
          if (!link.url) { refused++; continue }
          const opened = planInLink(hashOf(link))
          assert.deepEqual(runsOf(buildCheck(opened)), runsOf(check), name)
          sameAnswers(asked, opened)
          links++
        }
      }
    }
    assert.ok(links > 500 && refused < links / 20, `${links} links, ${refused} refused`)
  })

  it('gives the same answer for the last run: a training run is flagged, and one that may be the race is not', () => {
    const weeks = (last) => `Week 1: Sun 10 km\nWeek 2: Sun 11 km\n${last}`
    for (const [text, flags] of [
      [weeks('Week 3: Sun 20 km\nWeek 4: Sun City race'), 1],
      [weeks('Week 3: Sun long run 20 km'), 1],
      [weeks('Week 3: Sun 20 km'), 0],
      [weeks('Week 3: Sun 20 km race'), 0],
      ['Week 1: 5 km, 10 km\nWeek 2: 5 km, 11 km\nWeek 3: 21 km', 0],
      ['Week 1: 5 km, 10 km\nWeek 2: 5 km, 11 km\nWeek 3: long run 21 km', 1],
    ]) {
      const link = linkFor(text)
      const check = buildCheck({ ...planInLink(hashOf(link)), longest: '10' })
      assert.equal(check.result.flags.length, flags, text)
      sameAnswers({ text }, planInLink(hashOf(link)))
    }
  })

  it('carries how many lines were not checked, as a number only, also when it is passed on', () => {
    const text = 'Week 1: Tue 5 km, Thu 45 min, Sun 10 km\nWeek 2: Thu 6 x 400 m, Sun 11 km\nAsk Asha'
    const link = linkFor(text)
    assert.ok(link.url.endsWith('w1b5g10w2g11x3z'), link.url)
    const opened = planInLink(hashOf(link))
    assert.equal(opened.left, 3)
    assert.equal(linkOf(buildCheck(opened), ORIGIN).url, link.url)
    assert.match(buildCheck({ ...opened, longest: '12' }).headline, /^No run that we could read/)
  })

  it('takes the first day from the sender when the plan has none, and only then', () => {
    const plain = buildCheck({ text: 'Week 1: Sun 8 km\nWeek 2: Sun 9 km' })
    assert.equal(needsDay(plain), true)
    assert.equal(hashOf(linkOf(plain, ORIGIN, '2027-01-04')), '#plan=1kb20270104w1g8w2g9z')
    assert.match(planInLink(hashOf(linkOf(plain, ORIGIN, '2027-01-04'))).text, /^Plan starts 4 January 2027\n/)
    for (const text of ['Plan starts Mon 4 Jan 2027\nWeek 1: Sun 8 km', '2027-01-10: 8 km\n2027-01-17: 9 km']) {
      const check = buildCheck({ text })
      assert.equal(needsDay(check), false)
      assert.equal(linkOf(check, ORIGIN, '2027-02-01').url, linkOf(check, ORIGIN).url)
    }
  })

  it('keeps a run with no day beside the days of its week, in any order', () => {
    const random = seeded(33)
    for (let n = 0; n < 200; n++) {
      const week = Array.from({ length: 2 + Math.floor(random() * 5) }, (_, i) => `${i && random() < 0.6 ? 'abcdefg'[Math.floor(random() * 7)] : 'h'}${3 + Math.floor(random() * 20)}`).join('')
      assert.ok(planInLink(`#plan=1kw1${week}w2b5h12z`).text, week)
    }
    const text = 'Week 1\nTue 3 km\nLong run 10 km\nWeek 2\nTue 3 km\nLong run 11 km'
    assert.deepEqual(runsOf(buildCheck({ text: planInLink(hashOf(linkFor(text))).text })), runsOf(buildCheck({ text })))
  })

  it('looks like this, so that a link made today opens later', () => {
    assert.equal(linkFor('Week 1: Mon 5 km, Sun 12.5 km\nWeek 2: 8 km, 14 km\nWeek 3: Sun half marathon').url, `${ORIGIN}/plan-check#plan=1kw1a5g12.5w2h8h14w3g21.1rz`)
    const old = {
      '1kw1a5g12.5w2h8h14w3g21.1rz': 'Week 1: Mon 5 km, Sun 12.5 km\nWeek 2: 8 km, 14 km\nWeek 3: Sun 21.1 km race',
      '1mw2b3d4h10z': 'Week 2\nTue 3 mi\nThu 4 mi\nrun 10 mi',
      '1kw1g10w2g20lx16z': 'Week 1: Sun 10 km\nWeek 2: Sun long run 20 km',
      '1kw1g10w2g20tz': 'Week 1: Sun 10 km\nWeek 2: Sun steady run 20 km',
      '1ks20270104w1a5g12w2g13z': '2027-01-04: 5 km\n2027-01-10: 12 km\n2027-01-17: 13 km',
      '1ks1228w1a5g12z': '28 December: 5 km\n3 January: 12 km',
      '1ke0110w1a12w2a13z': 'Week ending,Distance\n10 January,12 km\n17 January,13 km',
    }
    for (const [data, text] of Object.entries(old)) assert.equal(planInLink(`#plan=${data}`).text, text)
    assert.deepEqual(planInLink('#plan=1kw3a5g12.5w5h8z'), { text: 'Week 3: Mon 5 km, Sun 12.5 km\nWeek 5: run 8 km', hash: '#plan=1kw3a5g12.5w5h8z', left: 0, weeks: 3, runs: 3 })
  })

  it('holds the plan as it was written, with the lines the runner put right', () => {
    const text = 'Week 1: Tue 5 km, Sun 12 km\nWeek 2: Sun 20 km\nWeek 3: Sun 10 km'
    const check = buildCheck({ text, longest: '11' })
    assert.equal(check.result.flags.length, 1)
    assert.match(linkOf(check, ORIGIN).url, /w2g20w3/)
    const [tuesday, , , last] = check.rows.map((row) => row.id)
    assert.match(linkFor(text, { edits: { [tuesday]: { off: true }, [last]: { dist: '9' } } }).url, /=1kw1g12w2g20w3g9z$/)
    // Without its first run a plan with dates would count its weeks from another day, and then the answer could differ.
    const dated = '2027-01-04: 5 km\n2027-01-06: 8 km\n2027-01-12: 9 km'
    const first = buildCheck({ text: dated }).rows[0].id
    assert.match(linkFor(dated, { edits: { [first]: { off: true } } }).problem, /^We could not put this plan in a link/)
  })

  it('never holds the longest run, an answer, a name, a number to call or a note', () => {
    const text = [
      '[04/01/2027, 18:02:11] Asha Zanzibar: Week 1: Tue 5 km easy, call me on +91 98765 43210, Sun 12 km',
      '[04/01/2027, 18:03:40] Coach Ravi: Week 2: Tue 5 km, Sun 13 km, my knee hurts',
      '[04/01/2027, 18:05:02] +91 91234 56789: Week 3: Thu 45 min, Sun 14 km',
    ].join('\n')
    const without = linkFor(text)
    for (const more of [{ longest: '9.87', when: null }, { longest: '9.87', when: '21' }, { noRecent: true }]) assert.equal(linkFor(text, more).url, without.url)
    const { text: opened } = planInLink(hashOf(without))
    assert.match(opened, /^Week 1: Tue 5 km, Sun 12 km\nWeek 2: Tue 5 km, Sun 13 km\nWeek 3: Sun 14 km$/)
    assert.equal(without.left, buildCheck({ text }).skipped)
    assert.ok(without.left > 0)
    assert.doesNotMatch(SHARE_TEXT, /\bsafe\b|!/)
  })

  it('is not made while a question about the plan is open, or when it would be too long', () => {
    for (const text of ['', 'hello', 'Week 1: 5, 8, 12', '01/02 5 km\n03/04 8 km', 'Week 1: 16 km\nWeek 2: 17 km\nWeek 3: 24 km']) assert.equal(linkFor(text), null, text)
    const long = Array.from({ length: 50 }, (_, w) => `Week ${w + 1}: ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, d) => `${day} ${10 + d}.25 km, ${day} 5.25 km`).join(', ')}`).join('\n')
    assert.deepEqual(linkFor(long), { problem: 'This plan is too long for a link. Copy its text and send that instead.' })
    // 30 weeks with a run on every day still fit.
    const full = Array.from({ length: 30 }, (_, w) => `Week ${w + 1}: ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, d) => `${day} ${10 + d}.5 km`).join(', ')}`).join('\n')
    assert.ok(linkFor(full).url.length < MAX_LINK)
    // One run with a date and one that lost it by hand: there is no one way to write both.
    const mixed = '2027-01-04: 5 km\n2027-01-10: 12 km'
    assert.match(linkFor(mixed, { edits: { [buildCheck({ text: mixed }).rows[1].id]: { pos: 2 } } }).problem, /^We could not put this plan in a link/)
  })

  it('opens nothing but a whole link of ours', () => {
    assert.equal(planInLink(''), null)
    assert.equal(planInLink('#delete'), null)
    const whole = hashOf(linkFor(EXAMPLE_PLAN))
    assert.ok(planInLink(whole).text)
    for (let end = '#plan='.length; end < whole.length; end++) assert.deepEqual(planInLink(whole.slice(0, end)), { damaged: true }, 'a link that was cut off')
    const bad = [
      '2kw1a5z', '1xw1a5z', '1kw1a5', '1kw1a5zz', '1kw1a5z ', '1kw1z', '1kz', '1kw1i5z', '1kw1a5.z', '1kw1a05z', '1kw1a5.0z', '1kw1a0z', '1kw01a5z',
      '1kw2a5w1a6z', '1kw1a5w1b6z', '1ks20270104w1h5z', '1ks20270231w1a5z', '1ks20271304w1a5z', '1ks20270104w1b5z', '1kw1a5x0z', '1kw1a5x12345z', '1kw1a5lw1b6z', '1kw1a5lw2b6z', '1kw1a5rlz',
      '1kw1a5%0AWeek%202z', '1kw1a5<b>z', 'eJwDAAAAAAE', `1k${'w1a5'.repeat(600)}z`, `1kw1${'a5'.repeat(500000)}z`, '%', '1kw1a5z&plan=1kw1a5z',
    ]
    for (const data of bad) {
      const from = worked()
      assert.deepEqual(planInLink(`#plan=${data}`), { damaged: true }, data.slice(0, 60))
      assert.ok(worked() - from < 500, data.slice(0, 60))
    }
  })

  it('carries the day the plan starts, when the plan says it', () => {
    const WEEKS = 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Tue 6 km, Sun 11 km'
    for (const [words, code, line] of [
      ['Starts Mon 4 Jan', '1kb0104aw1', 'Plan starts Monday 4 January'], ['Starts Mon 4 Jan 2027', '1kb20270104w1', 'Plan starts 4 January 2027'],
      ['Plan starts 4 Jan', '1kb0104w1', 'Plan starts 4 January'],
    ]) {
      const link = linkFor(`${words}\n${WEEKS}`)
      assert.ok(hashOf(link).startsWith(`#plan=${code}`), `${words} ${link.url}`)
      const { text, left } = planInLink(hashOf(link))
      assert.equal(text, `${line}\n${WEEKS}`)
      assert.equal(buildCheck({ text, left }).skipped, left)
    }
    for (const data of ['1kb0230w1a5z', '1kb20270230w1a5z', '1kb1304w1a5z', '1kb20270104aw1a5z', '1kb0104hw1a5z', '1kbw1a5z', '1kb0104s0104w1a5z']) assert.deepEqual(planInLink(`#plan=${data}`), { damaged: true }, data)
    assert.equal(planInLink('#plan=1kw1b5g10w2b6g11z').text, WEEKS, 'a link from before')
  })

  it('text that anybody put together opens as plain weeks or not at all', () => {
    const random = seeded(32)
    const parts = ['w1', 'w2', 'w9', 'w99', 'a5', 'b12.5', 'g21.1r', 'h8', 'h30', 'c0.1', 'd999', 's0229', 's20280229', 'b0104', 'b0104a', 'b20270104', 'e0104', 'r', 'l', 't', 'x3', '.', 'z']
    let opened = 0
    for (let n = 0; n < 4000; n++) {
      const data = `1${random() < 0.5 ? 'k' : 'm'}${random() < 0.2 ? 'b0104a' : ''}${random() < 0.7 ? 'w1' : ''}${Array.from({ length: Math.floor(random() * 7) }, () => parts[Math.floor(random() * parts.length)]).join('')}z`
      const found = planInLink(`#plan=${data}`)
      if (found.damaged) continue
      opened++
      for (const line of found.text.split('\n')) assert.match(line, /^(?:Plan starts (?:Monday )?4 January(?: 2027)?$|Week \d+: |Week \d+$|(?=long run |steady run |run |[MTWFS]\w\w (?:\d|long run |steady run ))|Week ending,Distance$|\d{4}-\d\d-\d\d: |\d+ [A-Z][a-z]+[:,])(?:(?:, |long run |steady run |run |Mon |Tue |Wed |Thu |Fri |Sat |Sun )*[\d.]+ (?:km|mi)(?: race)?)*$/, data)
      assert.equal(hashOf(linkOf(buildCheck(found), ORIGIN)), `#plan=${data}`)
    }
    assert.ok(opened > 100, `${opened} were opened`)
  })
})

describe('sharing on the page', () => {
  let site
  before(async () => { site = await openSite() })
  after(() => site.close())
  const draw = async (props) => (await site.draw('pages/PlanCheck.jsx', answered(VISITOR), props)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const PLAN = 'Week 1: Tue 5 km, Thu 45 min, Sun 12 km\nWeek 2: Sun 13 km'

  it('is offered once the plan is read, and says what the link holds and who can read it', async () => {
    for (const longest of ['', '11']) {
      const words = await draw({ plan: PLAN, longest })
      assert.ok(words.includes('Share this plan'))
      assert.ok(words.includes('Anyone with the link can read the plan.'))
      assert.ok(words.includes('It does not hold your longest run, your answers, names or notes.'))
      assert.ok(words.includes('1 line we could not check is left out of the link.'))
    }
  })

  it('is not offered without a plan, or with a question open', async () => {
    for (const plan of ['', 'Week 1: 5, 8, 12']) assert.doesNotMatch(await draw({ plan, longest: '11' }), /Share this plan/)
  })

  it('the copied check ends with the address of Plan check', () => {
    const check = buildCheck({ text: PLAN, longest: '11' })
    assert.ok(copyText(check, `${ORIGIN}/plan-check`).endsWith(`\n\nCheck a plan: ${ORIGIN}/plan-check`))
    assert.ok(!copyText(check).includes('plan-check'))
  })
})
