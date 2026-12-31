import { MAX_FILE_BYTES } from '../import/index.js'
import { parseWithBigIds } from './mcp.js'
import { toNumber } from './util.js'

// COROS says its tool replies are written for AI apps and can change at any time. These readers
// accept JSON, "key: value" text and Markdown tables, and take only what we need from them.
//
// Every pattern here must stay linear in the length of the text, because a reply can be long and Node does
// nothing else while a pattern runs. So: after ^ with the m flag only [ \t], never \s, and bounded counts.

const key = (name) => name.toLowerCase().replace(/[^a-z]/g, '')
const MAX_FENCED = 50
const LABEL_KEYS = new Set(['labelid', 'activityid'])
const TYPE_KEYS = new Set(['sporttype', 'sporttypecode', 'sportcode'])
const NAME_KEYS = new Set(['sport', 'sportname', 'sporttypename'])
const START_KEYS = new Set(['starttimestamp', 'starttime'])

/** The parts of a reply. A reply in a shape nobody promised has none. */
const partsOf = (result) => (Array.isArray(result?.content) ? result.content : [])
const textOf = (part) => [part?.text, part?.resource?.text].find((text) => typeof text === 'string') ?? ''

export function replyText(result) {
  return partsOf(result).map(textOf).join('\n')
}

function tryJson(text) {
  if (!/^\s*[{[]/.test(text)) return null // not an object or list, and a failed JSON.parse is slow
  try {
    const value = parseWithBigIds(text)
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

/** Every JSON document in a reply: structured content, whole text, or fenced blocks inside text. */
export function replyJson(result) {
  const found = []
  if (result?.structuredContent) found.push(result.structuredContent)
  for (const part of partsOf(result)) {
    const text = textOf(part).trim()
    if (!text) continue
    const whole = tryJson(text)
    if (whole) {
      found.push(whole)
      continue
    }
    // The odd parts sit between two fences. The last part has no closing fence.
    const parts = text.split('```')
    for (let i = 1; i < Math.min(parts.length - 1, MAX_FENCED * 2); i += 2) {
      const value = tryJson(parts[i].replace(/^json/i, ''))
      if (value) found.push(value)
    }
  }
  return found
}

export function walk(value, visit, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 12) return
  if (!Array.isArray(value)) visit(value)
  for (const child of Object.values(value)) walk(child, visit, depth + 1)
}

export const pick = (object, names) => {
  for (const [name, value] of Object.entries(object)) {
    if (names.has(key(name)) && value !== null && typeof value !== 'object') return value
  }
  return null
}

function toMs(value) {
  if (value === null || value === undefined) return null
  const number = toNumber(value)
  if (number !== null) return number > 1e11 ? number : number > 1e8 ? number * 1000 : null
  // A local time without an offset is not safe to use as a UTC time.
  return /(Z|[+-]\d\d:?\d\d)$/.test(String(value)) ? toNumber(Date.parse(value)) : null
}

function record({ labelId, sportType, sportName, start }) {
  const id = String(labelId ?? '').trim()
  const type = toNumber(sportType)
  if (!/^[\w-]{4,64}$/.test(id) || !Number.isInteger(type)) return null
  return { labelId: id, sportType: type, sportName: sportName ? String(sportName).trim() : null, startMs: toMs(start) }
}

const LABEL = /(?:label|activity)[\s_-]*id[`"'*]*[ \t]*[:=][ \t`"'*]*([\w-]{4,64})/i
const TYPE = /sport[\s_-]*(?:type|code)(?:[\s_-]*code)?[`"'*]*[ \t]*[:=][ \t`"'*]*(\d{1,6})/i
const START = /start[\s_-]*time(?:stamp)?[`"'*]*[ \t]*[:=][ \t`"'*]*(\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d)|\d{9,14})/i

function fromBlock(block) {
  const heading = block.trim().split('\n')[0].replace(/^[#\s]*\d+[.)]\s*/, '')
  return record({
    labelId: block.match(LABEL)?.[1],
    sportType: block.match(TYPE)?.[1] ?? heading.match(/\((\d{1,6})\)/)?.[1],
    sportName: heading.match(/^[*_\s]*([^(|:—–\d]+)/)?.[1]?.replace(/[*_]/g, '').trim(),
    start: block.match(START)?.[1],
  })
}

function fromTable(lines) {
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim().replace(/[`*]/g, ''))
  const records = []
  let columns = null
  for (const line of lines) {
    if (!line.includes('|')) {
      columns = null
      continue
    }
    const row = cells(line)
    const names = row.map(key)
    if (names.some((name) => LABEL_KEYS.has(name))) {
      columns = names
      continue
    }
    if (!columns || row.every((cell) => /^:?-*:?$/.test(cell))) continue
    const cell = (wanted) => row[columns.findIndex((name) => wanted.has(name))]
    const sport = cell(NAME_KEYS)
    records.push(record({
      labelId: cell(LABEL_KEYS),
      sportType: cell(TYPE_KEYS) ?? sport?.match(/\((\d{1,6})\)/)?.[1],
      sportName: sport?.replace(/\(\d+\)/, ''),
      start: cell(START_KEYS),
    }))
  }
  return records.filter(Boolean)
}

function fromText(text) {
  const lines = text.split(/\r?\n/)
  const table = fromTable(lines)
  if (table.length) return table
  const labels = new RegExp(LABEL, 'gi')
  const count = (block) => (block.match(labels) ?? []).length
  const splits = [/^(?=[#* \t]*\d{1,6}[.)]\s)/m, /\n[ \t\r]*\n/, /\r?\n/]
  for (const split of splits) {
    const blocks = text.split(split).filter((block) => /\w/.test(block))
    if (blocks.some((block) => count(block) > 1)) continue
    const records = blocks.map(fromBlock).filter(Boolean)
    if (records.length) return records
  }
  return []
}

/**
 * Activities listed by querySportRecords. `unreadable` is true when the reply clearly lists
 * activities but none could be read, so a format change is reported instead of looking like "no runs".
 */
export function readActivities(result) {
  const seen = new Map()
  const add = (item) => {
    if (item && !seen.has(item.labelId)) seen.set(item.labelId, item)
  }
  for (const json of replyJson(result)) {
    walk(json, (object) => add(record({
      labelId: pick(object, LABEL_KEYS),
      sportType: pick(object, TYPE_KEYS),
      sportName: pick(object, NAME_KEYS),
      start: pick(object, START_KEYS),
    })))
  }
  const text = replyText(result)
  if (!seen.size) fromText(text).forEach(add)
  const claimed = Number(text.match(/\b(\d{1,6})[ \t]{1,9}(?:sport[ \t]{1,9})?(?:records?|activit(?:y|ies))\b/i)?.[1] ?? 0)
  const looksListed = claimed > 0 || /^[ \t]*\d{1,6}[.)]\s.*\d{4}-\d\d-\d\d/m.test(text) || LABEL.test(text)
  return { activities: [...seen.values()], unreadable: !seen.size && looksListed }
}

/** false only when the name is clearly another sport. null when the name says nothing useful. */
export function nameSaysRun(name) {
  if (!name) return null
  if (/\b(run|running|runs|jog|jogging)\b/i.test(name)) return true
  return /bik|cycl|\bride\b|swim|walk|hik|ski|snow|row|strength|gym|yoga|pilates|cardio|climb|boulder|surf|paddl|kayak|mountaineer|skat|jump|tennis|golf|sail/i.test(name)
    ? false
    : null
}

/** 'run', 'trail' or 'treadmill' from a sport name, or null when the name does not say it is a run. */
export function runKind(name) {
  if (!nameSaysRun(name)) return null
  if (/\b(treadmill|indoor)\b/i.test(name)) return 'treadmill'
  return /\btrail\b/i.test(name) ? 'trail' : 'run'
}

/** The link without the punctuation that ends the sentence around it. */
function trimLink(link) {
  let end = link.length
  while (end > 0 && ').,;]'.includes(link[end - 1])) end -= 1
  return link.slice(0, end)
}

/** Download links from a reply, best guess first. The caller still checks each address. */
export function readLinks(result) {
  const links = new Set()
  for (const json of replyJson(result)) {
    walk(json, (object) => {
      for (const value of Object.values(object)) {
        if (typeof value === 'string' && /^https:\/\//i.test(value.trim())) links.add(value.trim())
      }
    })
  }
  for (const part of partsOf(result)) if (part?.type === 'resource_link' && typeof part.uri === 'string') links.add(part.uri)
  for (const match of replyText(result).matchAll(/https:\/\/[^\s<>"'`|\\]+/gi)) {
    links.add(trimLink(match[0]))
  }
  return [...links].sort((a, b) => Number(/\.fit\b/i.test(b)) - Number(/\.fit\b/i.test(a)))
}

const MAX_BASE64 = Math.ceil((MAX_FILE_BYTES * 4) / 3) + 4

/** The bytes when text is base64 of a FIT file or of a gzip file, or null. */
function decodeFile(value) {
  const base64 = value.trim().replace(/^data:[^,]*;base64,/i, '')
  if (base64.length < 32 || base64.length > MAX_BASE64 || !/^[\w+/=-]+$/.test(base64)) return null
  const head = Buffer.from(base64.slice(0, 24), 'base64')
  const isFile = head.toString('latin1', 8, 12) === '.FIT' || (head[0] === 0x1f && head[1] === 0x8b)
  return isFile ? Buffer.from(base64, 'base64') : null
}

/**
 * FIT bytes sent inside a reply as base64, or null. COROS does not document how the file is wrapped, so a
 * base64 string is also accepted as plain text or as any value in JSON, once its bytes show it is a file.
 */
export function readInlineFile(result) {
  for (const part of partsOf(result)) {
    const blob = part?.resource?.blob ?? (part?.type === 'resource' ? part.blob : null)
    if (typeof blob === 'string' && blob.length > 16) return Buffer.from(blob, 'base64')
  }
  for (const part of partsOf(result)) {
    const file = typeof part?.text === 'string' ? decodeFile(part.text) : null
    if (file) return file
  }
  let found = null
  for (const json of replyJson(result)) {
    walk(json, (object) => {
      for (const value of Object.values(object)) found ??= typeof value === 'string' ? decodeFile(value) : null
    })
  }
  return found
}

function minutesOf(text) {
  const words = String(text).slice(0, 200).trim()
  const hours = words.match(/(\d{1,4})[ \t]{0,9}h(?:(?:ours?|rs?)?\b|(?=[ \t]{0,9}\d))/i)
  const minutes = words.match(/(\d{1,4})[ \t]{0,9}m(?:in(?:ute)?s?)?\b/i)
  if (hours || minutes) return Number(hours?.[1] ?? 0) * 60 + Number(minutes?.[1] ?? 0)
  const clock = words.match(/^(\d{1,2}):(\d\d)(?::\d\d)?\b/)
  return clock ? Number(clock[1]) * 60 + Number(clock[2]) : null
}

/** The value after the first line that starts with one of these labels, on that line or on the next one. */
function valueAfter(lines, label) {
  for (let i = 0; i < lines.length; i += 1) {
    const at = lines[i].search(label)
    const colon = at === -1 ? -1 : lines[i].indexOf(':', at)
    if (colon === -1) continue
    const value = [lines[i].slice(colon + 1), lines[i + 1] ?? ''].map((text) => text.replaceAll('*', '').trim()).find(Boolean)
    if (value) return value
  }
  return null
}

function isRealDay(date) {
  const time = Date.parse(`${date}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date)
}

/** Nights from querySleepOverview: [{ date, minutes }], date being the wake-up date. */
export function readSleep(result) {
  const nights = new Map()
  // A long number such as an activity id can look like a date without dashes. Only a day of the calendar counts.
  const add = (date, minutes) => {
    const whole = Math.round(minutes)
    if (date && whole > 0 && whole < 24 * 60 && !nights.has(date) && isRealDay(date)) nights.set(date, whole)
  }
  for (const json of replyJson(result)) {
    walk(json, (object) => {
      const entries = Object.entries(object)
      const isDate = ([name, value]) => /date|day/i.test(name) && /^\d{4}-?\d\d-?\d\d$/.test(String(value))
      const date = entries.find(isDate)?.[1]
      if (!date) return
      // The date can be called "sleepDate". It is the date, and never the length of the sleep.
      const sleeps = entries.filter((entry) => !isDate(entry) && /sleep/i.test(entry[0]) &&
        !/score|ratio|nap|awake|start|end|window|deep|light|rem/i.test(entry[0]) &&
        (typeof entry[1] === 'number' || typeof entry[1] === 'string'))
      const lengths = sleeps.map(([name, value]) => {
        const number = toNumber(value)
        // A bare number counts only when its name says the unit.
        const minutes = number === null ? minutesOf(value) : /min/i.test(name) ? number : /sec/i.test(name) ? number / 60 : null
        return { name, minutes }
      }).filter(({ minutes }) => minutes !== null)
      // A field such as "sleepType" is not a length, so the first one that is counts, the main sleep before any other.
      const length = lengths.find(({ name }) => /main/i.test(name)) ?? lengths[0]
      if (length) add(String(date).replace(/^(\d{4})-?(\d\d)-?(\d\d)$/, '$1-$2-$3'), length.minutes)
    })
  }
  if (nights.size) return [...nights].map(([date, minutes]) => ({ date, minutes }))
  const blocks = replyText(result).split(/^(?=[#* \t]*\d{4}-\d\d-\d\d\b)/m)
  for (const block of blocks) {
    const date = block.match(/^[#* \t]*(\d{4}-\d\d-\d\d)\b/)?.[1]
    if (!date) continue
    const lines = block.split('\n').map((line) => line.slice(0, 500))
    const text = valueAfter(lines, /main sleep(?! window)/i) ?? valueAfter(lines, /(?:daily|total) sleep/i) ??
      valueAfter(lines, /\bsleep(?: duration| time)?[ \t*]{0,9}:/i)
    if (text) add(date, minutesOf(text))
  }
  return [...nights].map(([date, minutes]) => ({ date, minutes }))
}
