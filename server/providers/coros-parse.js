import { parseWithBigIds } from './mcp.js'
import { toNumber } from './util.js'

// COROS says its tool replies are written for AI apps and can change at any time. These readers
// accept JSON, "key: value" text and Markdown tables, and take only what we need from them.

const key = (name) => name.toLowerCase().replace(/[^a-z]/g, '')
const LABEL_KEYS = new Set(['labelid', 'activityid'])
const TYPE_KEYS = new Set(['sporttype', 'sporttypecode', 'sportcode'])
const NAME_KEYS = new Set(['sport', 'sportname', 'sporttypename'])
const START_KEYS = new Set(['starttimestamp', 'starttime'])

export function replyText(result) {
  return (result?.content ?? [])
    .map((part) => (typeof part?.text === 'string' ? part.text : part?.resource?.text ?? ''))
    .join('\n')
}

function tryJson(text) {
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
  for (const part of result?.content ?? []) {
    const text = (part?.text ?? part?.resource?.text ?? '').trim()
    if (!text) continue
    const whole = tryJson(text)
    if (whole) {
      found.push(whole)
      continue
    }
    for (const match of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) {
      const value = tryJson(match[1])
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
  const count = (block) => (block.match(new RegExp(LABEL, 'gi')) ?? []).length
  const splits = [/^(?=[#\s*]*\d+[.)]\s)/m, /\n\s*\n/, /\r?\n/]
  for (const split of splits) {
    const blocks = text.split(split)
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
  const claimed = Number(text.match(/\b(\d+)\s+(?:sport\s+)?(?:records?|activit(?:y|ies))\b/i)?.[1] ?? 0)
  const looksListed = claimed > 0 || /^\s*\d+[.)]\s.*\d{4}-\d\d-\d\d/m.test(text) || LABEL.test(text)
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
  for (const part of result?.content ?? []) if (part?.type === 'resource_link' && part.uri) links.add(part.uri)
  for (const match of replyText(result).matchAll(/https:\/\/[^\s<>"'`|\\]+/gi)) {
    links.add(match[0].replace(/[).,;\]]+$/, ''))
  }
  return [...links].sort((a, b) => Number(/\.fit\b/i.test(b)) - Number(/\.fit\b/i.test(a)))
}

/** FIT bytes sent inside a reply as base64, or null. */
export function readInlineFile(result) {
  for (const part of result?.content ?? []) {
    const blob = part?.resource?.blob ?? (part?.type === 'resource' ? part.blob : null)
    if (typeof blob === 'string' && blob.length > 16) return Buffer.from(blob, 'base64')
  }
  return null
}

function minutesOf(text) {
  const words = String(text)
  const hours = words.match(/(\d+)\s*h(?:ours?|rs?)?\b|(\d+)\s*h(?=\d|\s*\d)/i)
  const minutes = words.match(/(\d+)\s*m(?:in(?:ute)?s?)?\b/i)
  if (hours || minutes) return Number(hours?.[1] ?? hours?.[2] ?? 0) * 60 + Number(minutes?.[1] ?? 0)
  const clock = words.match(/^\s*(\d{1,2}):(\d\d)(?::\d\d)?\b/)
  return clock ? Number(clock[1]) * 60 + Number(clock[2]) : null
}

/** Nights from querySleepOverview: [{ date, minutes }], date being the wake-up date. */
export function readSleep(result) {
  const nights = new Map()
  const add = (date, minutes) => {
    if (date && minutes > 0 && minutes < 24 * 60 && !nights.has(date)) nights.set(date, Math.round(minutes))
  }
  for (const json of replyJson(result)) {
    walk(json, (object) => {
      const entries = Object.entries(object)
      const date = entries.find(([name, value]) => /date|day/i.test(name) && /^\d{4}-?\d\d-?\d\d$/.test(String(value)))?.[1]
      if (!date) return
      const sleeps = entries.filter(([name, value]) => /sleep/i.test(name) && !/score|ratio|nap|awake|start|end|window|deep|light|rem/i.test(name) &&
        (typeof value === 'number' || typeof value === 'string'))
      const [name, value] = sleeps.find(([label]) => /main/i.test(label)) ?? sleeps[0] ?? []
      if (!name) return
      const number = toNumber(value)
      // A bare number counts only when its name says the unit.
      const minutes = number === null ? minutesOf(value) : /min/i.test(name) ? number : /sec/i.test(name) ? number / 60 : null
      add(String(date).replace(/^(\d{4})-?(\d\d)-?(\d\d)$/, '$1-$2-$3'), minutes)
    })
  }
  if (nights.size) return [...nights].map(([date, minutes]) => ({ date, minutes }))
  const blocks = replyText(result).split(/^(?=[#*\s]*\d{4}-\d\d-\d\d\b)/m)
  for (const block of blocks) {
    const date = block.match(/^[#*\s]*(\d{4}-\d\d-\d\d)\b/)?.[1]
    const line = (pattern) => block.match(pattern)?.[1]
    const text = line(/main sleep(?! window)[^:\n]*:\s*\**\s*([^\n]+)/i) ??
      line(/(?:daily|total) sleep[^:\n]*:\s*\**\s*([^\n]+)/i) ??
      line(/\bsleep(?: duration| time)?\s*:\s*\**\s*([^\n]+)/i)
    if (date && text) add(date, minutesOf(text))
  }
  return [...nights].map(([date, minutes]) => ({ date, minutes }))
}
