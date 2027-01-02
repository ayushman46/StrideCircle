import { XMLParser } from 'fast-xml-parser'
import { ImportError, MAX_FILE_BYTES } from './limits.js'

/**
 * A reader for one kind of XML file. `lists` are the names that can stand more than once. The website passes MOST_IN_TAG
 * as `mostInTag`: it reads files of any origin on the runner's own phone. The server reads only what a brand sends.
 */
export const MOST_IN_TAG = 10_000

export function xmlReader(kind, lists) {
  const names = new Set(lists)
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@',
    removeNSPrefix: true,
    parseTagValue: false,
    processEntities: false,
    htmlEntities: false,
    maxNestedTags: 40,
    isArray: (name) => names.has(name),
  })
  return (input, mostInTag = Infinity) => {
    if (typeof input !== 'string') throw new ImportError(`Not a ${kind} file`)
    // A letter takes 1 to 3 bytes, so most files need not be measured exactly.
    if (input.length > MAX_FILE_BYTES || (input.length * 3 > MAX_FILE_BYTES && new TextEncoder().encode(input).length > MAX_FILE_BYTES)) {
      throw new ImportError('File is too large', 'too-large')
    }
    // These files never need a DOCTYPE. Refusing it removes entity expansion as an attack.
    if (/<!(DOCTYPE|ENTITY)/i.test(input)) throw new ImportError(`${kind} file has a DOCTYPE, which is not allowed`, 'doctype')
    // A million attributes on one element would keep the parser busy for seconds.
    if (mostInTag < Infinity && new RegExp(`<(?!!)[^<>]{${mostInTag}}`).test(input)) throw new ImportError(`${kind} file is damaged`)
    try {
      return parser.parse(input, true)
    } catch {
      throw new ImportError(`${kind} file is damaged`)
    }
  }
}

export const list = (value) => (Array.isArray(value) ? value : [])

export const number = (value) => {
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** In ms. */
export const time = (value) => {
  if (typeof value !== 'string') return null
  // The schemas allow a time without a zone. It means UTC then, and not the zone this machine happens to be in.
  const parsed = Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(value) ? value : `${value}Z`)
  return Number.isFinite(parsed) ? parsed : null
}

/** Minutes ahead of UTC in "2026-12-20T07:00:00+01:00", which is the runner's own clock. Null for a time in Z: that says nothing about it. */
export function offsetIn(value) {
  const m = /T.*([+-])(\d\d):?(\d\d)$/.exec(value ?? '')
  if (!m) return null
  const minutes = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
  return minutes !== 0 && minutes >= -720 && minutes <= 840 ? minutes : null
}
