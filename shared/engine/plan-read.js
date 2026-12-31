// Reads a training plan that was written somewhere else: pasted from an app, a book, a coach's message or a
// spreadsheet. It only reads. What the distances mean is worked out in plan-check.js.
//
// Nothing here guesses. A line gives a run only when it names a distance; every other line that says something is
// handed back as "not checked", with the reason, so the page can show its work and the runner can put it right.
//
// No text can make this slow: the input is cut to MAX_CHARS and MAX_LINES, runs of spaces are folded first, every
// regular expression is anchored or has no repeat inside a repeat, and the rest is one walk over the characters.

export const MAX_CHARS = 20000
export const MAX_LINES = 400
const MAX_LINE = 400

export const KM_PER_MILE = 1.609344
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const DAY_WORDS = {
  mon: 0, monday: 0, tue: 1, tues: 1, tuesday: 1, wed: 2, weds: 2, wednesday: 2, thu: 3, thur: 3, thurs: 3, thursday: 3,
  fri: 4, friday: 4, sat: 5, saturday: 5, sun: 6, sunday: 6,
}
const UNITS = {
  km: 'km', k: 'km', kms: 'km', kilometre: 'km', kilometres: 'km', kilometer: 'km', kilometers: 'km',
  mi: 'mi', mile: 'mi', miles: 'mi',
}
const set = (words) => new Set(words.split(' '))
const METRES = set('m metre metres meter meters')
const TIMES = set('min mins minute minutes h hr hrs hour hours sec secs s second seconds')
const REST = set('rest off')
const NOT_RUN = set('bike biking cycle cycling ride swim swimming row rowing walk walking hike hiking elliptical yoga pilates strength gym weights cross xt crosstrain crosstraining')
const PARTS = set('warm warmup cool cooldown wu cd')
const NESTERS = set('with w incl inc including includes include')
const PACE = set('pace effort')
// After a distance these say how it is run ("6 km tempo"). After "at" the distance names a pace ("at 10k tempo").
const PACE_IF_AT = set('tempo speed')
const TOTAL = set('total totals totalling totaling overall')
// A number that is not a distance: "zone 2", "4 strides", "3 sets", "2nd".
const BEFORE_BARE = set('zone z rpe level lvl hr heart rate set sets at grade x total totals overall')
const AFTER_BARE = set('x st nd rd th am pm runs run sets set reps rep times strides stride hills hill bpm days day weeks week total')
// "Marathon plan" and "to a half marathon" name the plan, not a run.
const AFTER_NAME = set('pace effort tempo speed plan plans training build block schedule program programme prep week weeks goal time')
const BEFORE_NAME = set('to for my first your a the')

export const WHY = {
  time: 'A time, not a distance.',
  interval: 'Repeats with no total distance.',
  parts: 'Several parts and no total distance.',
  notRun: 'Not a run.',
  metres: '“m” could mean metres or miles.',
  none: 'No distance found.',
  size: 'A distance we could not use.',
  weekTotal: 'A weekly total. Weekly totals are not checked.',
  weeks: 'Several weeks in one line. Write a line for each week.',
}
const NOTE = {
  range: 'A range: we took the longer end.',
  total: 'We used the total that is written.',
  repeats: 'The repeats were not added to it.',
  several: 'More than one run on this day. Each one counts on its own.',
  seven: 'No day names: we took the 7 columns as Monday to Sunday.',
  parkrun: 'A parkrun is 5 km.',
}

const MONTH = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
const END = ' ?[:.,)\\-]? ?'
const WEEK_AT = /^(?:(?:weeks?|wk) ?[#.]? ?|w)(\d{1,2})(?!\d)/i
const WEEK_RANGE = /^ ?(?:-|to) ?\d{1,2} ?(?:[:.)(]|$)/i
const WEEK_END = /^ ?(?:\([^()]{0,60}\))? ?[:.,)-]? ?/
const WEEK_CELL = /^(?:week|wk|w) ?#? ?(\d{1,2})$/i
const DAY_AT = new RegExp(`^(${Object.keys(DAY_WORDS).sort((a, b) => b.length - a.length).join('|')})(?!\\p{L})${END}`, 'iu')
const DAY_N = new RegExp(`^day ?(\\d{1,3})(?!\\d)${END}`, 'i')
const ISO = new RegExp(`^(\\d{4})-(\\d{1,2})-(\\d{1,2})(?!\\d)${END}`)
const SLASH = new RegExp(`^(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?![\\d/])${END}`)
const DOTTED = new RegExp(`^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}|\\d{2})?(?!\\d)${END}`)
const DAY_MONTH = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)? (${MONTH})(?!\\p{L})\\.?(?:,? (\\d{4}))?(?!\\d)${END}`, 'iu')
const MONTH_DAY = new RegExp(`^(${MONTH})(?!\\p{L})\\.? (\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,? (\\d{4}))?(?!\\d)${END}`, 'iu')
const BULLET = /^(?:[-•·‣▪◦>#]+ |\[[ x]?\] ?)+/i
const RESTING = /^(?:-+|x|0|n\/a|off|rest(?: day)?)?[.!]?$/i
const TOTAL_ROW = /^(?:weekly |week )?totals?\b/i

/** The text as we read it: one kind of space, one kind of dash, no pictures, never longer than the limits. */
function clean(text) {
  return String(text ?? '')
    .slice(0, MAX_CHARS)
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\u2060]|\ufe0e|\ufe0f|\u20e3/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u00d7|\u2715|\u2716/g, 'x')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/[*_`~]/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n\t]+/g, ' ')
}

const NUMBER = /\d+/y
const LETTERS = /\p{L}+/uy
const isDigit = (c) => c >= '0' && c <= '9'

/**
 * Numbers, words, clock times and single signs, in order. A comma is the decimal point in "8,5", and a separator in
 * "5,8,12": three numbers in a row with nothing but commas between them are a list.
 */
function tokens(text) {
  const out = []
  let i = 0
  let listComma = -2
  while (i < text.length) {
    const c = text[i]
    if (c === ' ') {
      i++
    } else if (isDigit(c)) {
      NUMBER.lastIndex = i
      let j = i + NUMBER.exec(text)[0].length
      if (text[j] === ':' && isDigit(text[j + 1] ?? '')) {
        while (isDigit(text[j] ?? '') || (text[j] === ':' && isDigit(text[j + 1] ?? ''))) j++
        out.push({ t: 'time' })
        i = j
        continue
      }
      const mark = text[j]
      if ((mark === '.' || mark === ',') && isDigit(text[j + 1] ?? '')) {
        NUMBER.lastIndex = j + 1
        const k = j + 1 + NUMBER.exec(text)[0].length
        const inList = mark === ',' && (listComma === i - 1 || (text[k] === ',' && isDigit(text[k + 1] ?? '')) || k - j > 3)
        if (inList) listComma = j
        else j = k
      }
      out.push({ t: 'num', v: Number(text.slice(i, j).replace(',', '.')) })
      i = j
    } else {
      LETTERS.lastIndex = i
      const word = LETTERS.exec(text)
      if (word) {
        out.push({ t: 'word', w: word[0].toLowerCase() })
        i += word[0].length
      } else {
        out.push({ t: 'sep', c })
        i++
      }
    }
  }
  return out
}

/** What one day, or one piece of a week with no days, says: its runs, or why it has none. */
function readScope(toks, kind, named) {
  const M = []
  const T = []
  const B = []
  let interval = false
  let time = false
  let notRun = false
  let parts = false
  let nested = false
  let race = false
  let rest = false
  let unclear = false
  let words = 0
  let depth = 0
  let inner = false
  const word = (k) => (toks[k]?.t === 'word' ? toks[k].w : null)
  const sep = (k) => (toks[k]?.t === 'sep' ? toks[k].c : null)
  const isTotal = (from, to) =>
    TOTAL.has(word(from - 1)) || TOTAL.has(word(to)) || sep(from - 1) === '=' || (sep(from - 1) === ':' && TOTAL.has(word(from - 2)))
  const add = (mention, from, to) => {
    if (isTotal(from, to)) T.push(mention)
    // Inside brackets after a distance, or after "with": a part of the run that was named first.
    else if (!inner && !nested) M.push(mention)
  }

  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i]
    if (tok.t === 'sep') {
      if (tok.c === '(') {
        if (depth === 0 && M.length) inner = true
        depth++
      } else if (tok.c === ')') {
        depth = Math.max(0, depth - 1)
        if (!depth) inner = false
      }
    } else if (tok.t === 'time') {
      time = true
    } else if (tok.t === 'word') {
      const w = tok.w
      words++
      if (REST.has(w)) rest = true
      else if (NOT_RUN.has(w)) notRun = true
      else if (PARTS.has(w)) parts = true
      else if (NESTERS.has(w) && M.length) nested = true
      else if (w === 'race' && !PACE.has(word(i + 1))) race = true
      else if (w === 'parkrun') add({ dist: 5, unit: 'km', named: 'parkrun', note: NOTE.parkrun }, i, i + 1)
      else if (w === 'marathon' || w === 'hm' || w === 'halfmarathon') {
        const start = w !== 'marathon' ? i : word(i - 1) === 'half' ? i - 1 : sep(i - 1) === '-' && word(i - 2) === 'half' ? i - 2 : i
        const half = w !== 'marathon' || start < i
        if (named && !AFTER_NAME.has(word(i + 1)) && !BEFORE_NAME.has(word(start - 1))) {
          add({ dist: half ? 21.1 : 42.2, unit: 'km', named: half ? 'half' : 'marathon', race: true }, start, i + 1)
        }
      }
    } else {
      let v = tok.v
      let j = i + 1
      let range = false
      if (word(j) === 'x' && (toks[j + 1]?.t === 'num' || toks[j + 1]?.t === 'time')) {
        interval = true
        j += 2
        if (UNITS[word(j)] || METRES.has(word(j)) || TIMES.has(word(j))) j++
        i = j - 1
        continue
      }
      if ((sep(j) === '-' || word(j) === 'to') && toks[j + 1]?.t === 'num') {
        v = Math.max(v, toks[j + 1].v)
        range = true
        j += 2
      }
      const w = word(j)
      if (w && UNITS[w]) {
        const isPace = PACE.has(word(j + 1)) || (PACE_IF_AT.has(word(j + 1)) && (word(i - 1) === 'at' || sep(i - 1) === '@'))
        if (!isPace) add({ dist: v, unit: UNITS[w], range }, i, j + 1)
        i = j
      } else if (w && METRES.has(w)) {
        if (v >= 1000) add({ dist: v / 1000, unit: 'km', range }, i, j + 1)
        else if (v <= 100) unclear = true
        else interval = true
        i = j
      } else if (w && TIMES.has(w)) {
        time = true
        i = j
      } else {
        if (word(i - 1) === 'x') interval = true
        else if (sep(j) !== '%' && !AFTER_BARE.has(w) && !BEFORE_BARE.has(word(i - 1)) && !inner && !nested) B.push({ dist: v, unit: null, range })
        i = j - 1
      }
    }
  }

  const skip = (why) => ({ runs: [], why: WHY[why] })
  const give = (runs, notes = []) => {
    if (runs.some((run) => !(run.dist >= 0.1 && run.dist <= 500))) return skip('size')
    const longest = runs.reduce((best, run) => (run.dist > best.dist ? run : best), runs[0])
    return {
      runs: runs.map((run) => ({
        dist: run.dist,
        unit: run.unit,
        named: run.named ?? null,
        race: Boolean(run.race) || (race && run === longest),
        notes: [...(run.range ? [NOTE.range] : []), ...(run.note ? [run.note] : []), ...notes],
      })),
      why: null,
    }
  }
  if (notRun) return skip('notRun')
  if (T.length && (interval || parts || (kind === 'day' && M.length !== 1))) return give([T[0]], [NOTE.total])
  if (T.length && !M.length) return skip('weekTotal')
  if (M.length) {
    if (M.length > 1 && parts) return skip('parts')
    if (M.length > 1 && interval) return skip('interval')
    return give(M, [...(interval ? [NOTE.repeats] : []), ...(M.length > 1 && kind === 'day' ? [NOTE.several] : [])])
  }
  if (unclear) return skip('metres')
  if (interval) return skip('interval')
  if (time) return skip('time')
  if (B.length) return parts ? skip('parts') : give(B, B.length > 1 && kind === 'day' ? [NOTE.several] : [])
  if (rest) return { runs: [], why: null, rest: true }
  return words ? skip('none') : { runs: [], why: null, empty: true }
}

const WEEK_SPLIT = set(', ; + / &')
const WEEK_WORDS = set('and then plus')

/** The pieces of a line: one for each day it names, or one for each run of a week that names no days. */
function scopesOf(toks, dow) {
  const out = []
  let depth = 0
  let from = 0
  let day = dow
  const close = (to) => {
    const piece = toks.slice(from, to)
    if (!piece.length) return
    if (day !== null) return void out.push({ dow: day, toks: piece, kind: 'day' })
    let start = 0
    let inside = 0
    for (let i = 0; i <= piece.length; i++) {
      const tok = piece[i]
      if (tok?.t === 'sep' && tok.c === '(') inside++
      if (tok?.t === 'sep' && tok.c === ')') inside = Math.max(0, inside - 1)
      const cut = !tok || (!inside && ((tok.t === 'sep' && WEEK_SPLIT.has(tok.c)) || (tok.t === 'word' && WEEK_WORDS.has(tok.w))))
      if (!cut) continue
      if (i > start) out.push({ dow: null, toks: piece.slice(start, i), kind: 'part' })
      start = i + 1
    }
  }
  toks.forEach((tok, i) => {
    if (tok.t === 'sep' && tok.c === '(') depth++
    if (tok.t === 'sep' && tok.c === ')') depth = Math.max(0, depth - 1)
    if (tok.t === 'word' && !depth && DAY_WORDS[tok.w] !== undefined) {
      close(i)
      day = DAY_WORDS[tok.w]
      from = i + 1
    }
  })
  close(toks.length)
  return out
}

const full = (year) => (year === undefined ? null : Number(year) < 100 ? 2000 + Number(year) : Number(year))
const monthOf = (name) => MONTH_NAMES.findIndex((month) => month.toLowerCase().startsWith(name.slice(0, 3).toLowerCase())) + 1

/** A date at the start of a line. `a/b` stays open until the whole plan has been read: 12/03 is two different days. */
function dateAt(text) {
  let m
  if ((m = ISO.exec(text))) return { len: m[0].length, date: { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } }
  if ((m = DAY_MONTH.exec(text))) return { len: m[0].length, date: { y: full(m[3]), m: monthOf(m[2]), d: Number(m[1]) } }
  if ((m = MONTH_DAY.exec(text))) return { len: m[0].length, date: { y: full(m[3]), m: monthOf(m[1]), d: Number(m[2]) } }
  m = SLASH.exec(text) ?? DOTTED.exec(text)
  if (!m || /^marathon/i.test(text.slice(m[0].length))) return null
  return { len: m[0].length, date: { y: full(m[3]), a: Number(m[1]), b: Number(m[2]) } }
}

const realDay = ({ m, d }) => m >= 1 && m <= 12 && d >= 1 && d <= 31

/** Day numbers for dates in the order they stand, or null when they do not run forward as a plan does. */
function dayNumbers(dates, order) {
  const out = []
  let year = null
  let before = null
  for (const date of dates) {
    const { m, d } = date.a === undefined ? date : order === 'dmy' ? { m: date.b, d: date.a } : { m: date.a, d: date.b }
    if (!realDay({ m, d })) return null
    year = date.y ?? year ?? 2001
    let n = Date.UTC(year, m - 1, d) / 86400000
    // No year is written, and December is followed by January.
    if (date.y === null && before !== null && n < before - 180) n = Date.UTC(++year, m - 1, d) / 86400000
    if (before !== null && (n < before || n - before > 62)) return null
    out.push({ n, m, d })
    before = n
  }
  return out
}

/**
 * readPlan(text, { unit, dateOrder }) -> { rows, unit, needsUnit, needsDateOrder, dateOrder, cut, rests }
 *
 * `rows` are in the order of the text. A row with `dist` is a run: `week` (as written, or counted), `pos` (0 to 6,
 * its place in the week, or null when the plan names no day), `dow` (the weekday it names, or null), `when` (its date
 * as words, when the plan is dated), `dist` in `unit`, `named` ('half' or 'marathon'), `race`, and `notes` on how it
 * was read. A row with `dist: null` was not checked, and `why` says why. `unit` of a row is null when the plan gave a
 * bare number; then `needsUnit` is true until the caller passes `unit`. The top-level `unit` is the one most of the
 * plan is written in.
 */
export function readPlan(text, { unit: askedUnit = null, dateOrder: askedOrder = null } = {}) {
  const source = String(text ?? '')
  const all = clean(source).split('\n')
  const lines = all.slice(0, MAX_LINES)
  const rows = []
  const ctx = { week: 1, weekSeen: false, dow: null, lastDow: null, marked: false }
  let table = null
  let rests = 0
  let hint = null

  const put = (lineNo, text, week, scopes, date) => {
    const made = []
    let rested = false
    for (const scope of scopes) {
      const read = readScope(scope.toks, scope.kind, ctx.marked || scope.kind === 'day')
      rested ||= Boolean(read.rest)
      if (read.why) made.push({ week, dow: scope.dow, dist: null, why: read.why })
      for (const run of read.runs) made.push({ week, dow: scope.dow, ...run, why: null })
    }
    const runs = made.filter((row) => row.dist !== null)
    // A day that is named is never left out without a word. Of the rest, a piece with no distance in it ("relaxed") is
    // only a remark beside a run.
    const kept = made.filter((row, k) => row.dist !== null || row.dow !== null || (runs.length ? row.why !== WHY.none : k === 0))
    if (!kept.length && rested) rests++
    kept.forEach((row, k) => rows.push({ id: `${lineNo}.${rows.length}.${k}`, line: lineNo, text, pos: row.dow, when: null, date, ...row }))
  }

  const readCell = (lineNo, cell, week, dow, note) => {
    if (RESTING.test(cell)) return void (cell && rests++)
    const before = rows.length
    put(lineNo, cell, week, scopesOf(tokens(cell), dow), null)
    if (note) for (const row of rows.slice(before)) if (row.dist !== null) row.notes.push(note)
  }

  lines.forEach((raw, index) => {
    const lineNo = index + 1
    // Tabs stay: an empty first cell is still a column.
    let line = raw.slice(0, MAX_LINE).replace(/^ | $/g, '')
    if (!line.trim()) return
    if (line.includes('\t') || line.includes('|')) {
      let cells = line.split(/[\t|]/).map((cell) => cell.trim())
      if (line.includes('|')) cells = cells.slice(cells[0] ? 0 : 1, cells.at(-1) ? undefined : -1)
      if (cells.every((cell) => /^:?-*:?$/.test(cell))) return
      // A header such as "Km" or "Total (miles)" names the unit of the bare numbers under it.
      const named = /^(?:[a-z]+ )?\(?(km|kilometres|kilometers|mi|miles)\)?$/i
      const days = cells.map((cell) => DAY_WORDS[cell.toLowerCase().replace(/[.:]/g, '')])
      const weeks = cells.map((cell) => WEEK_CELL.exec(cell)?.[1])
      if (days.filter((day) => day !== undefined).length >= 3) {
        const weekCol = days[0] === undefined ? 0 : -1
        table = { kind: 'days', cols: days.map((day, i) => day ?? (i === weekCol ? 'week' : 'skip')), week: 0 }
        for (const cell of cells) if (named.test(cell)) hint ??= UNITS[named.exec(cell)[1].toLowerCase()]
        ctx.marked = true
        return
      }
      if (weeks.filter(Boolean).length >= 2) {
        table = { kind: 'weeks', cols: weeks.map((week) => (week ? Number(week) : null)) }
        ctx.marked = true
        return
      }
      if (TOTAL_ROW.test(cells[0])) return
      if (table?.kind === 'days') {
        const label = cells[table.cols.indexOf('week')] ?? ''
        const written = /^(?:week|wk|w)? ?#? ?(\d{1,2})(?!\d)/i.exec(label)
        table.week = written ? Number(written[1]) : table.week + 1
        table.cols.forEach((col, i) => typeof col === 'number' && readCell(lineNo, cells[i] ?? '', table.week, col))
        return
      }
      if (table?.kind === 'weeks') {
        const dow = DAY_WORDS[cells[0].toLowerCase().replace(/[.:]/g, '')] ?? null
        table.cols.forEach((week, i) => week && readCell(lineNo, cells[i] ?? '', week, dow))
        return
      }
      // No header. A week and seven cells are the seven days; anything else is read as one line.
      const lead = WEEK_CELL.exec(cells[0]) ?? /^(\d{1,2})$/.exec(cells[0])
      if (lead && cells.length === 8) {
        ctx.marked = true
        cells.slice(1).forEach((cell, dow) => readCell(lineNo, cell, Number(lead[1]), dow, NOTE.seven))
        return
      }
      line = cells.filter(Boolean).join(' ; ')
    } else {
      table = null
      line = line.trim()
    }

    let rest = line.replace(BULLET, '')
    let week = null
    let dow = null
    let date = null
    for (let n = 0; n < 4; n++) {
      let m
      if (week === null && (m = WEEK_AT.exec(rest))) {
        const after = rest.slice(m[0].length)
        if (WEEK_RANGE.test(after)) {
          // "Weeks 1-4: base" is a heading. With a number after it, there are runs in it that nobody can place.
          if (/\d/.test(after.replace(WEEK_RANGE, ''))) rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: line.replace(BULLET, ''), pos: null, when: null, date: null, week: Number(m[1]), dow: null, dist: null, why: WHY.weeks })
          return
        }
        week = Number(m[1])
        rest = after.replace(WEEK_END, '')
      } else if (!date && (m = dateAt(rest))) {
        date = m.date
        rest = rest.slice(m.len)
      } else if (dow === null && (m = DAY_AT.exec(rest))) {
        dow = DAY_WORDS[m[1].toLowerCase()]
        rest = rest.slice(m[0].length)
      } else if (dow === null && (m = DAY_N.exec(rest))) {
        const n1 = Number(m[1])
        if (!n1) break
        dow = (n1 - 1) % 7
        if (!ctx.weekSeen) week = Math.ceil(n1 / 7)
        rest = rest.slice(m[0].length)
      } else break
    }
    if (week !== null) {
      if (!DAY_N.test(line.replace(BULLET, ''))) ctx.weekSeen = true
      ctx.week = week
      ctx.dow = null
      ctx.lastDow = null
      ctx.marked = true
    }
    if (dow !== null) {
      if (week === null && !ctx.weekSeen && ctx.lastDow !== null && dow <= ctx.lastDow) ctx.week++
      ctx.lastDow = dow
      ctx.dow = null
      ctx.marked = true
    }
    rest = rest.trim()
    if (RESTING.test(rest)) {
      // A day on a line of its own names the lines under it. "Thu -" is a rest day.
      if (dow !== null && /^\p{L}+[.:,]?$/u.test(line.replace(BULLET, '').trim())) ctx.dow = dow
      else if (rest || dow !== null) rests++
      return
    }
    if (dow === null && week === null) dow = ctx.dow
    const toks = tokens(rest)
    // "All distances in miles": a line with no number that names one unit settles the bare numbers.
    if (!toks.some((tok) => tok.t === 'num')) {
      const said = new Set(toks.map((tok) => tok.t === 'word' && tok.w !== 'k' && UNITS[tok.w]).filter(Boolean))
      if (said.size === 1) hint ??= [...said][0]
    }
    put(lineNo, line.replace(BULLET, ''), ctx.week, scopesOf(toks, dow), date)
  })

  // Dates place the runs only when every run has one.
  const runs = rows.filter((row) => row.dist !== null)
  const dated = runs.length > 0 && runs.every((row) => row.date)
  let dateOrder = null
  let needsDateOrder = false
  if (dated) {
    const dates = runs.map((row) => row.date)
    const open = dates.filter((date) => date.a !== undefined)
    const fits = { dmy: dayNumbers(dates, 'dmy'), mdy: dayNumbers(dates, 'mdy') }
    if (!open.length) dateOrder = 'dmy'
    else if (askedOrder === 'dmy' || askedOrder === 'mdy') dateOrder = askedOrder
    else if (fits.dmy && !fits.mdy) dateOrder = 'dmy'
    else if (fits.mdy && !fits.dmy) dateOrder = 'mdy'
    else if (fits.dmy && fits.mdy) needsDateOrder = true
    const days = dateOrder ? fits[dateOrder] : null
    if (days) {
      runs.forEach((row, i) => {
        const offset = days[i].n - days[0].n
        row.week = Math.floor(offset / 7) + 1
        row.pos = offset % 7
        row.when = `${days[i].d} ${MONTH_NAMES[days[i].m - 1]}`
      })
      for (const row of rows) if (row.dist === null) row.week = runs.findLast((run) => run.line <= row.line)?.week ?? 1
    }
  }
  for (const row of rows) delete row.date

  const count = (unit) => runs.filter((row) => row.unit === unit && !row.named).length
  const bare = count(null)
  const written = count('km') && count('mi') ? null : count('km') ? 'km' : count('mi') ? 'mi' : null
  const bareUnit = askedUnit === 'km' || askedUnit === 'mi' ? askedUnit : (hint ?? written)
  const unit = count('mi') > count('km') ? 'mi' : count('km') ? 'km' : (bareUnit ?? 'km')
  if (bareUnit) for (const row of runs) row.unit ??= bareUnit
  return {
    rows,
    unit,
    needsUnit: bare > 0 && !bareUnit,
    needsDateOrder,
    dateOrder,
    cut: source.length > MAX_CHARS || all.length > MAX_LINES,
    rests,
  }
}

/** A row's distance in `unit`. A marathon is 26.2 miles to people who count in miles, not 26.22. */
export function distanceIn(row, unit) {
  if (row.named && unit === 'mi') return row.named === 'half' ? 13.1 : row.named === 'marathon' ? 26.2 : 3.1
  if ((row.unit ?? unit) === unit) return row.dist
  return Math.round((row.unit === 'mi' ? row.dist * KM_PER_MILE : row.dist / KM_PER_MILE) * 100) / 100
}
