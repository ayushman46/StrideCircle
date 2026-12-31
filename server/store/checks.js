// What Postgres refuses, the memory store refuses too. Without this a test on the memory store passes with a value
// that makes the real database turn a whole batch away. Each check gives the value back as the database would
// store it, or fails with the same code the Supabase driver gives: 'database'.

import { StoreError } from './errors.js'

const MAX_INTEGER = 2_147_483_647
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const refuse = (what) => {
  throw new StoreError('database', what)
}
const missing = (value) => value === null || value === undefined
/** Wraps a check so that it also lets "no value" through. */
const orNull = (check) => (value, ...rest) => (missing(value) ? null : check(value, ...rest))

/** Text cannot hold a zero character, and half of a character pair cannot be sent as JSON that Postgres reads. */
export const text = (value, what = 'text') => {
  if (missing(value)) refuse(`${what} is missing`)
  const words = String(value)
  if (words.includes('\u0000') || !words.isWellFormed()) refuse(`${what} is not valid text`)
  return words
}

/** A number as JSON carries it: NaN and Infinity arrive as nothing at all. */
const asSent = (value) => (typeof value === 'number' && !Number.isFinite(value) ? null : value)

export const whole = (value, what = 'number', min = -MAX_INTEGER - 1, max = MAX_INTEGER) => {
  const sent = asSent(value)
  if (typeof sent !== 'number' || !Number.isInteger(sent) || sent < min || sent > max) refuse(`${what} is not a whole number in range`)
  return sent + 0
}

export const real = (value, what = 'number') => {
  const sent = asSent(value)
  if (typeof sent !== 'number') refuse(`${what} is not a number`)
  return sent + 0
}

export const flag = (value, what = 'flag') => (typeof value === 'boolean' ? value : refuse(`${what} is not true or false`))

export const oneOf = (value, allowed, what = 'value') => (allowed.includes(value) ? value : refuse(`${what} is not allowed`))

export const uuid = (value, what = 'id') => (typeof value === 'string' && UUID.test(value) ? value : refuse(`${what} is not an id`))

/** A moment, given back the one way the database gives it back. */
export const time = (value, what = 'time') => {
  const ms = value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : NaN
  if (Number.isNaN(ms)) refuse(`${what} is not a time`)
  const iso = new Date(ms).toISOString()
  // Years before 1 and after 9999 are written in a way Postgres does not read.
  return iso.length === 24 && iso >= '0001' ? iso : refuse(`${what} is out of range`)
}

export const day = (value, what = 'day') => {
  const valid = typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)
  return valid ? value : refuse(`${what} is not a date`)
}

/** A value for a JSON column, as it comes back: keys without a value gone, NaN as null, -0 as 0. */
export const json = (value, what = 'json') => {
  if (missing(value)) refuse(`${what} is missing`)
  let words
  try {
    words = JSON.stringify(value)
  } catch {
    refuse(`${what} cannot be written as JSON`)
  }
  if (words === undefined || words.includes('\\u0000') || !words.isWellFormed() || /\\ud[89a-f][0-9a-f]{2}/i.test(words.replaceAll('\\\\', ''))) {
    refuse(`${what} holds text that is not valid`)
  }
  return JSON.parse(words)
}

export const maybe = {
  text: orNull(text), whole: orNull(whole), real: (value, what) => (missing(asSent(value)) ? null : real(value, what)),
  oneOf: orNull(oneOf), uuid: orNull(uuid), time: orNull(time), json: (value, what) => (missing(value) ? null : json(value, what)),
}
/** As `maybe.whole`, for a number that JSON would have sent as nothing. */
maybe.whole = (value, what, min, max) => (missing(asSent(value)) ? null : whole(value, what, min, max))

/** No longer than `max` characters, counted as Postgres counts them: an emoji is one. */
export const within = (words, max, what = 'text', min = 0) => {
  const length = [...words].length
  return length >= min && length <= max ? words : refuse(`${what} is too long or too short`)
}
