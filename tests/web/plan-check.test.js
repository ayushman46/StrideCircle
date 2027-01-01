import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { buildCheck, copyText, EXAMPLE_LONGEST, EXAMPLE_PLAN, headlineOf, parseDist, showDist } from '../../src/lib/plancheck.js'
import { answered, openSite } from './draw-page.js'

// The finished page, drawn for invented plans and read the way a person reads it: the sentence at the top, the
// drawing as a screen reader hears it, the lists under it, and the text the Copy button gives. Each is made from the
// same result; these tests fail when two of them give different figures for the same run.

const VISITOR = [[['me'], { user: null, demoAvailable: true }]]
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\u00a0/g, ' ')
const all = (html, pattern) => [...html.matchAll(pattern)].map((match) => text(match[1]))
const plain = (words) => words.replace(/\u00a0/g, ' ')

/** What the page says, part by part. */
function read(html) {
  const section = (title) => {
    const at = html.indexOf(`<h3 class="title">${title}</h3>`)
    return at < 0 ? [] : all(html.slice(at, html.indexOf('</section>', at)), /<li>(.*?)<\/li>/g)
  }
  const fitAt = html.indexOf('What would fit</p>')
  return {
    headline: all(html, /<h2 class="voice second"[^>]*>(.*?)<\/h2>/g)[0],
    basis: all(html, /<div class="answer-body"><p>(.*?)<\/p>/g)[0],
    weeks: all(html, /<span class="visually-hidden">(Week \d+: (?:longest run|no run).*?)<\/span>/g),
    bars: all(html, /<span class="week-dist"[^>]*>(.*?)<\/span>/g),
    flags: section('Past the guide'),
    race: [...section('The race'), ...section('The last run')],
    beyond: section('Past a marathon'),
    fit: fitAt < 0 ? [] : all(html.slice(fitAt, html.indexOf('</section>', fitAt)), /<li>(.*?)<\/li>/g),
    rows: all(html, /<p class="read-as"><b>(.*?)<\/b>/g),
  }
}

const PLANS = {
  example: { plan: EXAMPLE_PLAN, longest: EXAMPLE_LONGEST },
  'nothing past the guide': { plan: 'Week 1: 5 km, 8 km, 10 km\nWeek 2: 5 km, 8 km, 11 km\nWeek 3: 5 km, 8 km, 12 km\nWeek 4: 6 km', longest: '10' },
  'a race that is a jump': { plan: 'Week 1: Tue 8 km, Sun 16 km\nWeek 2: Tue 8 km, Sun 17 km\nWeek 3: Tue 5 km, Sun half marathon', longest: '15' },
  'a last run that is a jump': { plan: 'Mon 5 km\nSun 12 km\nMon 5 km\nSun 20 km', longest: '11,5' },
  miles: { plan: 'Week 1: 3 mi, 5 mi, 8 mi\nWeek 2: 3 mi, 5 mi, 10 mi\nWeek 3: 3 mi, 13 miles\nWeek 4: 4 mi', longest: '8' },
  'an ultra runner': { plan: 'Week 1: Sat 35 km, Sun 20 km\nWeek 2: Sat 45 km, Sun 20 km\nWeek 3: Sat 50 km\nWeek 4: Sat 80 km\nWeek 5: Sun 10 km', longest: '32' },
  'an ultra with nothing past the guide': { plan: 'W1: Sat 40k, Sun 25k\nW2: Sat 45k\nW3: Sat 30k\nW4: Sat 100k race', longest: '38' },
  'three runs past the guide': { plan: 'Week 1: 14 km long\nWeek 2: 18 km long\nWeek 3: 25 km long\nWeek 4: 40 km long\nWeek 5: 20 km long', longest: '10' },
  'after a break': { plan: 'Week 1: Mon 3 km, Thu 4 km, Sun 6 km\nWeek 2: Mon 4 km, Sun 5 km', noRecent: true },
  'one run twice as long': { plan: 'Mon 5 km\nWed 25 km\nFri 5 km', longest: '10' },
}
const BANNED = /\b(?:safe|unsafe|safely|injury-free|approved|dangerous|certif\w*|guarantee\w*)\b/i

describe('the plan check page: one set of figures', () => {
  let site
  before(async () => { site = await openSite() })
  after(() => site.close())
  const draw = (props, entries = VISITOR) => site.draw('pages/PlanCheck.jsx', answered(entries), props)

  for (const [name, props] of Object.entries(PLANS)) {
    it(`${name}: headline, drawing, lists and copied text agree`, async () => {
      const html = await draw(props)
      const page = read(html)
      const check = buildCheck({ text: props.plan, longest: props.longest ?? '', noRecent: Boolean(props.noRecent) })
      const { result, unit } = check
      const copied = copyText(check)
      assert.ok(result, 'the plan is checked')

      assert.equal(page.headline, plain(headlineOf(result, check.skipped)))
      assert.ok(copied.includes(headlineOf(result, check.skipped)), 'the copied text opens with the same sentence')
      assert.ok(copied.includes(check.basis) && page.basis === plain(check.basis))

      // The number in the headline is the number of lines in the list, and its week is the first line's.
      const said = /^(\d+) runs? in this plan/.exec(page.headline)
      assert.equal(said ? Number(said[1]) : 0, page.flags.length)
      if (said) assert.ok(page.flags[0].startsWith(`Week ${/week (\d+)\.$/.exec(page.headline)[1]}`), page.flags[0])
      else assert.match(page.headline, /^No run /)
      const far = /But (\d+) runs? (?:is|are) past a marathon/.exec(page.headline)
      if (far || (!said && !page.race.length)) assert.equal(far ? Number(far[1]) : 0, page.beyond.length)

      // Every line on the page is in the copied text, word for word.
      for (const line of [...page.flags, ...page.race, ...page.beyond, ...page.fit]) assert.ok(copied.includes(line), `copied: ${line}`)
      assert.equal(copied.split('Past the guide:\n')[1]?.split('\n\n')[0].split('\n').length ?? 0, page.flags.length)

      // The drawing: one bar for each week, the same figure on the bar and in its words, and the flagged weeks say so.
      assert.equal(page.weeks.length, result.weeks.length)
      assert.equal(page.bars.length, result.weeks.length)
      result.weeks.forEach(({ week, run }, i) => {
        if (!run) return assert.equal(page.bars[i], 'No run')
        assert.equal(page.bars[i], showDist(run.dist, unit))
        assert.ok(page.weeks[i].startsWith(`Week ${week}: longest run ${showDist(run.dist, unit)}`), page.weeks[i])
        assert.equal(page.weeks[i].includes('Past the guide'), run.state === 'past', page.weeks[i])
        if (run.state === 'past') assert.ok(page.weeks[i].includes(`guide ${showDist(run.guide, unit)}`))
      })
      for (const run of result.flags) {
        const line = page.flags.find((words) => words.includes(`Week ${run.week}`) && words.includes(showDist(run.dist, unit)))
        assert.ok(line, `a line for week ${run.week}`)
        assert.ok(line.includes(`would be ${showDist(run.before, unit)}`), line)
        assert.ok(page.weeks.some((words) => words.startsWith(`Week ${run.week}:`) && words.includes('Past the guide')), `week ${run.week} is clay`)
        // What would fit brings it down to the guide the drawing shows for it.
        assert.ok(page.fit.some((words) => words.startsWith(`Week ${run.week}`) && words.includes(`in place of ${showDist(run.dist, unit)}`)))
      }
      for (const run of result.fit.changes) assert.ok(run.fit < run.dist && run.fit === run.fitGuide)

      // How the plan was read: every run that was checked is a row, with the same distance.
      for (const run of result.runs) assert.ok(page.rows.some((row) => row.includes(showDist(run.dist, unit))), `a row for ${run.dist}`)

      // The words that must be there, and the ones that never are.
      const words = text(html)
      for (const must of ['It found a link, not a cause', 'Not checked: speed work, hills, rest days, past injuries and pain.', '5,205 runners', 'Nothing you type here is saved or sent.', 'If something hurts, do not go by this page.']) {
        assert.ok(words.includes(must), must)
        if (!must.startsWith('Nothing') && !must.startsWith('If something')) assert.ok(copied.includes(must), `copied: ${must}`)
      }
      assert.doesNotMatch(words.replace('Nothing you type here is saved or sent.', ''), BANNED)
      assert.doesNotMatch(copied, BANNED)
      assert.doesNotMatch(html, /\sstyle=|<style/)
      if (unit === 'mi') assert.doesNotMatch(`${page.headline} ${page.flags.join(' ')} ${page.fit.join(' ')} ${page.weeks.join(' ')} ${copied.split('The guide:')[0]}`, /\d km\b/)
    })
  }

  it('the exact sentences at the top', async () => {
    const headline = async (props) => read(await draw(props)).headline
    assert.equal(await headline(PLANS.example), '2 runs in this plan jump too far. The first is in week 6.')
    assert.equal(await headline(PLANS['nothing past the guide']), 'No run in this plan jumps past the guide.')
    assert.equal(await headline(PLANS['a race that is a jump']), 'No run before the race jumps past the guide. The race itself does.')
    assert.equal(await headline(PLANS['a last run that is a jump']), 'No run before the last one jumps past the guide. The last run does.')
    assert.equal(await headline(PLANS['an ultra with nothing past the guide']), 'No run in this plan jumps past the guide. But 2 runs are past a marathon, where it cannot judge.')
    assert.equal(await headline(PLANS['one run twice as long']), '1 run in this plan jumps too far. It is in week 1.')
    assert.equal(await headline({ plan: 'Week 1: 5, 8, 12', longest: '10' }), 'Are the distances in kilometres or miles?')
    assert.equal(await headline({ plan: '01/02 5 km\n03/04 8 km', longest: '10' }), 'Which comes first in the dates, the day or the month?')
    assert.equal(await headline({ plan: 'Week 1: 5 km, 8 km' }), 'One more number: your longest run in the past 30 days.')
    assert.equal(await headline({ plan: 'hello, I like running', longest: '10' }), 'We could not find a distance in this text.')
  })

  it('one distance beside each week is asked about: the longest run, or all of the week', async () => {
    const plan = 'Week 1: 40 km\nWeek 2: 44 km\nWeek 3: 60 km\nWeek 4: 30 km'
    const html = await draw({ plan, longest: '12' })
    assert.equal(read(html).headline, 'Is that the longest run of each week, or its total?')
    assert.ok(text(html).includes('What is the distance beside each week?'))
    assert.doesNotMatch(text(html), /in this plan jumps?/)
    const total = buildCheck({ text: plan, longest: '12', beside: 'total' })
    assert.deepEqual([total.waitsFor, total.result, total.skipped], ['totals', null, 4])
    assert.equal(buildCheck({ text: plan, longest: '39', beside: 'longest' }).result.runs.length, 4)
  })

  it('“m” is asked about, and lines that were not read are never called fine', async () => {
    const plan = 'Week 1: Tue 3 m run, Sat 5 m run\nWeek 2: Tue 3 m run, Sat 9 m run\nWeek 3: Sun 10k race'
    assert.equal(read(await draw({ plan, longest: '5' })).headline, 'Does “m” mean miles here?')
    const miles = buildCheck({ text: plan, longest: '5', m: 'miles' })
    assert.deepEqual([miles.unit, miles.skipped, miles.headline], ['mi', 0, '1 run in this plan jumps too far. It is in week 2.'])
    assert.ok(copyText(miles).includes('9.0 mi'))
    const minutes = buildCheck({ text: plan, longest: '9.5', m: 'minutes' })
    assert.deepEqual([minutes.skipped, minutes.headline], [4, 'No run that we could read in this plan jumps past the guide.'])
    // A day with something else on it still has a run in it.
    assert.equal(buildCheck({ text: 'Mon 2 m run + strength\nSun 6 mi', longest: '6' }).waitsFor, 'm')
    // Repeats in metres are no reason to ask.
    assert.equal(buildCheck({ text: 'Tue 6 x 400 m, Sun 8 km', longest: '8' }).waitsFor, null)
  })

  it('a race is named on its own line and is not called a mistake', async () => {
    const page = read(await draw(PLANS['a race that is a jump']))
    assert.deepEqual(page.flags, [])
    assert.deepEqual(page.race, [
      'Week 3, Sunday is the race: 21.1 km. Your longest in the 30 days before it would be 17.0 km, so the race is 24% longer. That is not a mistake in the plan, but it is a jump you should know about.',
    ])
  })

  it('a flagged run is said with its size, and a run over twice as long in times', async () => {
    assert.deepEqual(read(await draw(PLANS.example)).flags, [
      'Week 6, Sunday: 16.0 km. Your longest in the 30 days before it would be 14.0 km, so this is 14% longer.',
      'Week 8, Sunday: 20.0 km. Your longest in the 30 days before it would be 17.0 km, so this is 18% longer.',
    ])
    assert.deepEqual(read(await draw(PLANS['one run twice as long'])).flags, [
      'Week 1, Wednesday: 25.0 km. Your longest in the 30 days before it would be 10.0 km, so this is 2.5 times as long.',
    ])
  })

  it('what would fit says what it costs: the longest run and the race', async () => {
    const html = text(await draw(PLANS.example))
    assert.ok(html.includes('The longest run before the race would then be 18.5 km, not 20.0 km: 1.5 km shorter.'))
    assert.ok(html.includes('The race stays 21.1 km. The guide on that day would then be 20.3 km, so it would be 0.8 km past the guide.'))
    assert.ok(html.includes('No run is made longer and none is added.'))
  })

  it('past a marathon nothing is judged, and the page says why', async () => {
    const html = await draw(PLANS['an ultra runner'])
    const page = read(html)
    assert.deepEqual(page.beyond, ['Week 3, Saturday: 50.0 km. This guide cannot judge a run this long.', 'Week 4, Saturday: 80.0 km. This guide cannot judge a run this long.'])
    assert.ok(text(html).includes('It says nothing about distances past a marathon.'))
    // 45 km after 35 km: the longest run plus 10% is still under a marathon, so this one is compared like any other, as on Today.
    assert.deepEqual(page.flags, ['Week 2, Saturday: 45.0 km. Your longest in the 30 days before it would be 35.0 km, so this is 29% longer.'])
    assert.ok(page.weeks.some((words) => words.includes('past a marathon. Not judged.')))
  })

  it('after a break the first run is not judged, and the runner is told to start short', async () => {
    const html = text(await draw(PLANS['after a break']))
    assert.ok(html.includes('Week 1, Monday: 3.0 km. There is no run in the 30 days before it, so the guide has nothing to compare it with.'))
    assert.ok(html.includes('After a break, begin with a short, easy run and build from there.'))
    assert.ok(html.includes('No run in the 30 days before the plan.'))
  })

  it('lines that were not read are listed with the reason, never guessed', async () => {
    const html = text(await draw(PLANS.example))
    for (const why of ['Not checked. Repeats with no total distance.', 'Not checked. A time, not a distance.', 'Not checked. No distance found.']) assert.ok(html.includes(why), why)
    assert.ok(html.includes('27 runs read, 3 lines not checked'))
    assert.ok(html.includes('A range: we took the longer end.'))
  })

  it('a runner who is stopped gets the notice and no distance', async () => {
    const stop = { headline: 'Stop running and get medical help now.', detail: 'Call your emergency number now.\nDo not run until a doctor has seen you.', checkInIds: [] }
    const html = await draw(PLANS.example, [[['me'], { user: { id: 'u1', profile: {} }, connections: [], stop }]])
    const words = text(html)
    assert.ok(words.includes('Stop running and get medical help now.'))
    assert.doesNotMatch(words, /\d ?km|\d ?mi\b|jump/)
    assert.doesNotMatch(html, /<textarea|<input/)
    assert.match(html, /<h1/)
  })

  it('an empty page says what it does, and that nothing is sent', async () => {
    const html = text(await draw({}))
    assert.ok(html.includes('Check a plan before you run it'))
    assert.ok(html.includes('Nothing you type here is saved or sent. It is worked out in your browser.'))
    assert.ok(html.includes('Try an example plan'))
    assert.doesNotMatch(html, /nobody else|no other (?:app|site)|\bAI\b/i)
  })

  it('a distance is read as it is typed, and corrections change the answer', () => {
    assert.deepEqual(['14', '14,5', ' 9 mi ', '8.5km', '10 miles', 'ten', '0', '-5', '300'].map((typed) => parseDist(typed)), [14, 14.5, 9, 8.5, 10, null, null, null, null])
    const before = buildCheck({ text: EXAMPLE_PLAN, longest: '11' })
    const flagged = before.rows.find((row) => row.checked?.state === 'past')
    const fixed = buildCheck({ text: EXAMPLE_PLAN, longest: '11', edits: { [flagged.id]: { dist: '15' } } })
    assert.equal(fixed.rows.find((row) => row.id === flagged.id).checked.state, 'within')
    assert.equal(fixed.rows.find((row) => row.id === flagged.id).edited, true)
    const left = buildCheck({ text: EXAMPLE_PLAN, longest: '11', edits: { [flagged.id]: { off: true } } })
    assert.equal(left.result.runs.length, before.result.runs.length - 1)
    const unread = before.rows.find((row) => row.dist === null && row.why.startsWith('A time'))
    const added = buildCheck({ text: EXAMPLE_PLAN, longest: '11', edits: { [unread.id]: { dist: '7' } } })
    assert.equal(added.result.runs.length, before.result.runs.length + 1)
    assert.equal(added.skipped, before.skipped - 1)
    const bad = buildCheck({ text: EXAMPLE_PLAN, longest: '11', edits: { [flagged.id]: { dist: 'far' } } })
    assert.equal(bad.rows.find((row) => row.id === flagged.id).badEdit, true)
    assert.equal(bad.result.runs.length, before.result.runs.length - 1, 'a distance that cannot be read is not checked, and not guessed')
  })
})
