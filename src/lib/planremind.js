// A weekly reminder to come back to a kept plan, as a calendar file (RFC 5545) made in the browser. A calendar is often
// shared or synced to a company, so it holds no distance, no name of a plan and nothing about how the runner feels.
import { calendarFile, escaped, icsDay, versionLines } from './icsfile.js'
import { calendarOf, dayNumber, isoOf, weekdayOf, weekOn } from './planfill.js'
import { spanOf } from './planrest.js'

export const REMIND_HOUR = 19
export const FILE_NAME = 'plan-check-reminder.ics'
// With no day to count from: a week that starts next cannot end tomorrow. A day nearer than this ends the week before.
const LEAST_DAYS = 3

/** The first day of the week `from` as it is run now, as a number. With whole weeks lost the rest of the plan moves along, as in checkPlan. */
export const beginsNow = (starts, now) => starts + Math.max(0, Math.floor((now - starts) / 7)) * 7

/**
 * The evenings to come back on: `{ first, count, known }`, `first` as '2027-01-10' and one each week after it, or null when none is left.
 * Each is the last day of a plan week that another week follows: after the last week there is nothing left to check.
 * `known` says that the day the plan started gave the weekday. Without it, `weekday` (0 for Monday) is the runner's own choice.
 * The first is tomorrow at the earliest: today the runner is here.
 * Before the first week is over (`from` null) there is nothing to count from but that day, which may be still to come.
 */
export function reminderDays({ check, from, started, today, weekday }) {
  const { first, last } = spanOf(check)
  const now = dayNumber(today)
  if (from === null) {
    if (dayNumber(started) === null) return null
    const week = weekOn(check, started, today) ?? first
    const end = dayNumber(started) + (week - first) * 7 + 6
    const isToday = end === now
    return last - week > isToday ? { first: isoOf(end + isToday * 7), count: last - week - isToday, known: true } : null
  }
  if (from >= last) return null
  const known = calendarOf(check, started, today) !== null
  const soonest = now + LEAST_DAYS
  let day = known
    ? beginsNow(dayNumber(started) + (from - first) * 7, now) + 6
    : soonest + ((weekday - weekdayOf(isoOf(soonest)) + 7) % 7)
  let count = last - from
  if (day <= now) {
    day += 7
    count--
  }
  return count > 0 ? { first: isoOf(day), count, known } : null
}

/** The day of the last reminder. */
export const lastDay = ({ first, count }) => isoOf(dayNumber(first) + (count - 1) * 7)

/**
 * The calendar file. The time has no zone, so it is the evening wherever the runner is, before and after a clock change. `id` is kept with
 * the plan: the same event comes back with a later SEQUENCE, and a calendar can replace the one it has.
 */
export function reminderFile({ first, count }, { id, origin, now = new Date() }) {
  // The front page shows which week it is and asks about the one before.
  const link = `${origin}/`
  const title = 'Weekly plan check'
  return calendarFile([[
    ...versionLines(`plan-check-${id}`, now),
    `DTSTART:${icsDay(first)}T${REMIND_HOUR}0000`,
    'DURATION:PT10M',
    ...(count > 1 ? [`RRULE:FREQ=WEEKLY;COUNT=${count}`] : []),
    `SUMMARY:${title}`,
    `DESCRIPTION:${escaped(`Say how the week went and get the next one checked.\nOpen this on the device and in the browser that keep your plan:\n${link}`)}`,
    `URL:${link}`,
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${title}`,
    'TRIGGER:PT0M',
    'END:VALARM',
  ]])
}
