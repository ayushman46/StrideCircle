import { ImportError, MAX_FILE_BYTES } from '../../../shared/import/limits.js'
import { toRun } from '../../../shared/import/run.js'
import { runsFromCsv } from './csv.js'
import { withoutDoubles } from './doubles.js'
import { START_BYTES, startsAt } from './start.js'
import { beginning, isGzip, unpack } from './unpack.js'
import { isZip, zipEntries } from './zip.js'

const MB = 1024 * 1024
/** `totalBytes` counts unpacked bytes. `ms` is looked at between files: one file is held back by its size and its points. */
export const LIMITS = { files: 500, totalBytes: 300 * MB, ms: 60_000 }

export const WHY = {
  damaged: 'This file is damaged or cut short, so it could not be read.',
  'too-large': `This file is too big to be one run. The limit is ${MAX_FILE_BYTES / MB} MB.`,
  'too-many': 'This file holds more points than one run can have.',
  'no-activity': 'There is no finished activity in this file.',
  'no-time': 'This file does not say when the run was.',
  doctype: 'This file holds something that a run file never has, so it was not opened.',
  empty: 'This file is empty.',
  zip: 'This zip file could not be opened here. Unpack it first, then choose the run files that were inside it.',
  'zip-in-zip': 'This zip file is packed too deep inside others. Unpack it first, then choose the files that were inside it.',
  'zip-empty': 'There is no run file in this zip file.',
  unknown: 'This is not a run file that we can read. Choose .fit, .tcx or .gpx files, or activities.csv.',
  unopened: 'This file could not be opened. Choose it again.',
  'not-a-run': 'This is not a run.',
  'no-distance': 'The distance or the time in this file cannot be that of a run.',
  'files-full': `Not read. We read ${LIMITS.files} files of each choice, the newest first.`,
  'bytes-full': 'Not read. All the files together are too big, so we read the newest first and stopped.',
  slow: 'Not read. Reading took too long, so we read the newest first and stopped.',
}

const isFit = (bytes) => String.fromCharCode(...bytes.subarray(8, 12)) === '.FIT'

/** How far the clock of this device was ahead of UTC on that day, for a file that does not say. */
const deviceOffset = (startAt) => -new Date(startAt).getTimezoneOffset()

/**
 * What the answers need of a run: the same facts the server works out from a watch's own file. A GPX file says neither how
 * far the watch measured nor where it was paused, so it gives no time over a distance: it would be a weaker number than the
 * one the site shows elsewhere, under the same name.
 */
const factsOf = (run, parsed) => (parsed.isGpx ? { ...run, efforts: [], pausedSec: null, pauseCount: null, detail: 'summary' } : run)

/** A row of a table as such facts: a day, a distance and mostly a time. */
const rowFacts = ({ startAt, distanceM, movingSec }) => ({
  startAt, utcOffsetMin: deviceOffset(startAt), sport: 'run', distanceM, elapsedSec: null, timerSec: movingSec, pausedSec: null, pauseCount: null,
  elevationGainM: null, avgHr: null, maxHr: null, efforts: [], splits: [], detail: 'summary', isRace: false,
})

/**
 * One parsed activity as a run, or the reason why it is none. With `whole`, `facts` holds the run as the server would have it.
 * A file that does not name a sport is read as a run and comes as `unnamed`: it waits for the runner's word.
 */
function asRun(parsed, whole) {
  const isUnnamed = !parsed.sport && parsed.sportStated === false
  if (!parsed.sport && !isUnnamed) return { why: 'not-a-run' }
  // The same rules as for a linked watch: GPS jumps, pauses and numbers that no run can have.
  const run = toRun({ provider: 'file', providerRunId: '', parsed, known: isUnnamed ? { sport: 'run' } : {}, fallbackOffsetMin: whole ? deviceOffset(parsed.startAt) : null })
  if (!run) return { why: 'no-distance' }
  const answer = {
    startAt: run.startAt,
    utcOffsetMin: parsed.utcOffsetMin, // toRun guesses one when the file has none
    distanceM: run.distanceM,
    movingSec: parsed.track || parsed.summary.timerSec ? run.timerSec : null,
    ...(parsed.fromPoints && { fromPoints: true }),
    ...(whole && { facts: factsOf(run, parsed) }),
  }
  return isUnnamed ? { unnamed: answer } : { run: answer }
}

function asRuns(activities, whole) {
  const read = activities.map((parsed) => asRun(parsed, whole))
  return {
    runs: read.flatMap(({ run }) => run ?? []),
    unnamed: read.flatMap(({ unnamed }) => unnamed ?? []),
    whys: read.flatMap(({ why }) => (why ? WHY[why] : [])),
  }
}

/**
 * `{ runs, whys }` for the bytes of one file. `whys` are sentences about what was left out. `unnamed` are runs if the runner
 * says so, and `units` is `{ km, mi }`, both `{ runs, whys }`, for a table that does not say which of the two it means. What is in the file decides
 * how it is read, and not the end of its name. The large readers are fetched on first use.
 */
async function readOne(bytes, whole) {
  if (!bytes.length) throw new ImportError('Nothing in it', 'empty')
  if (isZip(bytes)) throw new ImportError('A zip file in a zip file in a zip file', 'zip-in-zip')
  if (isFit(bytes)) return asRuns((await import('../../../shared/import/fit.js')).parseFitLegs(bytes), whole)
  if (bytes.includes(0)) throw new ImportError('Not text', 'unknown')
  const text = new TextDecoder().decode(bytes).trimStart() // some exports put spaces before the XML
  if (!text.startsWith('<')) {
    const table = runsFromCsv(text)
    if (!table) throw new ImportError('Not a table', 'unknown')
    const withFacts = (read) => (whole ? { ...read, runs: read.runs.map((run) => ({ ...run, facts: rowFacts(run) })) } : read)
    return { ...withFacts(table), ...(table.units && { units: { km: withFacts(table.units.km), mi: withFacts(table.units.mi) } }) }
  }
  const head = text.slice(0, 4000)
  if (/<(?:\w+:)?TrainingCenterDatabase[\s>]/.test(head)) return asRuns((await import('../../../shared/import/tcx.js')).parseTcxActivities(text), whole)
  if (/<(?:\w+:)?gpx[\s>]/.test(head)) return asRuns((await import('./gpx.js')).parseGpx(text).map((parsed) => ({ ...parsed, isGpx: true })), whole)
  throw new ImportError('Another kind of XML', /<!DOCTYPE(?!\s+html)/i.test(head) ? 'doctype' : 'unknown')
}

/** Zip files stay open while they are read from, as long as they fit in this much memory. Others are opened again. */
const KEEP_OPEN_BYTES = 100 * MB

/** `open(load)` gives what `load` gives, and remembers the last ones. */
function opener() {
  const kept = new Map()
  let size = 0
  return async (key, load) => {
    if (kept.has(key)) return kept.get(key)
    const bytes = await load()
    kept.set(key, bytes)
    size += bytes.length
    for (const [old, { length }] of kept) {
      if (size <= KEEP_OPEN_BYTES || old === key) break
      kept.delete(old)
      size -= length
    }
    return bytes
  }
}

const drawn = () => new Promise((resolve) => setTimeout(resolve)) // lets the page draw and answer in between

/**
 * Every run file among the chosen ones, in zip files too, and in a zip file in one: `[{ name, open, start }]`. One that
 * cannot be looked into is `{ name, why }`. Garmin Connect gives every run as a zip file with one file in it.
 */
async function listFiles(files, isLate) {
  const open = opener()
  const items = []

  async function addZip(name, load, isInside) {
    let entries
    const again = async () => zipEntries(await open(load, load))
    try {
      entries = await again()
    } catch (error) {
      return items.push({ name, why: WHY[error instanceof ImportError ? error.reason : 'unopened'] })
    }
    if (!entries.length) return items.push({ name, why: WHY['zip-empty'] })
    for (const [i, entry] of entries.entries()) {
      // One file inside goes by the name the runner chose, and several by their own.
      const own = entries.length === 1 ? name : entry.name
      // The bytes are not held here: a thousand zip files would fill the memory.
      const item = { name: own, open: async () => (await again())[i].open(), start: async () => (await again())[i].start(START_BYTES) }
      if (!isInside && /\.zip$/i.test(entry.name)) await addZip(own, item.open, true)
      else items.push(item)
    }
  }

  for (const file of files) {
    const name = String(file?.name ?? '').slice(0, 200) || 'File without a name'
    const load = async () => new Uint8Array(await file.arrayBuffer())
    if (isLate()) {
      items.push({ name, why: WHY.slow })
      continue
    }
    const start = async () => new Uint8Array(await file.slice(0, START_BYTES).arrayBuffer())
    const first = await start().catch(() => null) // moved or deleted since it was chosen, or a folder: opening it says so
    const isTooBig = file.size > MAX_FILE_BYTES
    if (first && isZip(first) && !isTooBig) await addZip(name, load, false)
    else if (isTooBig) items.push({ name, why: WHY[first && isZip(first) ? 'zip' : 'too-large'] })
    else items.push({ name, open: load, start: async () => first })
    await drawn()
  }
  return items
}

/** The newest first, so that a limit leaves out the oldest. A file that does not say when it was, such as a table, comes before them. */
async function byDate(items, isLate) {
  const dated = []
  for (const item of items) {
    let ms = null
    if (!isLate()) {
      const first = await item.start().catch(() => null)
      ms = first && startsAt(isGzip(first) ? await beginning(first, 'gzip', START_BYTES).catch(() => first) : first)
    }
    dated.push({ item, ms: ms ?? Infinity })
    if (dated.length % 20 === 0) await drawn()
  }
  return dated.sort((a, b) => (a.ms === b.ms ? 0 : b.ms - a.ms)).map(({ item }) => item)
}

export async function readRunFiles(files, limits = LIMITS, whole = false) {
  const began = performance.now()
  const isLate = (share = 1) => performance.now() - began > limits.ms * share
  const runs = []
  const asks = []
  const items = await listFiles(files, () => isLate(1 / 3))
  const whys = new Map(items.map((item) => [item, item.why ? [item.why] : []]))
  let total = 0
  let count = 0

  /** Reads one file and gives the sentences about what was left out. */
  async function read({ name, open }) {
    if (count >= limits.files) return [WHY['files-full']]
    if (total >= limits.totalBytes) return [WHY['bytes-full']]
    if (isLate()) return [WHY.slow]
    count += 1
    let bytes
    try {
      bytes = await open()
    } catch (error) {
      return [WHY[error instanceof ImportError ? error.reason : 'unopened']]
    }
    try {
      bytes = await unpack(bytes)
      total += bytes.length
      const found = await readOne(bytes, whole)
      const named = (list) => list.map((run) => ({ ...run, source: name }))
      runs.push(...named(found.runs))
      if (found.unnamed?.length) asks.push({ name, kind: 'sport', answers: { run: { runs: named(found.unnamed), whys: [] } } })
      if (found.units) {
        const { km, mi } = found.units
        asks.push({ name, kind: 'unit', longest: found.longest, answers: { km: { ...km, runs: named(km.runs) }, mi: { ...mi, runs: named(mi.runs) } } })
      }
      return [...new Set(found.whys)]
    } catch (error) {
      // A reader that could not be fetched is no fault of the file, and every other file would fail the same way.
      if (error instanceof TypeError && /import|module/i.test(error.message)) throw error
      total += bytes.length
      return [WHY[error instanceof ImportError ? error.reason : 'damaged']]
    }
  }

  const toRead = items.filter((item) => !item.why)
  for (const item of toRead.length > 1 ? await byDate(toRead, () => isLate(2 / 3)) : toRead) {
    whys.set(item, await read(item))
    await drawn()
  }
  return {
    runs: withoutDoubles(runs),
    // In the order they were chosen.
    skipped: items.flatMap((item) => whys.get(item).map((why) => ({ name: item.name, why }))),
    ...(asks.length && { asks }),
  }
}
