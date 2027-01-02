import { MAX_DISTANCE_M, MAX_SEC, MAX_SPEED, ImportError, positive } from '../../../shared/import/limits.js'
import { isRunning } from './sport.js'

const MAX_ROWS = 50_000
const MAX_COLUMNS = 400
const MAX_DISTANCES = 4 // columns called Distance. The export has two.

/** Rows of cells. Quotes may hold commas, line ends and doubled quotes. */
export function csvRows(text) {
  const rows = []
  let row = []
  let at = 0
  while (at < text.length) {
    let cell
    if (text[at] === '"') {
      let end = at + 1
      for (;;) {
        end = text.indexOf('"', end)
        if (end === -1) throw new ImportError('CSV file ends inside a quote')
        if (text[end + 1] !== '"') break
        end += 2
      }
      cell = text.slice(at + 1, end).replaceAll('""', '"')
      at = end + 1
      if (at < text.length && !',\r\n'.includes(text[at])) throw new ImportError('CSV file has text after a quote')
    } else {
      const from = at
      while (at < text.length && text[at] !== ',' && text[at] !== '\n' && text[at] !== '\r') at += 1
      cell = text.slice(from, at)
    }
    row.push(cell)
    if (row.length > MAX_COLUMNS) throw new ImportError('CSV file has too many columns')
    if (text[at] === ',') {
      at += 1
      if (at < text.length) continue
      row.push('')
    } else {
      if (text[at] === '\r') at += 1
      if (text[at] === '\n') at += 1
    }
    if (row.length > 1 || row[0].trim()) rows.push(row)
    if (rows.length > MAX_ROWS) throw new ImportError('CSV file has too many rows', 'too-large')
    row = []
  }
  return rows
}

const UNITS = {
  km: 1000, kilometers: 1000, kilometres: 1000, m: 1, meters: 1, metres: 1, mi: 1609.344, mile: 1609.344, miles: 1609.344,
}

// "1,234" is 1234 in one country and 1.234 in another, so a comma is never read.
const number = (cell) => (/^\d+(?:\.\d+)?$/.test(cell?.trim() ?? '') ? positive(Number(cell)) : null)

function seconds(cell) {
  const m = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:\.\d+)?$/.exec(cell?.trim() ?? '')
  return m ? positive(Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) : number(cell)
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const EARLIEST_MS = Date.UTC(2000, 0, 1)
const LATEST_MS = Date.UTC(2100, 0, 1)

/**
 * The export writes UTC without saying so: "Dec 20, 2026, 6:00:00 AM". 03/04/2026 can be two days, so dates with the
 * month as a number are read only with the year first.
 */
export function startOf(cell) {
  const text = (cell ?? '').trim().replace(/\s+/g, ' ')
  const clock = '(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:\\.\\d+)?)?'
  let m
  let parts
  if ((m = new RegExp(`^(\\d{4})-(\\d{2})-(\\d{2})[T ]${clock} ?(?:Z|UTC)?$`).exec(text))) parts = [m[1], m[2] - 1, m[3], ...m.slice(4, 7)]
  else if ((m = new RegExp(`^(\\p{L}{3})\\p{L}*\\.? (\\d{1,2}),? (\\d{4}),? ${clock}(?: ?([AP]M))?$`, 'iu').exec(text))) {
    parts = [m[3], MONTHS.indexOf(m[1].toLowerCase()), m[2], ...m.slice(4, 8)]
  } else if ((m = new RegExp(`^(\\d{1,2}) (\\p{L}{3})\\p{L}*\\.?,? (\\d{4}),? ${clock}(?: ?([AP]M))?$`, 'iu').exec(text))) {
    parts = [m[3], MONTHS.indexOf(m[2].toLowerCase()), m[1], ...m.slice(4, 8)]
  } else return null
  const half = parts[6]?.toUpperCase()
  const [year, month, day, hour, minute, second] = parts.slice(0, 6).map((part) => Number(part ?? 0))
  if (month < 0 || month > 11 || minute > 59 || second > 59 || hour > 23 || (half && (hour < 1 || hour > 12))) return null
  const ms = Date.UTC(year, month, day, half ? (hour % 12) + (half === 'PM' ? 12 : 0) : hour, minute, second)
  // 31 February would become a day in March.
  return new Date(ms).getUTCDate() === day && ms >= EARLIEST_MS && ms < LATEST_MS ? ms : null
}

const scaled = (value, unit) => (value === null ? null : value * unit)

const MOST = 0.9 // of the rows have to agree before a unit is believed

/** What a metre count divided by the time has to look like for someone on foot. */
const onFoot = (metres, sec) => metres / sec >= 0.5 && metres / sec <= MAX_SPEED

/**
 * How to read the metres of a row, or null when that is not certain. Nothing in the export names the unit, but it
 * writes each distance twice: in km (or miles) and in metres. Two columns that differ by exactly that factor prove
 * both units. A single column is believed only when its numbers can be nothing but metres: km and miles are too much
 * alike to tell apart by the speed of a run.
 */
function metresReader(columns, rows, timeOf) {
  const stated = columns.find(({ unit }) => unit === 1) ?? columns.find(({ unit }) => unit)
  if (stated) return (row) => scaled(number(row[stated.at]), stated.unit)
  const agrees = (test, usable) => usable.length > 0 && usable.filter(test).length >= usable.length * MOST
  for (const unit of [UNITS.km, UNITS.miles]) {
    for (const long of columns) {
      for (const metres of columns) {
        if (long === metres) continue
        // The long one is rounded to 0.01.
        const fits = (row) => Math.abs(number(row[long.at]) * unit - number(row[metres.at])) <= unit * 0.006 + number(row[metres.at]) * 0.005
        const both = (row) => number(row[long.at]) !== null && number(row[metres.at]) !== null
        const usable = rows.filter(both)
        if (usable.length >= rows.length / 2 && agrees(fits, usable)) return (row) => (both(row) && fits(row) ? number(row[metres.at]) : null)
      }
    }
  }
  for (const { at } of columns) {
    const usable = rows.filter((row) => number(row[at]) !== null && timeOf(row) !== null)
    if (agrees((row) => onFoot(number(row[at]), timeOf(row)), usable)) return (row) => number(row[at])
  }
  return null
}

const many = (count, one, more) => (count === 1 ? one : `${count} ${more}`)

/**
 * A number with the marks of its country, "1,234.56" or "1.234,56", when `decimal` says which mark comes before the
 * decimals. "--" and everything else is null.
 */
function markedNumber(cell, decimal) {
  const group = decimal === '.' ? ',' : '.'
  const m = new RegExp(`^(\\d{1,3}(?:\\${group}\\d{3})+|\\d+)(?:\\${decimal}(\\d+))?$`).exec((cell ?? '').trim())
  return m ? positive(Number(`${m[1].replaceAll(group, '')}.${m[2] ?? '0'}`)) : null
}

/**
 * The mark before the decimals, as the numbers themselves show it: "10.08" can only be read in one way, "1,234" in two.
 * '.' when there are none to tell from, and null when the numbers speak for both.
 */
function decimalOf(cells) {
  const shown = new Set()
  for (const cell of cells) {
    const text = (cell ?? '').trim()
    const last = /([.,])(\d+)$/.exec(text)
    if (!last) continue
    const both = text.includes('.') && text.includes(',')
    if (text.split(last[1]).length > 2) shown.add(last[1] === '.' ? ',' : '.')
    else if (both || last[2].length !== 3) shown.add(last[1])
    else shown.add(`${last[1]}?`)
  }
  const sure = ['.', ','].filter((mark) => shown.has(mark))
  if (sure.length === 2) return null
  return sure[0] ?? (shown.size ? null : '.')
}

/** "1:02:03" and "00:30:08.4". Garmin Connect rounds some times to "1:22", hours and minutes, so two parts are never read. */
const longSeconds = (cell) => (/^\d+:\d{2}:\d{2}/.test(cell?.trim() ?? '') ? seconds(cell) : null)

/** The list of a runner's activities writes the clock on the wall, with no zone: on this device, the same clock. */
function wallStart(cell) {
  const ms = /^\d{4}-\d\d-\d\d[T ][\d:.]+$/.test(cell?.trim() ?? '') ? startOf(cell) : null
  if (ms === null) return null
  const wall = new Date(ms)
  const at = new Date(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), wall.getUTCHours(), wall.getUTCMinutes(), wall.getUTCSeconds())
  return { startAt: at.toISOString(), utcOffsetMin: Math.round((ms - at.getTime()) / 60_000) }
}

/** On a track the list may write metres between the km of the other rows. No single run is this many km or miles. */
const MOST_IN_LIST = 200

/**
 * The activity list of Garmin Connect, Activities.csv: `{ runs: [], whys, units: { km, mi }, longest }`. It writes its distances
 * with no unit, in the one the runner has set there, and nothing in it says which. So both answers are made, and the runner is asked.
 */
function runsFromList(rows, { type, date, distance, moving, time, elapsed }) {
  const ran = rows.filter((row) => isRunning(row[type] ?? ''))
  const others = rows.length - ran.length
  const whys = othersWhy(others)
  if (!ran.length) return { runs: [], whys: others ? whys : ['There are no activities in this file.'] }
  const decimal = decimalOf(ran.map((row) => row[distance]))
  if (!decimal) return { runs: [], whys: [...whys, 'The distances in this file can be read in two ways, so no run was taken from it.'] }
  const read = ran.map((row) => ({
    start: wallStart(row[date]),
    said: markedNumber(row[distance], decimal),
    sec: [moving, time].map((at) => longSeconds(row[at])).find((sec) => sec !== null) ?? null,
    // The whole time is no moving time, but nobody runs faster than it allows.
    whole: longSeconds(row[elapsed]),
  }))
  const inUnit = (unit) => {
    const runs = []
    let [undated, unmeasured] = [0, 0]
    for (const { start, said, sec, whole } of read) {
      const metres = said !== null && said < MOST_IN_LIST ? said * unit : null
      const least = sec ?? whole
      if (start === null) undated += 1
      else if (metres === null || (least !== null && (least > MAX_SEC || metres / least > MAX_SPEED))) unmeasured += 1
      else runs.push({ ...start, distanceM: Math.round(metres * 10) / 10, movingSec: sec === null ? null : Math.round(sec) })
    }
    return { runs, whys: leftOutWhys(undated, unmeasured) }
  }
  const units = { km: inUnit(UNITS.km), mi: inUnit(UNITS.mi) }
  if (!units.km.runs.length && !units.mi.runs.length) return { runs: [], whys: [...whys, ...units.km.whys] }
  const longest = read.filter(({ start, said }) => start && said !== null && said < MOST_IN_LIST).reduce((a, b) => (b.said > a.said ? b : a))
  return { runs: [], whys, units, longest: { said: longest.said, ...longest.start } }
}

const othersWhy = (others) => (others ? [many(others, '1 activity in this file is not a run.', 'activities in this file are not runs.')] : [])
const leftOutWhys = (undated, unmeasured) => [
  ...(undated ? [many(undated, '1 run in this file has a date that we could not read.', 'runs in this file have a date that we could not read.')] : []),
  ...(unmeasured ? [many(unmeasured, '1 run in this file has no distance that we can trust.', 'runs in this file have no distance that we can trust.')] : []),
]

/**
 * The list of activities from the full export of a running site, or from Garmin Connect (`runsFromList`): `{ runs, whys }`, or
 * null when the text is no table of activities at all. Columns are found by their names.
 */
export function runsFromCsv(text) {
  const rows = csvRows(text)
  const header = (rows.shift() ?? []).map((cell) => cell.trim().toLowerCase())
  const named = (...names) => header.flatMap((cell, at) => (names.includes(cell) ? [at] : []))
  const [listed] = named('date')
  if (named('activity type').length && listed !== undefined && !named('activity date').length && named('distance').length === 1) {
    const [type, distance, moving, time, elapsed] = ['activity type', 'distance', 'moving time', 'time', 'elapsed time'].map((name) => named(name)[0])
    return runsFromList(rows, { type, date: listed, distance, moving, time, elapsed })
  }
  const [type] = named('activity type')
  const [date] = named('activity date')
  const distances = header.flatMap((cell, at) => {
    const m = /^distance(?: ?[([](\w+)[)\]])?$/.exec(cell)
    return m && (!m[1] || UNITS[m[1]]) ? [{ at, unit: m[1] ? UNITS[m[1]] : null }] : []
  }).slice(0, MAX_DISTANCES)
  if (header.length < 2) return null
  if (type === undefined || date === undefined || !distances.length) {
    return { runs: [], whys: ['This table does not have the columns Activity Type, Distance and Date or Activity Date, in English.'] }
  }
  const moving = named('moving time')
  const elapsed = named('elapsed time')
  const firstOf = (row, columns) => columns.map((at) => seconds(row[at])).find((sec) => sec !== null) ?? null
  const ran = rows.filter((row) => isRunning(row[type] ?? ''))
  const others = rows.length - ran.length
  const whys = othersWhy(others)
  if (!ran.length) return { runs: [], whys: others ? whys : ['There are no activities in this file.'] }
  const metresOf = metresReader(distances, ran, (row) => firstOf(row, [...moving, ...elapsed]))
  if (!metresOf) {
    return { runs: [], whys: [...whys, 'This file does not make clear whether its distances are in km, miles or metres, so no run was taken from it.'] }
  }
  const runs = []
  let undated = 0
  let unmeasured = 0
  for (const row of ran) {
    const ms = startOf(row[date])
    const metres = metresOf(row)
    const sec = firstOf(row, moving)
    if (ms === null) undated += 1
    else if (metres === null || metres > MAX_DISTANCE_M || (sec !== null && (sec > MAX_SEC || metres / sec > MAX_SPEED))) unmeasured += 1
    else {
      runs.push({
        startAt: new Date(ms).toISOString(), utcOffsetMin: null, distanceM: Math.round(metres * 10) / 10, movingSec: sec === null ? null : Math.round(sec),
      })
    }
  }
  return { runs, whys: [...whys, ...leftOutWhys(undated, unmeasured)] }
}
