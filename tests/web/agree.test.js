import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { ago, effort, makeRun, NOW, weather } from '../engine/helpers.js'
import { answered, openSite } from './draw-page.js'

// The finished pages, drawn for many invented runners, and read the way a person reads them: the sentence at the top,
// the figure that is tinted in it, the flag on the drawing, what a screen reader hears for the drawing, and the rows
// in the numbers drawer. Each test of words passes when every sentence is right. These fail when two right-looking
// parts of one page give different figures for the same thing.

/** A few weeks of runs: `shape` is [days ago within the week, km], repeated from week `from` to week `to`. */
const weeks = (from, to, shape, fields = {}) =>
  Array.from({ length: to - from + 1 }, (_, week) =>
    shape.map(([day, km]) => makeRun({ startAt: ago((from + week) * 7 + day, -3_600_000), distanceM: km * 1000, efforts: km >= 5 ? [effort(5000, 1650)] : [], ...fields })),
  ).flat()
const run = (days, km, fields = {}) => makeRun({ startAt: ago(days, -3_600_000), distanceM: km * 1000, ...fields })
const typedOn = new Date(Date.parse(NOW) - 5 * 86_400_000).toISOString().slice(0, 10)

const HISTORIES = {
  steady: { runs: [run(6, 12.05), ...weeks(0, 12, [[1, 8], [3, 7.6], [5, 10.1]])] },
  new: { runs: [run(2, 3.1), run(5, 2.6)] },
  'back from a break': { runs: [run(3, 5), ...weeks(7, 14, [[1, 8], [3, 7.6], [5, 11]])] },
  'no runs for six weeks': { runs: weeks(7, 14, [[1, 8], [3, 7.6], [5, 11]]) },
  'ran today': { runs: [run(0, 6.4), ...weeks(0, 10, [[2, 8], [4, 7.5], [6, 11.3]])] },
  'longest run yesterday': { runs: [run(1, 16.4), ...weeks(0, 10, [[3, 8], [5, 7.5], [6, 11.3]])] },
  'typed longest run only': { runs: [], profile: { declaredLongestKm: 9.2, declaredLongestAt: typedOn } },
  'held-back recording': { runs: [run(2, 6, { pace: 450 }), run(5, 10, { pace: 262 }), run(8, 7, { pace: 455 }), run(12, 6.5, { pace: 448 })] },
  'ultra runner': { runs: [run(9, 62.3, { pace: 420 }), ...weeks(0, 12, [[1, 15], [3, 12], [5, 28], [6, 10]], { pace: 380 })], profile: { goalDistanceM: 42195 } },
  '2 km runner': { runs: weeks(0, 10, [[1, 1.8], [3, 2.04], [5, 1.5]], { pace: 420 }) },
  'run-walker': { runs: weeks(0, 10, [[1, 5], [3, 4.5], [5, 6.5]], { pace: 655 }) },
  'race soon': { runs: weeks(0, 12, [[1, 9], [2, 6], [4, 8], [6, 18.2]]), profile: { goalDistanceM: 21097.5, pastInjuries: ['knee'] } },
  'hot week': { runs: [...weeks(0, 0, [[1, 8], [3, 7.5], [5, 11]], { weather: weather(31) }), ...weeks(1, 10, [[1, 8], [3, 7.5], [5, 11]], { weather: weather(14) })] },
}

const told = (days, pain, area = 'knee', extra = {}) => ({ id: `c${days}-${pain}`, userId: 'user-1', runId: null, at: ago(days, -1_800_000), pain, area, side: 'left', effort: null, note: null, clearedAt: null, ...extra })
const gone = (days) => ({ ...told(days, 0, null), side: null })
const REPORTS = {
  nothing: [],
  'a little pain today': [told(0, 1)],
  'a little pain 9 days ago': [told(9, 1)],
  'a little pain 16 days ago': [told(16, 1)],
  'sore yesterday': [told(1, 2, 'calf')],
  'sore 9 days ago': [told(9, 2, 'calf')],
  'sore 16 days ago': [told(16, 2, 'calf')],
  'sore 9 days ago, gone since': [told(9, 2, 'calf'), gone(1)],
  'sore 16 days ago, gone since': [told(16, 2, 'calf'), gone(5)],
  'made me stop today': [told(0, 3, 'shin')],
  'made me stop 16 days ago': [told(16, 3, 'shin')],
  'made me stop 16 days ago, gone since': [told(16, 3, 'shin'), gone(2)],
  'pain on three days': [told(12, 1), told(7, 1), told(2, 1)],
  'no pain on the day of a stop': [told(0, 3, 'shin'), { ...told(0, 0, null), id: 'none', at: ago(0, -600_000), side: null }],
  'chest pain': [told(0, 0, 'chest', { side: null })],
  'cleared by a doctor': [told(2, 0, 'chest', { side: null, clearedAt: ago(1) })],
}

const SPACE = /\u00a0/g
const words = (html) => html.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, '').replace(SPACE, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').trim()
const one = (html, pattern) => {
  const found = pattern.exec(html)
  return found ? words(found[1]) : null
}
const kms = (text) => (text ?? '').match(/\d+(?:\.\d+)? km/g) ?? []
const km = (text) => Number(/[\d.]+/.exec(text)[0])

/** What the answer card of a page shows, part by part. */
function read(html) {
  const card = /<section class="card answer">.*?<\/section>/s.exec(html)?.[0] ?? ''
  const lane = /<figure class="(lane[^"]*)">.*?<\/figure>/s.exec(card)
  const range = /<figure class="range">.*?<\/figure>/s.exec(card)
  const flag = /<svg class="lane-flag".*?<text[^>]*>(.*?)<tspan>(.*?)<\/tspan>/s.exec((lane ?? range)?.[0] ?? '')
  return {
    headline: one(card, /<h[12] class="voice[^"]*">(.*?)<\/h[12]>/s),
    tinted: one(card, /<mark role="none">(.*?)<\/mark>/s),
    hasLane: Boolean(lane),
    flag: flag ? { label: words(flag[1]), value: words(flag[2]) } : null,
    heard: one((lane ?? range)?.[0] ?? '', /<figcaption class="visually-hidden">(.*?)<\/figcaption>/s),
    seen: [...((lane ?? range)?.[0] ?? '').matchAll(/<b>(.*?)<\/b>/g)].map(([, text]) => words(text)),
    drawer: Object.fromEntries([...card.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, name, value]) => [words(name), words(value)])),
    dots: /<span class="sure-marks"/.test(card) ? 4 - (/<span class="sure-marks" aria-hidden="true">(.*?)<\/span><p>/s.exec(card)[1].split('class="off"').length - 1) : null,
    sure: one(card, /<div class="sure">.*?<p>(.*?)<\/p>/s),
    hasPlanBox: card.includes('What does your plan say today?'),
    isOver: lane ? lane[1] === 'lane over' : null,
    ringOver: card.includes('class="swatch ring over"'),
    verdict: one(card, /<div class="verdict(?: over)?">(.*?)<\/div>/s),
    verdictOver: /<div class="verdict( over)?">/.exec(card)?.[1] === ' over',
    text: words(card),
  }
}

// Which row of the drawer holds the figure on the flag.
const ROW = { Limit: 'Guide for today', 'Short today': 'Short for you today', 'Plus 10%': 'Longest run plus 10%' }
// Past a marathon the longest run plus 10% is a sum. No part of the page may call it any of these.
const A_LIMIT = /sensible|\blimit\b|Guide for today|today's guide/i
const MARATHON_KM = 42.2
const DAY = 86_400_000
// The only headlines with a distance that is not today's: how far the runner already ran, or their longest run when it is under 1 km.
const OTHER_FIGURE = /^You already ran|^Start gently today/

describe('the finished pages agree with themselves', () => {
  let site
  const states = []
  before(async () => {
    site = await openSite('UTC')
    const [engine, { keys }] = await Promise.all([import('../../shared/engine/index.js'), import('../../src/lib/keys.js')])
    for (const [history, { runs, profile = {} }] of Object.entries(HISTORIES)) {
      for (const [report, checkIns] of Object.entries(REPORTS)) {
        const given = { runs, checkIns, profile, nowIso: NOW }
        const pain = engine.painPattern(given)
        const stop = pain.status === 'stop' ? { headline: pain.headline, detail: pain.detail, checkInIds: pain.checkInIds ?? [] } : null
        const me = { user: { id: 'user-1', displayName: 'Sam', isDemo: false, profile }, connections: [], consents: { storage: true, ai: false, adult: true }, needsConsent: [], notices: [], onboarded: true, stop }
        const safe = engine.safeDistance(given)
        const plan = engine.simplePlan(given)
        // The Race page opens on the runner's goal, or on 5 km.
        const distanceM = profile.goalDistanceM ?? 5000
        const race = engine.raceRange({ ...given, distanceM })
        const client = answered([
          [keys.me, me],
          [keys.stop, { stop }],
          [keys.today(null), { safe, weekly: engine.weeklyAction(given), pain, lastRun: null, sync: { lastSyncAt: NOW } }],
          [keys.plan, { plan }],
          [keys.race(distanceM), { race, history: { items: [], hits: 0, total: 0 } }],
        ])
        const [today, planPage, racePage] = await Promise.all(['Today', 'Plan', 'Race'].map((name) => site.draw(`pages/${name}.jsx`, client)))
        // The same page with a distance in the plan box: around today's figure, far past it, and around a marathon.
        const edge = safe.shortKm ?? safe.limitKm
        const typed = []
        for (const km of safe.limitKm && !safe.rest ? new Set([edge - 0.1, edge + 0.1, safe.limitKm + 0.1, floor1(safe.limitKm * 1.5), MARATHON_KM, 42.3].map(floor1)) : []) {
          if (!(km > 0)) continue
          const checked = answered([
            [keys.me, me],
            [keys.stop, { stop }],
            [keys.today(null), client.getQueryData(keys.today(null))],
            [keys.today(km), { ...client.getQueryData(keys.today(null)), safe: engine.safeDistance({ ...given, plannedKm: km }) }],
          ])
          typed.push({ km, page: read(await site.draw('pages/Today.jsx', checked, { plan: String(km) })) })
        }
        const listed = runs.filter((r) => Date.parse(NOW) - Date.parse(r.startAt) < 30 * DAY).length
        states.push({ name: `${history}, ${report}`, safe, race, listed, typed, today: read(today), todayPage: words(today), plan: planPage, racePage: read(racePage) })
      }
    }
  })
  after(() => site.close())

  it('covers every kind of answer', () => {
    assert.equal(states.length, Object.keys(HISTORIES).length * Object.keys(REPORTS).length)
    const count = (test) => states.filter(test).length
    assert.ok(count(({ today }) => today.flag?.label === 'Limit') >= 40, 'a limit')
    assert.ok(count(({ today }) => today.flag?.label === 'Short today') >= 20, 'a short run')
    assert.ok(count(({ safe }) => safe.rest && safe.status !== 'stop') >= 20, 'rest')
    assert.ok(count(({ safe }) => safe.status === 'stop') >= 10, 'a stop')
    assert.ok(count(({ safe }) => safe.status === 'returning') >= 5, 'back after a break, with no distance')
  })

  it('Today: the sentence, the flag on the drawing and the drawer give one figure for today', () => {
    for (const { name, today } of states) {
      if (!today.hasLane) continue
      const { flag, drawer, headline, tinted, heard, seen } = today
      assert.ok(ROW[flag.label], `${name}: a flag we do not know, "${flag.label}"`)
      assert.equal(flag.value, drawer[ROW[flag.label]], `${name}: the flag says "${flag.label} ${flag.value}", the drawer says ${JSON.stringify(drawer)}`)
      // While something hurts the drawer has a short run, and then the drawing must show that one and not the limit.
      if (drawer[ROW['Short today']]) assert.equal(flag.label, 'Short today', `${name}: "${headline}" above a flag that says ${flag.label} ${flag.value}`)
      if (flag.label === 'Plus 10%') {
        assert.equal(tinted, null, `${name}: a sum that is tinted like a limit, in "${headline}"`)
        assert.ok(kms(headline).includes(flag.value), `${name}: "${headline}" beside a flag that says ${flag.value}`)
      } else if (!OTHER_FIGURE.test(headline)) {
        assert.equal(tinted, flag.value, `${name}: "${headline}" tints ${tinted}, the flag says ${flag.label} ${flag.value}`)
        assert.deepEqual(kms(headline), [flag.value], `${name}: "${headline}" beside a flag that says ${flag.value}`)
      }
      // What a screen reader hears for the drawing is what the drawing shows.
      assert.ok(heard.includes(`${flag.label} ${flag.value}.`), `${name}: heard "${heard}", seen "${flag.label} ${flag.value}"`)
      assert.deepEqual(kms(heard).sort(), [flag.value, ...seen.flatMap(kms)].sort(), `${name}: heard "${heard}", seen ${flag.value} and ${seen}`)
      if (seen.length) assert.equal(seen[0], drawer['Longest run in the last 30 days'], `${name}: longest lately`)
    }
  })

  it('Today: an answer not to run shows no distance, no drawing and no box for a plan', () => {
    for (const { name, safe, today, todayPage } of states) {
      if (!safe.rest) continue
      assert.equal(today.hasLane, false, `${name}: a drawing under "${today.headline}"`)
      assert.equal(today.tinted, null, `${name}: a tinted figure in "${today.headline}"`)
      assert.deepEqual(kms(today.headline), [], name)
      assert.equal(today.hasPlanBox, false, name)
      // And there is a way to say how it is, except on the day itself, when an answer would not count yet.
      if (safe.status !== 'stop') assert.equal(todayPage.includes('Tell us how it is now'), !/tomorrow/.test(safe.detail), name)
      assert.equal(drawerNames(today).includes('Guide for today'), false, `${name}: "Guide for today" under "${today.headline}"`)
    }
  })

  it('past a marathon, Today and the plan give the sum as a sum, and no run longer than a marathon', () => {
    let past = 0
    for (const { name, safe, today, todayPage, plan } of states) {
      if (!safe.beyond || safe.rest) continue
      past += 1
      if (!safe.shortKm) assert.equal(today.flag.label, 'Plus 10%', `${name}: ${today.flag.label} ${today.flag.value} under "${today.headline}"`)
      assert.equal(today.drawer['Longest run plus 10%'], `${safe.limitKm.toFixed(1)} km`, name)
      assert.match(today.text, /It says nothing about distances past a marathon\./, name)
      if (!/You reported|break|days ago|how soon/.test(today.headline)) assert.match(today.headline, /This guide cannot say if that is safe\.$|the 10% guide gives/, name)
      for (const [where, text] of [['Today', todayPage], ['Plan', words(plan)]]) {
        assert.doesNotMatch(text.replace(/and inside \d|the limit is your longest/g, ''), /sensible|Guide for today|today's guide/, `${name}, ${where}`)
      }
      const days = [...plan.matchAll(/<span class="plan-km">(.*?)<\/span>/g)].map(([, text]) => km(words(text)))
      assert.ok(days.every((day) => day <= MARATHON_KM), `${name}: the plan has ${Math.max(...days)} km`)
    }
    assert.ok(past >= 7, `${past} states`)
  })

  it('Today with a distance typed: the ring, the box under the field and their words say the same of it', () => {
    let drawn = 0
    let unjudged = 0
    for (const { name, safe, typed } of states) {
      for (const { km: typedKm, page } of typed) {
        const where = `${name}, plan ${typedKm} km: "${page.verdict}" under ${page.flag.label} ${page.flag.value}`
        drawn += 1
        assert.ok(page.verdict, where)
        assert.equal(page.verdictOver, page.isOver, `${where}: the box is ${page.verdictOver ? 'clay' : 'green'}, the drawing is ${page.isOver ? 'clay' : 'green'}`)
        assert.equal(page.ringOver, page.isOver, where)
        assert.equal(/, past /.test(page.heard), page.isOver, `${where}: heard "${page.heard}"`)
        assert.ok(page.heard.includes(`Plan ${typedKm.toFixed(1)} km`), `${where}: heard "${page.heard}"`)
        const past = typedKm > km(page.flag.value)
        if (!(safe.beyond && typedKm > MARATHON_KM)) assert.equal(page.isOver, past, where)
        if (/too far|Past the limit|a bit far|a big jump|more than double|far past/.test(page.verdict)) assert.equal(page.isOver, true, where)
        if (/Inside the limit|is short for you|is inside the limit|No longer than a marathon/.test(page.verdict)) assert.equal(page.isOver, false, where)
        if (safe.beyond) {
          assert.doesNotMatch(page.verdict.replace('is inside the limit, but keep it easy', ''), A_LIMIT, where)
          const cannot = /This guide cannot judge a run this long\./.test(page.verdict)
          if (!safe.shortKm && !/You reported/.test(page.verdict)) assert.equal(cannot, typedKm > MARATHON_KM, where)
          unjudged += cannot ? 1 : 0
        }
      }
    }
    assert.ok(drawn >= 400 && unjudged >= 5, `${drawn} pages, ${unjudged} past a marathon`)
  })

  it('Today counts runs as the list of runs does, or says how many of them it used', () => {
    let partly = 0
    for (const { name, today, todayPage, listed } of states) {
      const used = /This uses (\d+) (?:of your (\d+) )?runs? from the last 30 days/.exec(today.sure ?? '')
      if (used) assert.equal(Number(used[2] ?? used[1]), listed, `${name}: "${today.sure}", and the list of runs has ${listed}`)
      if (used?.[2]) partly += 1
      const weeks = /(?:You recorded|We counted) (\d+) (?:of your (\d+) )?runs? (?:in|from) the last 4 weeks/.exec(todayPage)
      if (weeks && used) assert.equal(Boolean(weeks[2]), Boolean(used[2]), `${name}: "${weeks[0]}" beside "${today.sure}"`)
    }
    assert.ok(partly >= 5, `${partly} states with a recording left out`)
  })

  it('Plan: no day goes past the figure on Today, and it rests when Today says not to run', () => {
    for (const { name, safe, today, plan } of states) {
      const days = [...plan.matchAll(/<span class="plan-km">(.*?)<\/span>/g)].map(([, text]) => km(words(text)))
      if (safe.rest) assert.deepEqual(days, [], `${name}: Today says "${today.headline}", the plan has runs of ${days} km`)
      if (today.flag && days.length) assert.ok(Math.max(...days) <= km(today.flag.value), `${name}: Today's flag says ${today.flag.value}, the plan has ${Math.max(...days)} km`)
    }
  })

  it('Race: the sentence, the band and the drawer give one range', () => {
    let drawn = 0
    for (const { name, race, racePage } of states) {
      if (race.status !== 'ok') {
        assert.equal(racePage.heard, null, `${name}: a band without a range`)
        continue
      }
      drawn += 1
      const { drawer, heard, tinted, seen, flag } = racePage
      assert.equal(tinted, `${drawer['Fast end']} to ${drawer['Slow end']}`, name)
      assert.deepEqual(seen, [drawer['Fast end'], drawer['Slow end']], name)
      assert.equal(flag.value, drawer['Most likely'], name)
      assert.equal(heard, `Fast end ${drawer['Fast end']}, likely ${drawer['Most likely']}, slow end ${drawer['Slow end']}.`, name)
    }
    assert.ok(drawn >= 60, `${drawn} ranges`)
  })

  describe('the front page', () => {
    const LONGEST = ['0.5', '5', '38', '38.5', '42.2', '100', '250']
    const signedOut = { user: null, demoAvailable: true, linkingOpen: false }
    let keys
    const front = async (props, me = signedOut) => {
      keys ??= (await import('../../src/lib/keys.js')).keys
      // The page asks the browser where the visitor came from. Here there is no browser, and nobody came from anywhere.
      globalThis.document = { referrer: '' }
      const html = await site.draw('pages/Landing.jsx', answered([[keys.me, me], [keys.stop, { stop: me.stop ?? null }]]), props)
      delete globalThis.document
      return { html, title: one(html, /<h1 class="display">(.*?)<\/h1>/s), ...read(html) }
    }

    it('with typed numbers: the title, the sentence, the flag, the box and the drawer say the same', async () => {
      let past = 0
      for (const longest of LONGEST) {
        const limit = Math.floor(Number(longest) * 11) / 10
        for (const plan of ['', 'abc', '8,5', '14', String(limit), String(floor1(limit + 0.1)), '42.2', '42.3', '300']) {
          // Over 60 km it was asked about, and they said that it was one run.
          const page = await front({ longest, plan, sure: [Number(longest)] })
          const where = `longest ${longest}, plan "${plan}": "${page.headline}"`
          const beyond = limit > MARATHON_KM
          const typedKm = /^[\d.,]+$/.test(plan) ? Number(plan.replace(',', '.')) : null
          assert.equal(page.flag.value, `${limit.toFixed(1)} km`, where)
          assert.equal(page.flag.label, beyond ? 'Plus 10%' : 'Limit', where)
          assert.equal(page.drawer[ROW[page.flag.label]], page.flag.value, `${where}: ${JSON.stringify(page.drawer)}`)
          assert.ok(kms(page.headline).includes(Number(longest) < 1 ? `${longest} km` : page.flag.value), where)
          if (beyond) {
            past += 1
            assert.equal(page.tinted, null, where)
            assert.match(page.headline, /This guide cannot say if that is safe\.$/, where)
            assert.doesNotMatch(`${page.headline} ${page.verdict} ${page.heard} ${JSON.stringify(page.drawer)}`, A_LIMIT, where)
          }
          // The title names a plan only when there is one in the box, and then the one in the box.
          if (typedKm === null) {
            assert.equal(page.title, 'Your plan says how far. Is that too far today?', where)
            assert.equal(page.verdictOver, false, where)
            assert.doesNotMatch(page.heard, /Plan/, where)
            continue
          }
          assert.equal(page.title, `Your plan says ${typedKm} km. Is that too far today?`, where)
          assert.ok(page.heard.includes(`Plan ${typedKm.toFixed(1)} km`), `${where}: heard "${page.heard}"`)
          assert.equal(page.verdictOver, page.isOver, `${where}: "${page.verdict}"`)
          assert.equal(/, past /.test(page.heard), page.isOver, `${where}: heard "${page.heard}"`)
          // "Cannot judge a run this long" is for a plan past a marathon, and for no other.
          assert.equal(/cannot judge a run this long/.test(page.verdict), beyond && typedKm > MARATHON_KM, `${where}: "${page.verdict}"`)
          if (beyond && typedKm <= MARATHON_KM) assert.match(page.verdict, /^No longer than a marathon: (?:\d+% (?:shorter|longer) than|the same as) your longest recent run\.$/, where)
          if (!beyond) assert.equal(page.isOver, typedKm > limit, `${where}: "${page.verdict}"`)
        }
      }
      assert.ok(past >= 30, `${past} past a marathon`)
    })

    it('for a runner who is stopped: the notice, and no distance, run or race time under it', async () => {
      const stop = { headline: 'Stop running and get medical help now.', detail: 'Call your local emergency number if you have chest pain, trouble breathing or feel faint.', checkInIds: ['c1'] }
      const me = { user: { id: 'user-1', displayName: 'Sam', isDemo: false, profile: {} }, connections: [], consents: {}, needsConsent: [], notices: [], onboarded: true, stop }
      const page = await front({}, me)
      const text = words(page.html)
      assert.match(text, /Stop running and get medical help now\./)
      assert.equal(page.title, 'Your plan says how far. Is that too far today?')
      assert.doesNotMatch(page.html, /<figure|class="card answer"|class="examples"/)
      assert.doesNotMatch(text, /\d[\d.]* km\b|\d:\d\d|°C|How far today\?|honestly race|Why did yesterday/)
      // The same page for the same runner without the stop has all of it.
      const open = words((await front({}, { ...me, stop: null })).html)
      assert.match(open, /How far today\?.*Why did yesterday.*What time can you honestly race\?/s)
    })
  })

  it('the marks beside "how sure" say what the words say', () => {
    const DOTS = [[/we are fairly sure/i, 3], [/we are (?:only )?moderately sure/i, 2], [/we are not very sure|rough guide/i, 1]]
    let read = 0
    for (const { name, today, racePage } of states) {
      for (const page of [today, racePage]) {
        if (!page.sure) continue
        const dots = DOTS.find(([said]) => said.test(page.sure))?.[1]
        assert.equal(page.dots, dots, `${name}: ${page.dots} marks beside "${page.sure}"`)
        read += 1
      }
    }
    assert.ok(read >= 100, `${read} sentences`)
  })
})

const drawerNames = (page) => Object.keys(page.drawer)
const floor1 = (value) => Math.round(value * 10) / 10
