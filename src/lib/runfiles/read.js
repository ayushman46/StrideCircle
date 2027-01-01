import { ImportError, MAX_FILE_BYTES } from '../../../shared/import/limits.js'
import { toRun } from '../../../shared/import/run.js'
import { runsFromCsv } from './csv.js'
import { withoutDoubles } from './doubles.js'
import { unpack } from './unpack.js'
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
  'zip-empty': 'There is no run file in this zip file.',
  unknown: 'This is not a run file that we can read. Choose .fit, .tcx or .gpx files, or activities.csv.',
  unopened: 'This file could not be opened. Choose it again.',
  'not-a-run': 'This is not a run.',
  'no-sport': 'This file does not say which sport it was, so it was left out.',
  'no-distance': 'The distance or the time in this file cannot be that of a run.',
  'files-full': `Not read. Choose at most ${LIMITS.files} files at a time.`,
  'bytes-full': 'Not read. These files are too big together. Choose fewer at a time.',
  slow: 'Not read. The files before it took too long. Choose fewer at a time.',
}

const isFit = (bytes) => String.fromCharCode(...bytes.subarray(8, 12)) === '.FIT'

/** One parsed activity as a run, or the reason why it is none. */
function asRun(parsed) {
  if (!parsed.sport) return { why: parsed.sportStated === false ? 'no-sport' : 'not-a-run' }
  // The same rules as for a linked watch: GPS jumps, pauses and numbers that no run can have.
  const run = toRun({ provider: 'file', providerRunId: '', parsed })
  if (!run) return { why: 'no-distance' }
  return {
    startAt: run.startAt,
    utcOffsetMin: parsed.utcOffsetMin, // toRun guesses one when the file has none
    distanceM: run.distanceM,
    movingSec: parsed.track || parsed.summary.timerSec ? run.timerSec : null,
    ...(parsed.fromPoints && { fromPoints: true }),
  }
}

function asRuns(activities) {
  const read = activities.map(asRun)
  return { runs: read.filter((run) => !run.why), whys: read.filter((run) => run.why).map((run) => WHY[run.why]) }
}

/**
 * `{ runs, whys }` for the bytes of one file. `whys` are sentences about what was left out. What is in the file decides
 * how it is read, and not the end of its name. The large readers are fetched on first use.
 */
async function readOne(bytes) {
  if (!bytes.length) throw new ImportError('Nothing in it', 'empty')
  if (isZip(bytes)) throw new ImportError('A zip file in a zip file', 'zip')
  if (isFit(bytes)) return asRuns((await import('../../../shared/import/fit.js')).parseFitLegs(bytes))
  if (bytes.includes(0)) throw new ImportError('Not text', 'unknown')
  const text = new TextDecoder().decode(bytes).trimStart() // some exports put spaces before the XML
  if (!text.startsWith('<')) {
    const table = runsFromCsv(text)
    if (!table) throw new ImportError('Not a table', 'unknown')
    return table
  }
  const head = text.slice(0, 4000)
  if (/<(?:\w+:)?TrainingCenterDatabase[\s>]/.test(head)) return asRuns((await import('../../../shared/import/tcx.js')).parseTcxActivities(text))
  if (/<(?:\w+:)?gpx[\s>]/.test(head)) return asRuns((await import('./gpx.js')).parseGpx(text))
  throw new ImportError('Another kind of XML', /<!DOCTYPE(?!\s+html)/i.test(head) ? 'doctype' : 'unknown')
}

/** The bytes of a chosen file. Of a zip file too big to read, only that it is one. */
async function bytesOf(file) {
  if (file.size <= MAX_FILE_BYTES) return new Uint8Array(await file.arrayBuffer())
  const start = new Uint8Array(await file.slice(0, 2).arrayBuffer())
  throw new ImportError('File is too large', isZip(start) ? 'zip' : 'too-large')
}

export async function readRunFiles(files, limits = LIMITS) {
  const began = performance.now()
  const runs = []
  const skipped = []
  let total = 0
  let count = 0

  /** Reads one file, chosen or from a zip file. `open` gives its bytes, still packed. */
  async function add(name, open) {
    const skip = (why) => skipped.push({ name, why })
    if (count >= limits.files) return skip(WHY['files-full'])
    if (total >= limits.totalBytes) return skip(WHY['bytes-full'])
    if (performance.now() - began > limits.ms) return skip(WHY.slow)
    count += 1
    let bytes
    try {
      bytes = await open()
    } catch (error) {
      return skip(WHY[error instanceof ImportError ? error.reason : 'unopened']) // moved or deleted since it was chosen, or a folder
    }
    try {
      bytes = await unpack(bytes)
      total += bytes.length
      const read = await readOne(bytes)
      for (const run of read.runs) runs.push({ ...run, source: name })
      new Set(read.whys).forEach(skip)
    } catch (error) {
      // A reader that could not be fetched is no fault of the file, and every other file would fail the same way.
      if (error instanceof TypeError && /import|module/i.test(error.message)) throw error
      total += bytes.length
      skip(WHY[error instanceof ImportError ? error.reason : 'damaged'])
    }
    await new Promise((resolve) => setTimeout(resolve)) // lets the page draw and answer between two files
  }

  for (const file of files) {
    const name = String(file?.name ?? '').slice(0, 200) || 'File without a name'
    let bytes = null
    let entries = null
    // Garmin Connect gives every run as a zip file with one file in it.
    if (count < limits.files && file.size <= MAX_FILE_BYTES) {
      try {
        bytes = await bytesOf(file)
        entries = isZip(bytes) ? zipEntries(bytes) : null
      } catch (error) {
        skipped.push({ name, why: WHY[error instanceof ImportError ? error.reason : 'unopened'] })
        continue
      }
    }
    if (!entries) await add(name, bytes ? async () => bytes : () => bytesOf(file))
    else if (!entries.length) skipped.push({ name, why: WHY['zip-empty'] })
    // One file inside goes by the name the runner chose, and several by their own.
    else for (const entry of entries) await add(entries.length === 1 ? name : entry.name, entry.open)
  }
  return { runs: withoutDoubles(runs), skipped }
}
