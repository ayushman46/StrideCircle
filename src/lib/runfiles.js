// Reads runs from files that a watch or a running site exported. It happens here, in the browser: no file, and nothing
// read from one, is sent or kept. The readers are fetched only when a runner has chosen files.

/** The endings these files have. A phone may not know them, so the file input of Plan check has no `accept`. */
export const RUN_FILE_TYPES = '.fit,.tcx,.gpx,.csv,.gz,.zip'

/**
 * `files` is a FileList or a list of File objects. Gives
 *   runs     [{ startAt, utcOffsetMin or null, distanceM, movingSec or null, source }], the earliest first. `source` is the
 *            name of the file. `fromPoints` is there and true when the distance was worked out from the points of a GPX file. A run that is in two files is there once, and is not listed under `skipped`.
 *   skipped  [{ name, why }], `why` being a sentence for the runner. A file can be read in part and still be listed here.
 *   asks     only there when a file leaves something to the runner: [{ name, kind, answers }], where `answers` holds `{ runs, whys }`
 *            for each answer. `kind` is 'sport' for a file that names none (answer 'run'), and 'unit' for the activity list of
 *            Garmin Connect, which writes no unit ('km' or 'mi'). Its `longest` is `{ said, startAt, utcOffsetMin }`.
 * With `whole`, each run also carries `facts`: everything the answers need, worked out as for a linked watch (see `asRun`
 * in runfiles/read.js). Only the page for a runner's own runs asks for it.
 * It never throws because of what is in a file, only when the site's own scripts could not be fetched (offline).
 */
export async function runsFromFiles(files, { whole = false } = {}) {
  const chosen = Array.from(files ?? []) // before any waiting: a form that is cleared empties its FileList
  if (!chosen.length) return { runs: [], skipped: [] }
  return (await inWorker(chosen, whole)) ?? inPage(chosen, whole)
}

async function inPage(chosen, whole) {
  const { LIMITS, readRunFiles } = await import('./runfiles/read.js')
  return readRunFiles(chosen, LIMITS, whole)
}

/**
 * Beside the page, in a worker from this site's own address, so that a large file does not freeze it. Null where that does not
 * work: then the page reads the files itself.
 */
const inWorker = (chosen, whole) =>
  new Promise((resolve) => {
    if (typeof Worker === 'undefined') return resolve(null)
    let worker
    const end = (answer) => {
      worker?.terminate()
      resolve(answer)
    }
    try {
      worker = new Worker(new URL('./runfiles/worker.js', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }) => end(data)
      worker.onerror = (event) => {
        event.preventDefault()
        end(null)
      }
      worker.postMessage({ chosen, whole })
    } catch {
      end(null)
    }
  })
