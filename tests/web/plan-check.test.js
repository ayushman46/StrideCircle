import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { BANDS_ARE, GUIDE_IS, buildCheck as build, copyText, costOf, EXAMPLE_LONGEST, EXAMPLE_PLAN, headlineOf, leadOf, parseDist, showDist, verdictOf } from '../../src/lib/plancheck.js'
import { FAR_RACE_PLAN, TOO_FAR_PLAN } from '../support/plans.js'
import { answered, openSite } from './draw-page.js'

// Somebody who ran their longest in the week before the plan. Without that answer the page asks.
const buildCheck = (asked) => build({ when: '7', ...asked })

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
  const bandsAt = html.search(/\d other runs? past the guide/)
  const fitAt = html.search(/(?:\d|more) runs that would change/)
  const costAt = html.indexOf('<section class="card plan-cost">')
  return {
    headline: all(html, /<h2 class="voice second"[^>]*>(.*?)<\/h2>/g)[0],
    basis: all(html, /<div class="answer-basis"><p>(.*?)<\/p>/g)[0],
    verdict: html.includes('<div class="first-jump">') ? all(html.slice(html.indexOf('<div class="first-jump">'), html.indexOf('<div class="answer-body">')), /<p[^>]*>(.*?)<\/p>/g) : [],
    weeks: all(html, /<span class="visually-hidden">(Week \d+: (?:longest run|no run).*?)<\/span>/g),
    bars: all(html, /<span class="week-dist"[^>]*>(.*?)<\/span>/g),
    others: bandsAt < 0 ? [] : all(html.slice(bandsAt, html.indexOf('</details>', bandsAt)), /<li>(.*?)<\/li>/g),
    race: [...section('The race'), ...section('The last run')],
    beyond: section('Past a marathon'),
    fit: [...section('The runs that would change'), ...(fitAt < 0 ? [] : all(html.slice(fitAt, html.indexOf('</details>', fitAt)), /<li>(.*?)<\/li>/g))],
    cost: costAt < 0 ? '' : text(html.slice(costAt, costAt + html.slice(costAt).search(/runs that would change/))),
    rows: all(html, /<p class="read-as"><b>(.*?)<\/b>/g),
  }
}

const PLANS = {
  example: { plan: EXAMPLE_PLAN, longest: EXAMPLE_LONGEST },
  'a race that smaller runs do not reach': { plan: TOO_FAR_PLAN, longest: '11' },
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
  const draw = (props, entries = VISITOR) => site.draw('pages/PlanCheck.jsx', answered(entries), { when: '7', ...props })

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

      // The headline names one run, and every other run past the guide is in the list once.
      const said = /^(?:Look at this run first|One run to look at): w(eek \d+.*?), [\d.]+ (?:km|mi)\.$/.exec(page.headline)
      assert.equal((said ? 1 : 0) + page.others.length, result.flags.length)
      const lead = leadOf(result)
      if (said) assert.ok(page.headline.endsWith(`, ${showDist(lead.dist, unit)}.`) && page.verdict[0].includes(showDist(lead.before, unit)))
      else assert.match(page.headline, /^(?:No run |We cannot judge )/)
      for (const line of page.verdict) assert.ok(copied.includes(line), `copied: ${line}`)
      const far = /But (\d+) runs? (?:is|are) past a marathon/.exec(page.headline)
      if (far || (!said && !page.race.length)) assert.equal(far ? Number(far[1]) : 0, page.beyond.length)

      // Every line on the page is in the copied text, word for word.
      for (const line of [...page.others, ...page.race, ...page.beyond, ...page.fit]) assert.ok(copied.includes(line), `copied: ${line}`)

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
        if (run !== lead) {
          const line = page.others.find((words) => words.includes(`Week ${run.week}`) && words.includes(showDist(run.dist, unit)))
          assert.ok(line, `a line for week ${run.week}`)
          assert.ok(line.includes(`before it: ${showDist(run.before, unit)}`), line)
        }
        assert.ok(page.weeks.some((words) => words.startsWith(`Week ${run.week}:`) && words.includes('Past the guide')), `week ${run.week} is clay`)
        // What would fit brings it down to the guide the drawing shows for it.
        assert.ok(page.fit.some((words) => words.startsWith(`Week ${run.week}`) && words.includes(`in place of ${showDist(run.dist, unit)}`)))
      }
      for (const run of result.fit.changes) assert.ok(run.fit < run.dist && run.fit === run.fitGuide)

      // How the plan was read: every run that was checked is a row, with the same distance.
      for (const run of result.runs) assert.ok(page.rows.some((row) => row.includes(showDist(run.dist, unit))), `a row for ${run.dist}`)

      // The words that must be there, and the ones that never are.
      const words = text(html)
      for (const must of ['It found a link, not a cause', 'Not checked: heat, speed work, hills, rest days, past injuries and pain.', '5,205 runners', 'Nothing you type here is saved or sent.', 'If something hurts, do not go by this page.']) {
        assert.ok(words.includes(must), must)
        if (!must.startsWith('Nothing') && !must.startsWith('If something')) assert.ok(copied.includes(must), `copied: ${must}`)
      }
      assert.doesNotMatch(words.replace('Nothing you type here is saved or sent.', ''), BANNED)
      assert.doesNotMatch(copied, BANNED)
      assert.doesNotMatch(html, /\sstyle=|<style/)
      if (unit === 'mi') assert.doesNotMatch(`${page.headline} ${page.verdict.join(' ')} ${page.others.join(' ')} ${page.cost} ${page.fit.join(' ')} ${page.weeks.join(' ')} ${copied.split('The guide:')[0]}`, /\d km\b/)
    })
  }

  it('the exact sentences at the top', async () => {
    const headline = async (props) => read(await draw(props)).headline
    assert.equal(await headline(PLANS.example), 'Look at this run first: week 6, Sunday, 18.0 km.')
    assert.equal(await headline(PLANS['nothing past the guide']), 'No run in this plan jumps past the guide.')
    assert.equal(await headline(PLANS['a race that is a jump']), 'No run before the race jumps past the guide. The race itself does.')
    assert.equal(await headline(PLANS['a last run that is a jump']), 'No run before the last one jumps past the guide. The last run does.')
    assert.equal(await headline(PLANS['an ultra with nothing past the guide']), 'No run in this plan jumps past the guide. But 2 runs are past a marathon, where it cannot judge.')
    assert.equal(await headline(PLANS['one run twice as long']), 'One run to look at: week 1, Wednesday, 25.0 km.')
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
    assert.doesNotMatch(text(html), /in this plan jumps?|run to look at|this run first/)
    const total = buildCheck({ text: plan, longest: '12', beside: 'total' })
    assert.deepEqual([total.waitsFor, total.result, total.skipped], ['totals', null, 4])
    assert.equal(buildCheck({ text: plan, longest: '39', beside: 'longest' }).result.runs.length, 4)
  })

  it('“m” is asked about, and lines that were not read are never called fine', async () => {
    const plan = 'Week 1: Tue 3 m run, Sat 5 m run\nWeek 2: Tue 3 m run, Sat 9 m run\nWeek 3: Sun 10k race'
    assert.equal(read(await draw({ plan, longest: '5' })).headline, 'Does “m” mean miles here?')
    const miles = buildCheck({ text: plan, longest: '5', m: 'miles' })
    assert.deepEqual([miles.unit, miles.skipped, miles.headline], ['mi', 0, 'One run to look at: week 2, Saturday, 9.0 mi.'])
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
    assert.deepEqual([page.verdict, page.others], [[], []])
    assert.deepEqual(page.race, [
      'Week 3, Sunday is the race: 21.1 km. Your longest in the 30 days before it: 17.0 km. That is 24% more. It is not a mistake in the plan, but it is a jump you should know about.',
    ])
  })

  it('a flagged run is said with its size, and a run over twice as long in times', async () => {
    const html = await draw(PLANS['a race that smaller runs do not reach'])
    const example = read(html)
    assert.deepEqual(example.verdict, [
      'Your longest in the 30 days before it: 14.0 km. That is 14% more.',
      GUIDE_IS,
      'The largest jump comes later: week 8, Sunday, 20.0 km. That is 18% more.',
      'In all, 2 training runs are past the guide, and so is the race. This is the first of them in the plan. The others are below, by size.',
      'It starts from your own number. It does not mean that the plan is wrong.',
    ])
    assert.ok(text(html).includes('This starts from your own number: 11.0 km. With a longer run behind you, the same plan can give another answer.'))
    assert.deepEqual(example.others, ['Week 8, Sunday: 20.0 km. Your longest in the 30 days before it: 17.0 km. That is 18% more.'])
    assert.equal(read(await draw(PLANS['one run twice as long'])).verdict[0], 'Your longest in the 30 days before it: 10.0 km. That is 2.5 times as far.')
  })

  it('the words count what the drawing shades: the training runs, and the race beside them', async () => {
    const weeks = [12, 13, 18, 14, 16, 24, 18, 20, 22, 28]
    const plan = (end) => `${weeks.map((km, i) => `Week ${i + 1}: Sun ${km} km`).join('\n')}\nWeek 11: Sun ${end}`
    for (const [end, said] of [['42.2 km race', ', and so is the race'], ['42.2 km', ', and so is the last run of the plan'], ['20 km', '']]) {
      const html = await draw({ plan: plan(end), longest: '11' })
      const shaded = html.match(/class="week-bar past/g).length
      assert.ok(read(html).verdict.includes(`In all, 3 ${said ? 'training runs' : 'runs'} are past the guide${said}. This is the first of them in the plan. The others are below, by size.`), read(html).verdict.join(' | '))
      assert.equal(shaded, said ? 4 : 3)
    }
    const one = read(await draw({ plan: 'Week 1: Sun 12 km\nWeek 2: Sun 18 km\nWeek 3: Sun 30 km race', longest: '11' }))
    assert.ok(one.verdict.includes('The race is past the guide too. It is below.'))
  })

  it('lines we are sure of are folded with their number, and every doubtful or unread line stands in sight', async () => {
    const html = await draw(PLANS.example)
    const at = html.indexOf('<details', html.indexOf('27 runs read, 3 lines not checked'))
    const [sight, fold] = [html.slice(html.indexOf('27 runs read'), at), html.slice(at)]
    assert.match(text(fold), /^See or change the 26 runs with no doubt/)
    assert.equal(sight.match(/<li class="read-row/g).length, 4)
    for (const words of ['Repeats with no total distance.', 'A time, not a distance.', 'No distance found.', 'A range: we took the longer end.']) assert.ok(sight.includes(words) && !fold.includes(words), words)
    assert.equal(fold.match(/<li class="read-row/g).length, 26)
    assert.match(text(await draw(PLANS['nothing past the guide'])), /10 runs read(?!,).*See or change all 10 runs/)
  })

  it('a unit that nobody has given is not shown with the lines either', async () => {
    const html = text(await draw({ plan: 'Week 1: Tue 4, Sun 8\nWeek 2: Sun 9', longest: '8' }))
    assert.ok(html.includes('Week 1, Tuesday: 4.0') && html.includes('Choose one under your plan.'))
    assert.doesNotMatch(html, /Week 1, Tuesday:? 4\.0 ?km/)
  })

  it('a run past the guide by its last digit does not lead, is never left out, and is not shown as a large jump', async () => {
    const props = { plan: 'Week 1: Sun 10 km\nWeek 2: Sun 12 km\nWeek 3: Sun 17 km\nWeek 4: Sun 40 km\nWeek 5: Sun 5 km', longest: '9' }
    const html = await draw(props)
    const page = read(html)
    assert.equal(page.headline, 'Look at this run first: week 2, Sunday, 12.0 km.')
    assert.deepEqual(page.verdict.slice(1, 5), [
      GUIDE_IS,
      'Before it comes a smaller jump: week 1, Sunday, 10.0 km. That is 0.1 km past the guide.',
      'The largest jump comes later: week 4, Sunday, 40.0 km. That is 2.4 times as far.',
      'In all, 4 runs are past the guide. This is the first of them in the plan that is past it by more than 0.1 km. The others are below, by size.',
    ])
    const { groups } = verdictOf(buildCheck({ text: props.plan, longest: '9' }).result)
    assert.deepEqual(groups.map(({ key, lines }) => [key, lines.length]), [['double', 1], ['far_over', 1], ['near', 1]])
    assert.deepEqual(page.others, groups.flatMap(({ lines }) => lines))
    assert.equal(page.others.at(-1), 'Week 1, Sunday: 10.0 km. Your longest in the 30 days before it: 9.0 km. The guide is 9.9 km, so this is 0.1 km past it.')
    assert.ok(text(html).includes(BANDS_ARE))
    assert.match(html, /class="week-bar past near"/)
    assert.equal(page.weeks[0], 'Week 1: longest run 10.0 km, guide 9.9 km. Past the guide by 0.1 km.')
    // On its own it is still the answer: it is past the guide.
    const alone = read(await draw({ plan: 'Week 1: Sun 10 km\nWeek 2: Sun 5 km', longest: '9' }))
    assert.equal(alone.headline, 'One run to look at: week 1, Sunday, 10.0 km.')
    assert.equal(alone.verdict[0], 'Your longest in the 30 days before it: 9.0 km. The guide is 9.9 km, so this is 0.1 km past it.')
  })

  it('runs with nothing to compare with are in the headline, and never under a good one', async () => {
    const weeks = 'Week 1: Sun 30 km\nWeek 2: Sun 30 km\nWeek 3: Sun 30 km\nWeek 4: Sun 10 km'
    assert.equal(read(await draw({ plan: weeks, noRecent: true })).headline, 'We cannot judge week 1, Sunday, 30.0 km. There is no run in the 30 days before it.')
    const more = buildCheck({ text: `Week 1: Mon 20 km, Mon 30 km\n${weeks.replaceAll('Week ', 'Week 1').split('\n')[0]}`, noRecent: true })
    assert.match(more.headline, /^We cannot judge \d runs\. There is no run in the 30 days before them\. The first is week 1, Monday, 20\.0 km\./)
    // Beside a run that is past the guide they are said right under the headline.
    const both = read(await draw({ plan: 'Week 1: Sun 30 km\nWeek 2: Sun 40 km\nWeek 3: Sun 10 km', noRecent: true }))
    assert.equal(both.headline, 'One run to look at: week 2, Sunday, 40.0 km.')
    assert.ok(both.verdict.includes('1 run has nothing to compare with: week 1, Sunday, 30.0 km.'))
  })

  it('the day of the longest run is asked for when the answer changes with it, and only then', () => {
    const plan = { text: 'Week 1: Tue 5 km, Sun 10 km\nWeek 2: Sun 11 km\nWeek 3: Sun 5 km', longest: '10' }
    assert.deepEqual([build(plan).waitsFor, build(plan).result], ['when', null])
    assert.ok(build({ ...plan, when: '14' }).basis.includes('We count it as 14 days before the plan.'))
    assert.deepEqual(build({ ...plan, when: '30' }).result.flags.map((run) => run.dist), [10])
    const same = build({ text: 'Week 1: Mon 10 km, Sun 10 km\nWeek 2: Sun 5 km', longest: '10' })
    assert.deepEqual([same.waitsFor, same.needsWhen], [null, false])
  })

  it('what the changes cost is said before them and before the button that copies them', async () => {
    const html = await draw(PLANS['a race that smaller runs do not reach'])
    const { cost } = read(html)
    const order = [
      'Smaller runs alone do not make the race fit.',
      'Your longest run before the race goes from 20.0 km to 18.5 km.',
      'The race stays 24.0 km. That is then 30% more than your longest run in the 30 days before it. In the plan as written it is 20% more.',
      'The guide on that day would be 20.3 km. The race would be 3.7 km past it.',
      'Talk to whoever made the plan.', 'Choose a later race', 'Choose a shorter race.',
    ].map((words) => cost.indexOf(words))
    assert.ok(order.every((at, i) => at >= 0 && at > (order[i - 1] ?? -1)), `${order} in ${cost}`)
    const words = text(html)
    assert.ok(words.indexOf('runs that would change') > 0 && words.indexOf('runs that would change') < words.indexOf('Copy the changed plan'))
    assert.ok(words.includes('No run is made longer and none is added.'))
    assert.doesNotMatch(words, /What would fit|brought down to the guide/, 'it is not offered as the answer')
  })

  it('a race that is past the guide by 5% of it or less is a plain number, with no list and no word that it does not fit', async () => {
    const html = await draw({ plan: FAR_RACE_PLAN, longest: '11' })
    const words = text(html)
    assert.ok(words.includes('The same plan, with 3 runs brought down to the guide'))
    assert.ok(words.includes('The race would be 0.8 km past the guide.'))
    assert.doesNotMatch(words, /do not make the race fit|What you can do|Choose a (?:later|shorter)|What would fit/)
    const costAt = (race) => costOf(buildCheck({ text: `Week 1: Sun 12 km\nWeek 2: Sun 10 km\nWeek 3: Sun ${race}`, longest: '10' }).result)
    // The guide on that day is 12.1 km, and 5% of it is 0.605 km.
    assert.deepEqual([costAt('12.7 km race').open, costAt('12.71 km race').open], [false, true])
    assert.deepEqual([costAt('12.1 km race').past, costAt('12.7 km race').past], [false, true])
    assert.deepEqual(costAt('12.7 km race').lines, ['Your longest run before the race goes from 12.0 km to 11.0 km.', 'The race would be 0.6 km past the guide.'])
    // The last run of a plan may be training, and then there is something to change.
    assert.equal(costAt('12.7 km').lines.at(-1), 'The last run would be 0.6 km past the guide. If it is a training run, 12.1 km would fit the guide.')
    const copied = copyText(buildCheck({ text: FAR_RACE_PLAN, longest: '11' }))
    assert.ok(copied.includes('The race would be 0.8 km past the guide.') && !copied.includes('Choose a shorter race'))
  })

  it('what the guide is stands before the words that need it', async () => {
    for (const plan of Object.values(PLANS)) {
      const html = await draw(plan)
      const card = text(html.slice(html.indexOf('<section class="card answer">')))
      const [told, used] = [card.indexOf(GUIDE_IS), card.search(/(?:are|is(?: 0\.1 km)?) past the guide/)]
      assert.ok(told > 0 && (used < 0 || told < used), card.slice(0, 400))
    }
  })

  it('a changed plan whose race still fits says so, and one with no race says what becomes of the longest run', () => {
    const cost = (plan, longest) => costOf(buildCheck({ text: plan, longest }).result)
    const fits = cost('Week 1: Sun 12 km\nWeek 2: Sun 10 km\nWeek 3: Sun 10 km race', '10')
    assert.deepEqual([fits.open, fits.choices, fits.lines], [false, null, [
      'Your longest run before the race goes from 12.0 km to 11.0 km.',
      'The race stays 10.0 km. The guide on that day would be 12.1 km, so it still fits.',
    ]])
    assert.deepEqual(cost('Week 1: Sun 12 km\nWeek 2: Sun 5 km', '10').lines, ['Your longest training run goes from 12.0 km to 11.0 km.'])
    assert.equal(cost(EXAMPLE_PLAN, EXAMPLE_LONGEST).open, false, 'the example is one that can be put right')
    const last = cost('Week 1: Sun 15 km\nWeek 2: Sun 16 km', '10')
    assert.equal(last.title, 'Smaller runs alone do not make the last run fit.')
    assert.ok(last.choices.note.includes('If it is a training run, 12.1 km would fit the guide.'))
    assert.equal(cost('Week 1: Sun 10 km', '10'), null)
  })

  it('past a marathon nothing is judged, and the page says why', async () => {
    const html = await draw(PLANS['an ultra runner'])
    const page = read(html)
    assert.deepEqual(page.beyond, ['Week 3, Saturday: 50.0 km. This guide cannot judge a run this long.', 'Week 4, Saturday: 80.0 km. This guide cannot judge a run this long.'])
    assert.ok(text(html).includes('It says nothing about distances past a marathon.'))
    // 45 km after 35 km: the longest run plus 10% is still under a marathon, so this one is compared like any other, as on Today.
    assert.equal(page.headline, 'One run to look at: week 2, Saturday, 45.0 km.')
    assert.equal(page.verdict[0], 'Your longest in the 30 days before it: 35.0 km. That is 29% more.')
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

describe('what the page concludes from a plan it cannot read in full', () => {
  const check = (plan, longest = '11') => buildCheck({ text: plan, longest })
  const kinds = (one) => one.result.runs.map((run) => `${run.dist} ${run.kind}`)
  const HEADED = (head) => `${head}\nWeek 5\nSun 10 km\n${head}\nWeek 6\nSun 11 km\n${head}\nWeek 7\nSun 16 km\nWeek 8\nSun 19 km\nWeek 9\nSun 12 km`

  it('takes the name of a race with no day for a heading, so that it hides no jump', () => {
    for (const head of ['Pune Half Marathon 2027', 'HM batch', 'Pune HM batch', 'Mumbai Marathon batch', 'Tata Mumbai Marathon 2027', 'Half Marathon', 'City Marathon - page 2', 'Pune Half Marathon, 5 December 2027']) {
      const one = check(HEADED(head))
      assert.deepEqual(one.result.runs.map((run) => run.dist), [10, 11, 16, 19, 12], head)
      assert.equal(one.headline, 'Look at this run first: week 7, Sunday, 16.0 km.', head)
    }
    const under = check('Week 1\nSunday\n11 km\nPune Half Marathon 2027\nWeek 2\nSunday\n16 km\nWeek 3\nSunday\n12 km')
    assert.deepEqual(under.result.runs.map((run) => run.dist), [11, 16, 12])
  })

  it('still reads a race that has a day, a date, a week or the word', () => {
    for (const line of ['Sun Pune Half Marathon', 'Sunday\nPune Half Marathon', 'Week 3: Pune Half Marathon', 'Race day\nPune Half Marathon', 'Pune Half Marathon race', 'Half marathon']) assert.deepEqual(kinds(check(`Week 1\nSun 11 km\nWeek 2\n${line}`)).at(-1), '21.1 race', line)
    for (const line of ['07/02 TMM half', '07/02 Ladakh half', '07/02 half marathon']) assert.deepEqual(kinds(check(`24/01 long 18k\n${line}`, '18')), ['18 run', '21.1 race'], line)
  })

  it('a last run that says it is training is not taken for the race', () => {
    for (const line of ['Sun Long Run 24 km', 'Sun LSD 24 km', 'Sun 24 km easy', 'Long Run\n24 km']) {
      const one = check(`Week 7\nSun long 18 km\nWeek 8\n${line}`, '18')
      assert.deepEqual(kinds(one), ['18 run', '24 run'], line)
      assert.match(one.headline, /^One run to look at: week 8, (Sunday, )?24\.0 km\.$/, line)
    }
    assert.equal(kinds(check('Week 7\nSun 18 km\nWeek 8\nSun 24 km', '18')).at(-1), '24 last')
    // The day after it is a race that gives no distance.
    assert.deepEqual(kinds(check('17/01 14k\n24/01 18k\n07/02 TMM')), ['14 run', '18 run'])
  })

  it('reads calendar text that was pasted, each run on its own date', () => {
    const event = (start, title, more = '') => `BEGIN:VEVENT\r\nUID:${start}@x\r\nDTSTART${start}\r\nSUMMARY:${title}\r\n${more}END:VEVENT\r\n`
    const text = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Plan 3.0//EN\r\n${event(';VALUE=DATE:20270105', 'Easy Run 5 km')}${event(':20270110T060000', 'Long run of 1\r\n 1 km')}${event(';TZID=Asia/Kolkata:20270114T060000', 'Intervals 6x400m', 'DESCRIPTION:Warm up 2 km\\, 6x400m\\, cool down 2 km\r\n')}${event(';VALUE=DATE:20270124', 'Long Run 14 km')}END:VCALENDAR`
    for (const pasted of [text, text.replaceAll('\r\n', '\n'), text.replace(/END:VEVENT\r\nEND:VCALENDAR$/, '')]) {
      const one = check(pasted)
      assert.deepEqual(one.rows.map((row) => `${row.when ?? ''} ${row.dist ?? '-'}`.trim()), ['5 January 5', '10 January 11', '-', '24 January 14'])
      assert.equal(one.skipped, 1)
      assert.equal(one.result.flags.length, 1)
    }
  })

  it('a run before the goal is training, so its jump is said', () => {
    assert.deepEqual(kinds(check('Week 1: Sun 11 km\nWeek 2: Sun 28 km\nGoal race: City Marathon 42.2 km, 16 weeks away')), ['11 run', '28 run'])
    assert.equal(kinds(check('Week 1: Sun 20 km\nWeek 2: Sun 42.2 km\nGoal race: City Marathon 42.2 km')).at(-1), '42.2 last')
  })

  it('says why, where a whole plan has no distance that can be used', () => {
    assert.equal(check('Mon Easy Run 35:00\nWed 40 min jog\nSun Long Run 1:20:00').waitsFor, 'times')
    assert.equal(check('Athlete\tMon\tWed\tSat\nAsha\t5\t8\t16\nBen\t6\t10\t22').waitsFor, 'groups')
    assert.equal(check('Mon rest\nTue yoga').waitsFor, 'runs')
    assert.notEqual(check('Mon Easy Run 35:00\nWed 40 min jog\nSun Long Run 16 km').waitsFor, 'times')
  })

  it('finds a plan that was pasted two times, and gives one of them back', () => {
    const plan = 'Week 1\nTue 5 km\nSun 11 km\nWeek 2\nTue 6 km\nSun 12 km'
    for (const between of ['\n', '\n\n', '', '\r\n']) assert.equal(check(plan + between + plan).twice, plan)
    // Two weeks with no number may really be the same.
    for (const once of [plan, 'Tue 5 km easy run\nSun 11 km long run\nTue 5 km easy run\nSun 11 km long run', `${plan}\nWeek 1\nTue 5 km\nSun 11 km`]) assert.equal(check(once).twice, null)
  })
})
