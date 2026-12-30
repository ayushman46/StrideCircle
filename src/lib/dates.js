// Calendar days where the runner is now, not in UTC.
const pad = (number) => String(number).padStart(2, '0')

export const localDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export const dayBefore = (days, now = new Date()) =>
  localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12))

/** Whole minutes east of UTC: 330 in India, -300 in New York in winter. */
export const utcOffsetMin = (now = new Date()) => Math.round(-now.getTimezoneOffset()) || 0

const offsetKey = (user, offsetMin) => `${user.id}:${offsetMin}`

/** The key to remember once the offset has been sent, or null when there is nothing to send. */
export function offsetToSend({ user, offsetMin, lastSent }) {
  if (!user || user.profile?.utcOffsetMin === offsetMin) return null
  const key = offsetKey(user, offsetMin)
  return key === lastSent ? null : key
}

// Races count for 90 days from the start of the day in UTC, so the 90th day back is already too old.
const RACE_DAYS = 89

export function raceDateProblem(day, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'Choose the day you ran it.'
  if (day > localDay(now)) return 'That day is in the future. Choose the day you ran it.'
  if (day < dayBefore(RACE_DAYS, now)) return 'That is over 90 days ago, too old to say how fast you are now. Use a newer race.'
  return null
}

export const WHEN = [
  { value: 3, label: 'This past week' },
  { value: 11, label: '1 to 2 weeks ago' },
  { value: 21, label: '2 to 4 weeks ago' },
]

/** The choice that matches a saved date, so changing the distance does not quietly change the day. */
export function whenFor(iso, nowMs = Date.now()) {
  const days = (nowMs - Date.parse(iso)) / 86_400_000
  if (!(days > 7) || days > 31) return WHEN[0].value
  return days <= 14 ? WHEN[1].value : WHEN[2].value
}
