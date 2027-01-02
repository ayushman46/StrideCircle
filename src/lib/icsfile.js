// What every calendar file of Plan check is made with (RFC 5545): the frame, the folding, the escaping, the names of events and the
// download. Made in the browser, so nothing is asked of the server. What stands in the events is the work of planremind.js and plancalendar.js.

const sizeOf = (text) => new TextEncoder().encode(text).length

/** A text as the value of a property. A line break is two letters there. */
export const escaped = (text) => text.replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n')

/** A line of at most 75 bytes, and the rest of it on lines that begin with a space. No letter is cut in two. */
export function folded(line) {
  const lines = ['']
  for (const letter of line) {
    if (sizeOf(lines.at(-1) + letter) > 75) lines.push(' ')
    lines[lines.length - 1] += letter
  }
  return lines.join('\r\n')
}

/** '2027-01-10' as a calendar writes a day. */
export const icsDay = (iso) => iso.replaceAll('-', '')

/** What says which event this is and which version of it: the same `uid` with a later SEQUENCE lets a calendar replace the one it has. */
export const versionLines = (uid, now) => [
  `UID:${uid}`,
  `DTSTAMP:${now.toISOString().replace(/\.\d+|[-:]/g, '')}`,
  `SEQUENCE:${Math.floor(now.getTime() / 60_000)}`,
]

/** A whole file from the lines of its events. No METHOD: this is no invitation. */
export const calendarFile = (events) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Stride Circle//Plan check//EN', 'CALSCALE:GREGORIAN', ...events.flatMap((lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']), 'END:VCALENDAR']
    .map((line) => `${folded(line)}\r\n`).join('')

/** A name for events that no other has, and that says nothing about the runner. */
export const newEventId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** Hands a calendar file to the browser. */
export function saveCalendar(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // Safari still reads it after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
