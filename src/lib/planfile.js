// Opens a plan that was saved as a file. It is read here, in the browser, and goes into the same box as a pasted
// plan: the file itself is never sent or kept.
import { MAX_LINES } from '../../shared/engine/plan-read.js'

export const MAX_FILE = 2_000_000
export const FILE_TYPES = '.csv,.tsv,.txt,.md,.ics,text/plain,text/csv,text/calendar,text/tab-separated-values'

const DISTANCE = /\d ?-?(?:km|k|kms|kilomet(?:re|er)s?|mi|miles?|miler)(?!\p{L})|marathon|parkrun/iu
const TRAINING = /\b(?:runs?|running|jog|tempo|intervals?|strides|hills?|fartlek|race|rest day|long run|easy)\b/i

const pad = (n) => String(n).padStart(2, '0')
const plain = (text) => text.replace(/\\n/gi, ', ').replace(/\\([,;\\])/g, '$1').replace(/\s+/g, ' ').trim()

/** The day an event starts on, for whoever reads this: a time in UTC is moved to the clock of this device. */
function dayOf(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim())
  if (!m) return null
  if (!m[7]) return `${m[1]}-${m[2]}-${m[3]}`
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])))
  return Number.isNaN(at.getTime()) ? null : `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

/**
 * A calendar file as lines of a plan, "2027-01-10: Long run 18 km", in the order of their days. Events that name no
 * distance and no training, such as a dentist, are left out and counted.
 */
export function calendarLines(text) {
  const events = []
  let event = null
  let left = 0
  let repeats = 0
  // A long line goes on in the next one after a space. The last event may have lost its end when it was copied.
  for (const line of `${text}\nEND:VEVENT`.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')) {
    if (/^BEGIN:VEVENT/i.test(line)) event = {}
    else if (/^END:VEVENT/i.test(line) && event) {
      const title = plain(event.SUMMARY ?? '')
      // Cut at a space: half of "18 km" would be another run.
      const about = plain(event.DESCRIPTION ?? '').replace(/^(.{0,200})(?: .*)?$/, '$1').slice(0, 200)
      const day = dayOf(event.DTSTART ?? '')
      const said = DISTANCE.test(title) || !DISTANCE.test(about) ? title : `${title}, ${about}`
      if (day && (DISTANCE.test(said) || TRAINING.test(said))) {
        events.push({ day, said })
        if (event.RRULE) repeats++
      } else left++
      event = null
    } else if (event) {
      const m = /^(SUMMARY|DESCRIPTION|DTSTART|RRULE)(?:;[^:]*)?:(.*)$/i.exec(line)
      if (m) event[m[1].toUpperCase()] ??= m[2]
    }
  }
  events.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
  return { text: events.map(({ day, said }) => `${day}: ${said}`).join('\n'), left, repeats, count: events.length }
}

/**
 * The events of a calendar, in text that was pasted or in a file, as lines of a plan, with what stands around them kept: `{ text, note }`.
 * Null when there is no calendar in it, or no run in the calendar.
 */
export function readCalendar(text, name = 'calendar') {
  const all = text.replace(/\r\n?/g, '\n')
  const from = all.search(/^(?:BEGIN:VCALENDAR|BEGIN:VEVENT)[ \t]*$/im)
  if (from < 0) return null
  const close = [...all.matchAll(/^END:(?:VCALENDAR|VEVENT)[ \t]*$/gim)].at(-1)
  const open = [...all.matchAll(/^BEGIN:VEVENT[ \t]*$/gim)].at(-1)
  const end = close && close.index > (open?.index ?? 0) ? close.index + close[0].length : all.length
  const { text: lines, left, repeats, count } = calendarLines(all.slice(from, end))
  if (!count) return null
  return {
    text: [all.slice(0, from).trim(), lines, all.slice(end).trim()].filter(Boolean).join('\n'),
    note: [
      `${count} ${count === 1 ? 'event' : 'events'} read from the ${name}.`,
      left ? `${left} ${left === 1 ? 'was' : 'were'} left out: no distance and no word about running.` : null,
      repeats ? `${repeats} ${repeats === 1 ? 'event repeats: only its first day is' : 'events repeat: only their first days are'} read.` : null,
      count > MAX_LINES ? `Only the first ${MAX_LINES} are checked.` : null,
    ].filter(Boolean).join(' '),
  }
}

const copyInstead = (what) => `This is ${what}. Open it, select the plan, copy it and paste it here.`

/** What a file holds: `{ text, note }`, or `{ error }` in words when there is no plan to be had from it. */
export function planFromBytes(bytes) {
  if (bytes.length > MAX_FILE) return { error: 'This file is too big for a plan. Open it, and copy only the plan.' }
  const start = String.fromCharCode(...bytes.slice(0, 5))
  if (start.startsWith('%PDF')) return { error: copyInstead('a PDF') }
  if (start.startsWith('PK') || start.startsWith('\u00d0\u00cf')) return { error: copyInstead('an Excel or Word file') }
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  const text = new TextDecoder(wide).decode(bytes)
  if (text.includes('\u0000')) return { error: 'We could not read this file as text. Open it, copy the plan and paste it here.' }
  if (!text.trim()) return { error: 'This file is empty.' }
  if (!/^\s*BEGIN:VCALENDAR/i.test(text)) return { text, note: null }
  return readCalendar(text, 'calendar file') ?? { error: 'We found no runs in this calendar file.' }
}

export async function planFromFile(file) {
  if (file.size > MAX_FILE) return planFromBytes({ length: file.size })
  try {
    return planFromBytes(new Uint8Array(await file.arrayBuffer()))
  } catch {
    return { error: 'We could not open this file. Open it, copy the plan and paste it here.' }
  }
}
